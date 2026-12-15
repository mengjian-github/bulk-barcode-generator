import { createHash, randomBytes, randomUUID } from "node:crypto";
export const now = () => new Date().toISOString();
export const uid = () => randomUUID();
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}
export function ok(data = {}) { return json({ ok: true, ...data }); }
export function fail(code, message, status = 400) { return json({ ok: false, error: { code, message } }, status); }
export async function bodyOf(request) { try { return await request.json(); } catch { return null; } }
export function cookiesOf(request) {
  return Object.fromEntries((request.headers.get("cookie") || "").split(";").map((part) => part.trim()).filter(Boolean).map((part) => { const at = part.indexOf("="); return [decodeURIComponent(part.slice(0, at)), decodeURIComponent(part.slice(at + 1))]; }));
}
export function cookie(name, value, { maxAge = 2592000, secure = true, httpOnly = true } = {}) {
  return `${name}=${encodeURIComponent(value)}; Path=/; ${httpOnly ? "HttpOnly; " : ""}SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}
export async function currentUser(request, env) {
  const token = cookiesOf(request).shipsite_session;
  if (!token || !env.DB) return null;
  const row = await env.DB.prepare(`SELECT u.sub,u.email,u.name,u.image,u.plan,s.id AS session_id FROM shipsite_sessions s JOIN users u ON u.sub=s.user_sub WHERE s.token_hash=? AND s.expires_at>?`).bind(sha256(token), now()).first();
  return row || null;
}
export function publicUser(user) { return user ? { sub: user.sub, email: user.email, name: user.name, image: user.image, plan: user.plan || "free" } : null; }
export async function entitlement(request, env) {
  const user = await currentUser(request, env);
  const active = user && user.plan && user.plan !== "free" ? await env.DB.prepare("SELECT tier,status,current_period_end FROM subscriptions WHERE user_sub=? AND status IN ('active','trialing','past_due') ORDER BY updated_at DESC LIMIT 1").bind(user.sub).first() : null;
  return { user, tier: active?.tier || user?.plan || "free", subscription: active || null };
}
export function redirect(location, status = 302, headers = {}) { return new Response(null, { status, headers: { location, ...headers } }); }
export function page(title, text, href = "/", action = "Return home", status = 200) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><body style="font:16px/1.6 system-ui;max-width:640px;margin:10vh auto;padding:24px;color:#17343a"><h1>${esc(title)}</h1><p>${esc(text)}</p><a style="display:inline-block;padding:12px 18px;background:#087f8c;color:white;border-radius:8px;text-decoration:none" href="${esc(href)}">${esc(action)}</a></body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
export function wantsHtml(request) { return request.headers.get("sec-fetch-mode") === "navigate" || (request.headers.get("accept") || "").includes("text/html"); }
export function cleanReturn(value, origin, fallback = "/pricing/") {
  try { const url = new URL(value || fallback, origin); return url.origin === origin ? `${url.pathname}${url.search}` : fallback; } catch { return fallback; }
}
