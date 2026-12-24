import { bodyOf, cleanReturn, cookie, cookiesOf, currentUser, fail, json, now, ok, page, publicUser, randomToken, redirect, sha256, uid } from "./utils.mjs";

function googleConfigured(env) { return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET); }
function base(url) { return url.origin; }
function sessionCookies(token, maxAge = 2592000) {
  return [
    cookie("shipsite_session", token, { maxAge }),
    cookie("shipsite_session_hint", token ? "1" : "", { maxAge, httpOnly: false }),
  ];
}
function withCookies(response, values) {
  for (const value of values) response.headers.append("set-cookie", value);
  return response;
}

export async function handleAuth(request, env, url) {
  const path = url.pathname;
  if (path === "/api/auth/config") {
    return ok({ sign_in_ready: googleConfigured(env), google: googleConfigured(env), googleClientId: env.GOOGLE_CLIENT_ID || null, clientId: env.GOOGLE_CLIENT_ID || null });
  }
  if (path === "/api/auth/google/start" && request.method === "GET") {
    const returnTo = cleanReturn(url.searchParams.get("returnTo") || url.searchParams.get("return_to"), url.origin, "/");
    if (!googleConfigured(env)) return page("Google sign-in is not configured", "You can still use the barcode generator without an account. Ask the site owner to connect Google sign-in before saving work online.", returnTo, "Continue without signing in", 503);
    try {
      const state = randomToken(24), nonce = randomToken(24);
      await env.DB.prepare("INSERT INTO oauth_states(state,nonce,return_to,created_at,expires_at) VALUES(?,?,?,?,?)").bind(state, nonce, returnTo, now(), new Date(Date.now() + 600000).toISOString()).run();
      const target = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      target.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
      target.searchParams.set("redirect_uri", `${base(url)}/api/auth/google/callback`);
      target.searchParams.set("response_type", "code");
      target.searchParams.set("scope", "openid email profile");
      target.searchParams.set("state", state);
      target.searchParams.set("nonce", nonce);
      return redirect(target.toString());
    } catch {
      return page("Sign-in could not be started", "The account service is temporarily unavailable. Please try again; no account was created and no payment was taken.", returnTo, "Return and try again", 503);
    }
  }
  if (path === "/api/auth/google/callback" && request.method === "GET") {
    if (!googleConfigured(env)) return page("Sign-in unavailable", "Google sign-in is not connected.", "/", "Return home", 503);
    const state = url.searchParams.get("state"), code = url.searchParams.get("code");
    try {
      const saved = state && await env.DB.prepare("SELECT * FROM oauth_states WHERE state=? AND expires_at>?").bind(state, now()).first();
      if (!saved || !code) return page("Sign-in could not be completed", "The sign-in attempt expired or was not valid. Please try again.", "/", "Try again", 400);
      await env.DB.prepare("DELETE FROM oauth_states WHERE state=?").bind(state).run();
      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: `${base(url)}/api/auth/google/callback`, grant_type: "authorization_code" }), signal: AbortSignal.timeout(15000) });
      const tokens = await tokenResponse.json();
      if (!tokenResponse.ok || !tokens.access_token) throw new Error("token_exchange");
      const infoResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15000) });
      const info = await infoResponse.json();
      if (!infoResponse.ok || !info.sub || !info.email) throw new Error("profile");
      await env.DB.prepare(`INSERT INTO users(sub,email,name,image,created_at) VALUES(?,?,?,?,?) ON CONFLICT(sub) DO UPDATE SET email=excluded.email,name=excluded.name,image=excluded.image`).bind(String(info.sub), String(info.email).toLowerCase(), info.name || null, info.picture || null, now()).run();
      const workspaceId = uid();
      await env.DB.prepare("INSERT OR IGNORE INTO workspaces(id,owner_sub,name,tier,created_at) VALUES(?,?,?,'free',?)").bind(workspaceId, String(info.sub), "My workspace", now()).run();
      const ws = await env.DB.prepare("SELECT id FROM workspaces WHERE owner_sub=? LIMIT 1").bind(String(info.sub)).first();
      if (ws) await env.DB.prepare("INSERT OR IGNORE INTO workspace_members(workspace_id,user_sub,role,created_at) VALUES(?,?,'owner',?)").bind(ws.id, String(info.sub), now()).run();
      const token = randomToken(), sessionId = uid();
      await env.DB.prepare("INSERT INTO shipsite_sessions(id,token_hash,user_sub,user_email,created_at,expires_at) VALUES(?,?,?,?,?,?)").bind(sessionId, sha256(token), String(info.sub), String(info.email).toLowerCase(), now(), new Date(Date.now() + 2592000000).toISOString()).run();
      return withCookies(redirect(cleanReturn(saved.return_to, url.origin, "/"), 303), sessionCookies(token));
    } catch {
      return page("Sign-in could not be completed", "Google did not return a usable account, or the account service was unavailable. Please try again; no payment was taken.", "/", "Try again", 502);
    }
  }
  if (path === "/api/auth/me" && request.method === "GET") {
    // The session is the authority for who is signed in: a row in
    // shipsite_sessions (written by the platform auth module) with an
    // unexpired token hash. The users table is only where the profile lives,
    // so a session created there answers on its own.
    const token = cookiesOf(request).shipsite_session;
    const session = token && env.DB
      ? await env.DB.prepare("SELECT user_sub, user_email FROM shipsite_sessions WHERE token_hash=? AND expires_at>?").bind(sha256(token), now()).first()
      : null;
    if (!session) return json({ signedIn: false, authenticated: false }, 401);
    const profile = await env.DB.prepare("SELECT sub, email, name, image, plan FROM users WHERE sub=?").bind(session.user_sub).first();
    const sub = await env.DB.prepare("SELECT tier FROM subscriptions WHERE user_sub=? AND status IN('active','trialing','past_due') ORDER BY created_at DESC LIMIT 1").bind(session.user_sub).first();
    const plan = sub?.tier?.startsWith("team") ? "team" : sub?.tier?.startsWith("pro") ? "pro" : (profile?.plan || "free");
    const user = {
      sub: session.user_sub,
      email: session.user_email || profile?.email || null,
      name: profile?.name || null,
      picture: profile?.image || null,
    };
    return json({ signedIn: true, authenticated: true, user, plan, subscription: plan !== "free" });
  }
  if (path === "/api/auth/logout" && request.method === "POST") {
    const token = cookiesOf(request).shipsite_session;
    if (token) await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash=?").bind(sha256(token)).run();
    // A browser navigation gets the 303 the plan asks for; a fetch call gets
    // its JSON. Both clear the session cookies.
    const browser = request.headers.get("sec-fetch-mode") === "navigate" || request.headers.get("x-requested-with") !== "fetch" && (request.headers.get("accept") || "").includes("text/html");
    const destination = browser ? redirect("/", 303) : ok({ signedIn: false });
    return withCookies(destination, sessionCookies("", 0));
  }
  return fail("not_found", "Authentication route not found.", 404);
}
