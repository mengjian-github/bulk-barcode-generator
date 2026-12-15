import { fail, now, ok } from "./utils.mjs";

export async function handleContact(request, env) {
  if (request.method !== "POST") return fail("method_not_allowed", "POST is required.", 405);
  let body;
  try { body = await request.json(); } catch { return fail("invalid_json", "Send a valid JSON message.", 400); }
  if (String(body?.website || "").trim()) return fail("invalid_message", "The message could not be sent.", 400);
  const name = String(body?.name || "").trim().slice(0, 120);
  const email = String(body?.email || "").trim().toLowerCase().slice(0, 254);
  const message = String(body?.message || "").trim().slice(0, 4000);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("invalid_email", "Enter a valid reply email address.", 400);
  if (message.length < 10) return fail("invalid_message", "Describe what you need help with in at least 10 characters.", 400);
  const id = `msg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  await env.DB.prepare("INSERT INTO shipsite_contact_messages(id,path,payload,created_at) VALUES(?,?,?,?)")
    .bind(id, "/contact/", JSON.stringify({ name, email, message }), now()).run();
  return ok({ id, stored: true, message: "Your message is stored. Support replies by email." });
}
