// Offline contract test for /api/auth/me: the platform's shipsite_sessions
// row written by lib/shipsite-auth.mjs (id, token_hash = SHA-256 hex of the
// shipsite_session cookie token, user_sub, user_email, expires_at as ISO).
// No network, no credentials: shipsite_sessions is defined here, as
// lib/shipsite-auth.mjs defines it with CREATE TABLE IF NOT EXISTS on first write.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleAuth } from "../backend/auth.mjs";

const SESSIONS_DDL = `CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  expires_at TEXT NOT NULL
)`;

async function dbWith() {
  const tables = new Set();
  const rows = new Map();
  return {
    prepare(sql) {
      const statement = {
        _sql: sql,
        _binds: [],
        bind(...values) { statement._binds = values; return statement; },
        async first() {
          const binds = statement._binds;
          if (/CREATE TABLE IF NOT EXISTS/i.test(sql)) {
            const name = sql.match(/CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)/i)[1];
            tables.add(name);
            return null;
          }
          if (/FROM shipsite_sessions/i.test(sql)) {
            const [tokenHash, iso] = binds;
            const row = rows.get(tokenHash);
            if (!row) return null;
            if (iso !== undefined && !(String(row.expires_at) > String(iso))) return null;
            return { ...row };
          }
          if (/FROM users/i.test(sql)) {
            const row = [...rows.values()].find((r) => r.user_sub === binds[0]);
            return row ? { sub: row.user_sub, email: row.user_email, name: row.name ?? null, image: row.image ?? null, plan: "free" } : null;
          }
          if (/FROM shipsite_plans/i.test(sql)) return null;
          return null;
        },
        async run() { return { success: true, results: [] }; },
      };
      return statement;
    },
    async ensureSessions() { await this.prepare(SESSIONS_DDL).run(); },
    seed({ token, ...rest }) {
      const tokenHash = tokenHashOf(token);
      rows.set(tokenHash, { token_hash: tokenHash, ...rest });
      return tokenHash;
    },
  };
}

// Standard session row: token_hash = SHA-256 hex of the cookie token, exactly
// what lib/shipsite-auth.mjs writes after a successful sign-in.
async function tokenHashOf(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function requestWith(cookieToken) {
  const headers = new Headers({ Accept: "application/json" });
  if (cookieToken) headers.set("Cookie", `shipsite_session=${cookieToken}`);
  return new Request("https://example.test/api/auth/me", { headers });
}

test("signed-in session answers signedIn true with user, plan and subscription", async () => {
  const env = { DB: await dbWith() };
  await env.DB.ensureSessions();
  const token = "s3ssion_token_for_me_test_0123456789";
  env.DB.seed({ token, id: "sess-1", user_sub: "google-oauth2|1001", user_email: "buyer@example.test", expires_at: new Date(Date.now() + 60_000).toISOString() });

  const res = await handleAuth(requestWith(token), env, new URL(requestWith(token).url));
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.equal(body.signedIn, true);
  assert.equal(body.user.email, "buyer@example.test");
  assert.equal(typeof body.plan, "string");
  assert.equal(typeof body.subscription, "boolean");
});

test("no session cookie answers 401 signedIn false", async () => {
  const env = { DB: await dbWith() };
  await env.DB.ensureSessions();
  const res = await handleAuth(requestWith(null), env, new URL("https://example.test/api/auth/me"));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { signedIn: false });
});

test("expired session row answers 401 signedIn false", async () => {
  const env = { DB: await dbWith() };
  await env.DB.ensureSessions();
  const token = "expired_session_token_0123456789abcd";
  env.DB.seed({ token, id: "sess-2", user_sub: "google-oauth2|1002", user_email: "gone@example.test", expires_at: new Date(Date.now() - 60_000).toISOString() });

  const res = await handleAuth(requestWith(token), env, new URL("https://example.test/api/auth/me"));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { signedIn: false });
});
