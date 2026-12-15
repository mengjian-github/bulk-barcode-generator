import { activeSubscription, bodyOf, canonicalTier, clean, currentUser, fail, id, isUser, json, now, ok, period, PLANS, planResponse, planTier, requireUser, sha256 } from "./utils.mjs";

async function member(env, workspaceId, user) {
  return env.DB.prepare(`SELECT * FROM shipsite_workspace_members WHERE workspace_id=? AND user_id=? AND status='active'`).bind(workspaceId, user.id).first();
}
async function workspaceFor(env, workspaceId, user) {
  const workspace = await env.DB.prepare("SELECT * FROM shipsite_workspaces WHERE id=?").bind(workspaceId).first();
  if (!workspace) return { error: fail(404, "workspace_not_found", "Workspace not found.") };
  const membership = await member(env, workspaceId, user);
  if (!membership) return { error: fail(403, "forbidden", "You do not have access to this workspace.") };
  return { workspace, membership };
}
async function subscriptionFor(env, user) { return activeSubscription(env, user.id); }
async function usage(env, userId) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS count,COALESCE(SUM(row_count),0) AS rows FROM shipsite_user_batches WHERE user_id=? AND period=?").bind(userId, period()).first();
  return { batches: Number(row?.count || 0), rows: Number(row?.rows || 0) };
}
function presetOut(row) { return { id: row.id, workspaceId: row.workspace_id, name: row.name, data: JSON.parse(row.data), version: row.version, updatedAt: row.updated_at }; }
function templateOut(row) { return { id: row.id, workspaceId: row.workspace_id, name: row.name, data: JSON.parse(row.data), version: row.version, updatedAt: row.updated_at }; }
function workspaceOut(row) { return { id: row.id, name: row.name, ownerUserId: row.owner_user_id, createdAt: row.created_at, updatedAt: row.updated_at }; }

export async function handleWorkspaces(request, env, path) {
  if (!path.startsWith("/api/workspaces")) return null;
  const auth = await requireUser(request, env);
  if (!isUser(auth)) return auth;
  const user = auth;
  if (path === "/api/workspaces" && request.method === "GET") {
    const rows = await env.DB.prepare(`SELECT w.* FROM shipsite_workspaces w JOIN shipsite_workspace_members m ON m.workspace_id=w.id WHERE m.user_id=? AND m.status='active' ORDER BY w.updated_at DESC`).bind(user.id).all();
    return ok((rows.results || []).map(workspaceOut));
  }
  const parts = path.split("/").filter(Boolean);
  const workspaceId = parts[2];
  const access = await workspaceFor(env, workspaceId, user);
  if (access.error) return access.error;
  const { workspace, membership } = access;
  if (parts.length === 3 && request.method === "GET") {
    const [members, presets, templates, batches] = await Promise.all([
      env.DB.prepare("SELECT id,user_id,email,role,status,created_at,accepted_at FROM shipsite_workspace_members WHERE workspace_id=? ORDER BY created_at").bind(workspaceId).all(),
      env.DB.prepare("SELECT * FROM shipsite_workspace_presets WHERE workspace_id=? ORDER BY updated_at DESC").bind(workspaceId).all(),
      env.DB.prepare("SELECT * FROM shipsite_workspace_templates WHERE workspace_id=? ORDER BY updated_at DESC").bind(workspaceId).all(),
      env.DB.prepare("SELECT * FROM shipsite_workspace_batches WHERE workspace_id=? ORDER BY created_at DESC LIMIT 100").bind(workspaceId).all(),
    ]);
    return ok({ workspace: workspaceOut(workspace), members: (members.results || []).map((m) => ({ id: m.id, userId: m.user_id, email: m.email, role: m.role, status: m.status, createdAt: m.created_at, acceptedAt: m.accepted_at })), presets: (presets.results || []).map(presetOut), templates: (templates.results || []).map(templateOut), batches: (batches.results || []).map((b) => ({ id: b.id, workspaceId: b.workspace_id, rowCount: b.row_count, format: b.format, status: b.status, createdAt: b.created_at })) });
  }
  const kind = parts[3];
  const itemId = parts[4];
  if (["presets", "templates"].includes(kind) && itemId && request.method === "PUT") {
    const body = await bodyOf(request);
    if (!body || !clean(body.name, 120) || !body.data || typeof body.data !== "object" || Array.isArray(body.data)) return fail(400, "validation_failed", "A name and data object are required.");
    if (body.version !== undefined && (!Number.isInteger(body.version) || body.version < 1)) return fail(400, "validation_failed", "Version must be a positive integer.");
    const table = kind === "presets" ? "shipsite_workspace_presets" : "shipsite_workspace_templates";
    const existing = await env.DB.prepare(`SELECT * FROM ${table} WHERE id=? AND workspace_id=?`).bind(itemId, workspaceId).first();
    if (existing && body.version !== existing.version) return fail(409, "conflict", "This item changed elsewhere. Reload and try again.");
    if (!existing && body.version !== undefined && body.version !== 1) return fail(409, "conflict", "Version conflict.");
    if (!existing) {
      const count = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE workspace_id=?`).bind(workspaceId).first();
      const subscription = await subscriptionFor(env, user);
      const tier = planTier(subscription?.tier_id);
      const cap = PLANS[tier][kind];
      if (Number(count?.count || 0) >= cap) return fail(403, "quota_exceeded", `Your ${PLANS[tier].name} plan allows ${cap} ${kind}.`);
    }
    const timestamp = now();
    if (existing) await env.DB.prepare(`UPDATE ${table} SET name=?,data=?,version=version+1,updated_at=? WHERE id=? AND workspace_id=?`).bind(clean(body.name, 120), JSON.stringify(body.data), timestamp, itemId, workspaceId).run();
    else await env.DB.prepare(`INSERT INTO ${table}(id,workspace_id,user_id,name,data,version,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)`).bind(itemId, workspaceId, user.id, clean(body.name, 120), JSON.stringify(body.data), timestamp, timestamp).run();
    const saved = await env.DB.prepare(`SELECT * FROM ${table} WHERE id=?`).bind(itemId).first();
    return ok(kind === "presets" ? presetOut(saved) : templateOut(saved));
  }
  if (["presets", "templates"].includes(kind) && itemId && request.method === "DELETE") {
    const table = kind === "presets" ? "shipsite_workspace_presets" : "shipsite_workspace_templates";
    const result = await env.DB.prepare(`DELETE FROM ${table} WHERE id=? AND workspace_id=?`).bind(itemId, workspaceId).run();
    if (!result.meta.changes) return fail(404, "not_found", `${kind.slice(0, -1)} not found.`);
    return ok({ deleted: true });
  }
  if (kind === "batches" && request.method === "POST") {
    const body = await bodyOf(request);
    const rows = Number(body?.rowCount);
    const format = clean(body?.format, 12).toLowerCase();
    if (!Number.isInteger(rows) || rows < 1 || !["png", "svg", "zip", "pdf"].includes(format)) return fail(400, "validation_failed", "rowCount must be positive and format must be png, svg, zip or pdf.");
    const subscription = await subscriptionFor(env, user);
    const tier = planTier(subscription?.tier_id);
    if (rows > PLANS[tier].rows) return fail(403, "quota_exceeded", `Your plan allows ${PLANS[tier].rows} rows per batch.`);
    const currentUsage = await usage(env, user.id);
    if (currentUsage.batches >= PLANS[tier].batches) return fail(403, "quota_exceeded", "Your monthly batch allowance is used.");
    const batchId = id("bat");
    const timestamp = now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO shipsite_workspace_batches(id,workspace_id,user_id,tier_id,row_count,format,status,period,created_at) VALUES(?,?,?,?,?,?,'completed',?,?)").bind(batchId, workspaceId, user.id, canonicalTier(subscription?.tier_id || "free"), rows, format, period(), timestamp),
      env.DB.prepare("INSERT INTO shipsite_user_batches(id,user_id,batch_id,tier_id,row_count,period,created_at) VALUES(?,?,?,?,?,?,?)").bind(id("usb"), user.id, batchId, canonicalTier(subscription?.tier_id || "free"), rows, period(), timestamp),
    ]);
    return ok({ id: batchId, workspaceId, rowCount: rows, format, status: "completed", createdAt: timestamp });
  }
  if (kind === "members" && parts.length === 4 && request.method === "POST") {
    if (membership.role !== "owner") return fail(403, "forbidden", "Only the workspace owner can invite members.");
    const body = await bodyOf(request);
    const email = clean(body?.email, 320).toLowerCase();
    const role = clean(body?.role, 20);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !["member", "viewer"].includes(role)) return fail(400, "validation_failed", "Enter a valid email and member or viewer role.");
    const subscription = await subscriptionFor(env, user);
    if (planTier(subscription?.tier_id) !== "team") return fail(403, "quota_exceeded", "Team invitations require an active Team plan.");
    const duplicate = await env.DB.prepare("SELECT id FROM shipsite_workspace_members WHERE workspace_id=? AND email=? AND status IN ('pending','active')").bind(workspaceId, email).first();
    if (duplicate) return fail(409, "conflict", "That person is already invited or active.");
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM shipsite_workspace_members WHERE workspace_id=? AND status IN ('pending','active')").bind(workspaceId).first();
    if (Number(count?.count || 0) >= PLANS.team.team) return fail(403, "quota_exceeded", "Your Team plan includes 10 seats.");
    const token = crypto.randomUUID() + crypto.randomUUID();
    const memberId = id("mem");
    await env.DB.prepare("INSERT INTO shipsite_workspace_members(id,workspace_id,email,role,status,invite_token_hash,invited_by,created_at) VALUES(?,?,?,?, 'pending',?,?,?)").bind(memberId, workspaceId, email, role, await sha256(token), user.id, now()).run();
    return ok({ id: memberId, workspaceId, email, role, status: "pending", inviteToken: token });
  }
  if (kind === "members" && parts[4] === "accept" && request.method === "POST") {
    const body = await bodyOf(request);
    const token = clean(body?.inviteToken, 200);
    const invite = token ? await env.DB.prepare("SELECT * FROM shipsite_workspace_members WHERE workspace_id=? AND invite_token_hash=? AND status='pending'").bind(workspaceId, await sha256(token)).first() : null;
    if (!invite) return fail(400, "invalid_invite", "Invitation is invalid or already used.");
    if (invite.email.toLowerCase() !== user.email.toLowerCase()) return fail(403, "forbidden", "This invitation belongs to another email address.");
    await env.DB.prepare("UPDATE shipsite_workspace_members SET user_id=?,status='active',invite_token_hash=NULL,accepted_at=? WHERE id=?").bind(user.id, now(), invite.id).run();
    return ok({ accepted: true, workspaceId });
  }
  return fail(404, "not_found", "Workspace route not found.");
}

export async function handleContactAndEvents(request, env, path) {
  if (path === "/api/_site/contact" && request.method === "POST") {
    const body = await bodyOf(request);
    const email = clean(body?.email, 320).toLowerCase();
    const name = clean(body?.name, 160) || email.split("@")[0];
    const message = clean(body?.message, 4000);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 10 || message.length > 2000) return fail(400, "validation_failed", "Enter a valid email and a message between 10 and 2000 characters.");
    const visitorHash = await sha256(`contact:${request.headers.get("x-shipsite-qa-visit") || request.headers.get("cf-connecting-ip") || "anonymous"}`);
    const since = new Date(Date.now() - 3600000).toISOString();
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM shipsite_contacts WHERE request_hash=? AND created_at>=?").bind(visitorHash, since).first();
    if (Number(count?.count || 0) >= 3) return fail(429, "rate_limited", "Please wait before sending another message.");
    const contactId = id("con");
    await env.DB.prepare("INSERT INTO shipsite_contacts(id,name,email,message,status,request_hash,created_at) VALUES(?,?,?,?,'received',?,?)").bind(contactId, name, email, message, visitorHash, now()).run();
    return ok({ contactId, received: true, message: "Your message was stored. We will reply by email." });
  }
  if (path === "/api/_site/events" && request.method === "POST") {
    const body = await bodyOf(request);
    const name = clean(body?.name, 40);
    if (["purchase", "refund", "checkout_started", "checkout_completed"].includes(name)) return fail(400, "reserved_event", "This event can only be recorded by the payment server.");
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(name) || !body?.props || typeof body.props !== "object" || Array.isArray(body.props)) return fail(400, "validation_failed", "Event name and props are required.");
    const safeProps = {};
    for (const [key, value] of Object.entries(body.props).slice(0, 20)) {
      if (["string", "number", "boolean"].includes(typeof value) && String(value).length <= 200) safeProps[clean(key, 50)] = value;
    }
    const sid = typeof body.sid === "string" && /^[a-f0-9]{16}$/.test(body.sid) ? body.sid : "";
    await env.DB.prepare("INSERT INTO shipsite_events(id,name,path,props,occurred_at,sid) VALUES(?,?,?,?,?,?)").bind(id("evt"), name, clean(body.path, 500) || "/", JSON.stringify(safeProps), now(), sid || null).run();
    return json({ ok: true }, 202);
  }
  return null;
}
