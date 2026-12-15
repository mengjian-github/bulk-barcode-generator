import { fail, ok, currentUser, entitlement } from "./utils.mjs";

export async function handleContact(request, env) {
  if (request.method !== "POST") return fail("method_not_allowed", "POST is required.", 405);
  let body;
  try { body = await request.json(); } catch { return fail("invalid_json", "Send a valid JSON message.", 400); }
  const name = String(body?.name || "").trim().slice(0, 120);
  const email = String(body?.email || "").trim().toLowerCase().slice(0, 254);
  const message = String(body?.message || "").trim().slice(0, 4000);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("invalid_email", "Enter a valid reply email address.", 400);
  if (message.length < 10) return fail("invalid_message", "Describe what you need help with in at least 10 characters.", 400);
  const user = await currentUser(request, env);
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO contact_messages(id,name,email,message,user_sub,created_at) VALUES(?,?,?,?,?,?)")
    .bind(id, name || "Website visitor", email, message, user?.id || null, new Date().toISOString()).run();
  return ok({ id, message: "Your message is stored. Support replies by email." });
}
