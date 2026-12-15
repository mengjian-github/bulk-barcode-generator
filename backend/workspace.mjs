import { bodyOf, currentUser, fail, now, ok, uid } from "./utils.mjs";

const LIMITS = { free: { presets: 3, templates: 0 }, pro: { presets: 25, templates: 10 }, team: { presets: 100, templates: 50 } };
const paid = (tier) => tier === "pro" || tier === "team";
const clean = (value, max = 160) => String(value ?? "").trim().slice(0, max);
const bool = (value) => value === true || value === 1;

async function member(env, wid, sub) {
  return env.DB.prepare("SELECT w.*,m.role,m.can_export,m.id AS membership_id FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id WHERE w.id=? AND m.member_user_id=? AND m.invitation_status='accepted'").bind(wid, sub).first();
}
async function authorize(request, env, wid, write = false) {
  const user = await currentUser(request, env);
  if (!user) return { error: fail("unauthorized", "Sign in to use an online workspace.", 401) };
  const workspace = await member(env, wid, user.sub);
  if (!workspace) return { error: fail("workspace_not_found", "Workspace not found.", 404) };
  if (write && !paid(user.plan)) return { error: fail("payment_required", "Online workspace saving requires a paid plan.", 402) };
  return { user, workspace };
}
function presetOut(row) {
  return { id: row.id, name: row.name, format: row.format, height: row.height, moduleWidth: row.module_width, showText: !!row.show_text, caption: row.caption, lastUsedAt: row.last_used_at, createdAt: row.created_at, updatedAt: row.updated_at };
}
function templateOut(row) {
  return { id: row.id, name: row.name, layout: JSON.parse(row.layout_json || "{}"), createdAt: row.created_at, updatedAt: row.updated_at };
}
function batchOut(row) {
  return { id: row.id, rowCount: row.row_count, validCount: row.valid_count, invalidCount: row.invalid_count, valuesSnapshot: JSON.parse(row.values_snapshot_json || "[]"), createdAt: row.created_at, lastExportAt: row.last_export_at };
}
async function membersOut(env, wid) {
  const result = await env.DB.prepare("SELECT m.*,u.email AS account_email,u.display_name FROM workspace_members m LEFT JOIN users u ON u.id=m.member_user_id WHERE m.workspace_id=? ORDER BY m.joined_at").bind(wid).all();
  return (result.results || []).map((row) => ({ id: row.member_user_id || null, invitationId: row.id, email: row.account_email || row.email, displayName: row.display_name || null, role: row.role, canExport: !!row.can_export, joinedAt: row.joined_at, status: row.invitation_status, expiresAt: row.expires_at }));
}
async function counts(env, wid) {
  const [presets, templates, batches] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM presets WHERE workspace_id=?").bind(wid).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM label_templates WHERE workspace_id=?").bind(wid).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM batches WHERE workspace_id=? AND deleted_at IS NULL AND created_at>=datetime('now','start of month')").bind(wid).first(),
  ]);
  return { presets: presets?.n || 0, templates: templates?.n || 0, batchesThisMonth: batches?.n || 0 };
}

export async function handleWorkspaces(request, env) {
  if (request.method !== "GET") return fail("method_not_allowed", "GET is required.", 405);
  const user = await currentUser(request, env);
  if (!user) return fail("unauthorized", "Sign in to view workspaces.", 401);
  const result = await env.DB.prepare("SELECT w.*,m.role,m.can_export FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id WHERE m.member_user_id=? AND m.invitation_status='accepted' ORDER BY w.created_at").bind(user.sub).all();
  return ok({ workspaces: (result.results || []).map((row) => ({ id: row.id, name: row.name, ownerSub: row.owner_sub, tierId: row.tier_id, role: row.role, canExport: !!row.can_export, createdAt: row.created_at })) });
}

export async function handleWorkspace(request, env, wid) {
  if (request.method !== "GET") return fail("method_not_allowed", "GET is required.", 405);
  const access = await authorize(request, env, wid);
  if (access.error) return access.error;
  const [presets, templates, batches, members, usage] = await Promise.all([
    env.DB.prepare("SELECT * FROM presets WHERE workspace_id=? ORDER BY COALESCE(last_used_at,updated_at) DESC").bind(wid).all(),
    env.DB.prepare("SELECT * FROM label_templates WHERE workspace_id=? ORDER BY updated_at DESC").bind(wid).all(),
    env.DB.prepare("SELECT * FROM batches WHERE workspace_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100").bind(wid).all(),
    membersOut(env, wid), counts(env, wid),
  ]);
  const w = access.workspace;
  return ok({ workspace: { id: w.id, name: w.name, ownerSub: w.owner_sub, tierId: w.tier_id, role: w.role, canExport: !!w.can_export, createdAt: w.created_at }, presets: (presets.results || []).map(presetOut), templates: (templates.results || []).map(templateOut), batches: (batches.results || []).map(batchOut), members, usage });
}

export async function handleWorkspaceItem(request, env, wid, id, kind) {
  const access = await authorize(request, env, wid, true);
  if (access.error) return access.error;
  if (!['presets', 'templates'].includes(kind)) return fail("not_found", "Unknown workspace item.", 404);
  const table = kind === "presets" ? "presets" : "label_templates";
  if (request.method === "DELETE") {
    const result = await env.DB.prepare(`DELETE FROM ${table} WHERE id=? AND workspace_id=?`).bind(id, wid).run();
    if (!result.meta.changes) return fail("not_found", `${kind === "presets" ? "Preset" : "Template"} not found.`, 404);
    return ok({ deleted: true, id });
  }
  if (request.method !== "PUT") return fail("method_not_allowed", "PUT or DELETE is required.", 405);
  const body = await bodyOf(request);
  const name = clean(body.name, 100);
  if (!name) return fail("invalid_name", "Give this item a name.", 400);
  const existing = await env.DB.prepare(`SELECT id FROM ${table} WHERE id=? AND workspace_id=?`).bind(id, wid).first();
  if (!existing) {
    const usage = await counts(env, wid);
    if (usage[kind] >= LIMITS[access.user.plan][kind]) return fail("plan_limit", `Your ${access.user.plan} plan allows ${LIMITS[access.user.plan][kind]} ${kind}.`, 403);
  }
  const timestamp = now();
  if (kind === "presets") {
    const format = clean(body.format, 24).toLowerCase();
    if (!["code128", "code39", "ean13", "upc", "itf14", "msi", "msi10", "msi11", "msi1010", "msi1110"].includes(format)) return fail("invalid_format", "Choose a supported barcode format.", 400);
    const height = Number(body.height), moduleWidth = Number(body.moduleWidth);
    if (!Number.isFinite(height) || height < 30 || height > 200 || !Number.isFinite(moduleWidth) || moduleWidth < 1 || moduleWidth > 5) return fail("invalid_dimensions", "Barcode dimensions are outside the supported range.", 400);
    await env.DB.prepare("INSERT INTO presets(id,workspace_id,name,format,height,module_width,show_text,caption,last_used_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,format=excluded.format,height=excluded.height,module_width=excluded.module_width,show_text=excluded.show_text,caption=excluded.caption,updated_at=excluded.updated_at WHERE presets.workspace_id=excluded.workspace_id").bind(id, wid, name, format, height, moduleWidth, bool(body.showText) ? 1 : 0, clean(body.caption, 160), existing ? null : timestamp, existing ? (await env.DB.prepare("SELECT created_at FROM presets WHERE id=?").bind(id).first())?.created_at || timestamp : timestamp, timestamp).run();
    const row = await env.DB.prepare("SELECT * FROM presets WHERE id=? AND workspace_id=?").bind(id, wid).first();
    return ok({ preset: presetOut(row) });
  }
  const layout = body.layout && typeof body.layout === "object" && !Array.isArray(body.layout) ? body.layout : null;
  if (!layout || JSON.stringify(layout).length > 12000) return fail("invalid_layout", "Provide a label layout smaller than 12 KB.", 400);
  await env.DB.prepare("INSERT INTO label_templates(id,workspace_id,name,layout_json,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,layout_json=excluded.layout_json,updated_at=excluded.updated_at WHERE label_templates.workspace_id=excluded.workspace_id").bind(id, wid, name, JSON.stringify(layout), existing ? (await env.DB.prepare("SELECT created_at FROM label_templates WHERE id=?").bind(id).first())?.created_at || timestamp : timestamp, timestamp).run();
  const row = await env.DB.prepare("SELECT * FROM label_templates WHERE id=? AND workspace_id=?").bind(id, wid).first();
  return ok({ template: templateOut(row) });
}

export async function handleWorkspaceBatches(request, env, wid) {
  const access = await authorize(request, env, wid, true);
  if (access.error) return access.error;
  if (request.method !== "POST") return fail("method_not_allowed", "POST is required.", 405);
  const body = await bodyOf(request);
  const values = Array.isArray(body.valuesSnapshot) ? body.valuesSnapshot : [];
  const rowCount = Number(body.rowCount), validCount = Number(body.validCount), invalidCount = Number(body.invalidCount);
  if (!Number.isInteger(rowCount) || rowCount < 1 || rowCount > 2500 || !Number.isInteger(validCount) || !Number.isInteger(invalidCount) || validCount < 0 || invalidCount < 0 || validCount + invalidCount !== rowCount || values.length !== rowCount) return fail("invalid_batch", "Batch counts must match the source rows, with at most 2,500 rows.", 400);
  if (JSON.stringify(values).length > 500000) return fail("batch_too_large", "The source snapshot is too large to save.", 413);
  const id = uid("batch"), timestamp = now();
  await env.DB.prepare("INSERT INTO batches(id,workspace_id,row_count,valid_count,invalid_count,values_snapshot_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(id, wid, rowCount, validCount, invalidCount, JSON.stringify(values.map((row) => ({ originalRow: Number(row.originalRow), value: String(row.value ?? ""), valid: !!row.valid, caption: String(row.caption ?? "").slice(0, 160) }))), timestamp).run();
  const row = await env.DB.prepare("SELECT * FROM batches WHERE id=?").bind(id).first();
  return ok({ batch: batchOut(row) });
}

export async function handleWorkspaceMembers(request, env, wid, accept = false) {
  if (request.method !== "POST") return fail("method_not_allowed", "POST is required.", 405);
  const user = await currentUser(request, env);
  if (!user) return fail("unauthorized", "Sign in to manage workspace members.", 401);
  const body = await bodyOf(request);
  if (accept) {
    const invitationId = clean(body.invitationId, 100);
    const invite = await env.DB.prepare("SELECT * FROM workspace_members WHERE id=? AND workspace_id=? AND invitation_status='invited' AND datetime(expires_at)>datetime('now')").bind(invitationId, wid).first();
    if (!invite) return fail("invitation_not_found", "This invitation is invalid or has expired.", 404);
    if (String(invite.email).toLowerCase() !== user.email.toLowerCase()) return fail("invitation_email_mismatch", "Sign in with the email address that received this invitation.", 403);
    const other = await env.DB.prepare("SELECT id FROM workspace_members WHERE workspace_id=? AND member_user_id=? AND invitation_status='accepted'").bind(wid, user.sub).first();
    if (other) return fail("already_member", "This account already belongs to the workspace.", 409);
    await env.DB.prepare("UPDATE workspace_members SET member_user_id=?,invitation_status='accepted',accepted_at=?,joined_at=? WHERE id=?").bind(user.sub, now(), now(), invitationId).run();
    return ok({ accepted: true, members: await membersOut(env, wid) });
  }
  const access = await authorize(request, env, wid, true);
  if (access.error) return access.error;
  if (access.user.plan !== "team" || access.workspace.role !== "owner") return fail("forbidden", "Only a Team workspace owner can invite members.", 403);
  const email = clean(body.email, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("invalid_email", "Enter a valid email address.", 400);
  const role = body.role === "member" ? "member" : "editor";
  const existing = await env.DB.prepare("SELECT id FROM workspace_members WHERE workspace_id=? AND lower(email)=?").bind(wid, email).first();
  if (existing) return fail("already_invited", "This email is already a member or has an invitation.", 409);
  const all = await env.DB.prepare("SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id=? AND invitation_status IN('accepted','invited')").bind(wid).first();
  if ((all?.n || 0) >= 5) return fail("member_limit", "A Team workspace has at most five members.", 403);
  const id = uid("invite"), expires = new Date(Date.now() + 14 * 86400000).toISOString();
  await env.DB.prepare("INSERT INTO workspace_members(id,workspace_id,member_user_id,email,role,can_export,invitation_status,invited_by_sub,invitation_token,expires_at,joined_at) VALUES(?,?,NULL,?,?,?,'invited',?,?,?,?)").bind(id, wid, email, role, body.canExport === false ? 0 : 1, user.sub, uid("token"), expires, now()).run();
  return ok({ invitationId: id, email, role, canExport: body.canExport !== false, status: "invited", expiresAt: expires });
}
