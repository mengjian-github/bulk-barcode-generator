import { randomBytes } from "node:crypto";
import { bodyOf, fail, now, ok } from "./utils.mjs";

const allowed = new Set([
  "page_view", "page_leave", "session_start", "session_end",
  "task_start", "task_complete", "task_error", "export",
  "price_view", "paywall_shown", "cta_click", "sign_in",
  "contact_submit", "checkout_complete", "first_paid_use",
]);

export async function handleEvents(request, env) {
  if (request.method !== "POST") return fail("method_not_allowed", "POST is required.", 405);
  const body = await bodyOf(request);
  const name = String(body?.name || body?.event_name || "");
  if (!allowed.has(name)) return fail("invalid_event", "Unknown event.", 400);

  const requestOrigin = new URL(request.url).origin;
  let path = "/";
  try {
    const parsed = new URL(body.path || "/", requestOrigin);
    if (parsed.origin !== requestOrigin) return fail("invalid_path", "Path must be same-origin.", 400);
    path = parsed.pathname;
  } catch {
    return fail("invalid_path", "Invalid path.", 400);
  }

  const props = body.props && typeof body.props === "object" && !Array.isArray(body.props) ? body.props : {};
  const sid = typeof body.sid === "string" && /^[a-f0-9]{16}$/.test(body.sid) ? body.sid : "";
  const aggregate = Boolean(sid);
  const safe = {};
  for (const key of [
    "entrance", "referrer", "utm_source", "tier", "plan", "operation",
    "capability", "reason", "where", "moment", "offer", "retry", "attempt_id",
    "format", "result", "output", "product", "surface", "label", "href", "count",
  ]) {
    if (props[key] !== undefined && ["string", "number", "boolean"].includes(typeof props[key])) {
      safe[key] = typeof props[key] === "string" ? props[key].slice(0, 120) : props[key];
    }
  }
  if (!aggregate) delete safe.attempt_id;

  const timestamp = now();
  const eventId = `evt_${randomBytes(8).toString("hex")}`;
  const serializedProps = JSON.stringify(safe);
  await env.DB.prepare(
    "INSERT INTO shipsite_events(id,name,path,props,occurred_at,sid) VALUES(?,?,?,?,?,?)"
  ).bind(eventId, name, path, serializedProps, timestamp, sid || null).run();

  const date = timestamp.slice(0, 10);
  await env.DB.prepare(`INSERT INTO owner_analytics_aggregates(event_date,event_name,session_count,event_count,amount_usd,updated_at) VALUES(?,?,?,1,0,?) ON CONFLICT(event_date,event_name) DO UPDATE SET session_count=session_count+excluded.session_count,event_count=event_count+1,updated_at=excluded.updated_at`)
    .bind(date, name, aggregate ? 1 : 0, timestamp).run();
  return ok({ recorded: true });
}
