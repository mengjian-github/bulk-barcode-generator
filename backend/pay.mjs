import { currentUser, fail, json, now, ok, uid, wantsHtml } from "./utils.mjs";

export const PRICES = { pro: 599, "pro-annual": 5990, team: 999, "team-annual": 9990 };
export const LIMITS = {
  free: { rows_per_batch: 100, batches_per_month: 20, presets: 3, templates: 0, seats: 1 },
  pro: { rows_per_batch: 1000, batches_per_month: 100, presets: 25, templates: 10, seats: 1 },
  team: { rows_per_batch: 2500, batches_per_month: 300, presets: 100, templates: 50, seats: 5 },
};
const PLAN_IDS = Object.keys(PRICES);
const activeStatuses = ["active", "trialing", "past_due"];
function isLive(env) { return env.SHIPSITE_ENVIRONMENT === "production"; }
function configuredKey(env) { return isLive(env) ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY; }
function webhookSecret(env) { return isLive(env) ? env.PAYMENT_WEBHOOK_SECRET : env.PAYMENT_TEST_WEBHOOK_SECRET; }
function priceId(env, plan) { return env[`PAYMENT_${isLive(env) ? "" : "TEST_"}${plan.toUpperCase().replace("-", "_")}_PRICE_ID`]; }
function productId(env, plan) { return env[`PAYMENT_${isLive(env) ? "" : "TEST_"}${plan.toUpperCase().replace("-", "_")}_PRODUCT_ID`]; }
function ready(env, plan) { return Boolean(configuredKey(env) && priceId(env, plan) && productId(env, plan)); }
function products(env) { return Object.fromEntries(PLAN_IDS.map((plan) => [plan, productId(env, plan) || null])); }
function pricingRedirect(url, status, plan = "") {
  const target = new URL("/pricing/", url.origin);
  target.searchParams.set("checkout", status);
  if (plan) target.searchParams.set("plan", plan);
  return Response.redirect(target.href, 303);
}
async function stripe(env, path, body = null, method = "POST") {
  const key = configuredKey(env);
  if (!key) throw new Error("Payment is not configured.");
  const headers = { Authorization: `Bearer ${key}` };
  let payload;
  if (body) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    const params = new URLSearchParams();
    const add = (name, value) => {
      if (value === undefined || value === null) return;
      if (Array.isArray(value)) value.forEach((entry, index) => {
        if (typeof entry === "object") Object.entries(entry).forEach(([k, v]) => add(`${name}[${index}][${k}]`, v));
        else add(`${name}[${index}]`, entry);
      });
      else if (typeof value === "object") Object.entries(value).forEach(([k, v]) => add(`${name}[${k}]`, v));
      else params.set(name, String(value));
    };
    Object.entries(body).forEach(([name, value]) => add(name, value));
    payload = params;
  }
  const response = await fetch(`https://api.stripe.com/v1/${path.replace(/^\//, "")}`, { method, headers, body: payload });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message || `Payment provider answered ${response.status}.`);
  return data;
}
async function record(env, name, amountUsd, tier, eventId) {
  const props = JSON.stringify({ amount_usd: amountUsd, tier, provider_event_id: eventId });
  await env.DB.prepare("INSERT INTO shipsite_events(id,name,path,props,props_json,occurred_at,created_at) VALUES(?,?,?,?,?,?,?)")
    .bind(uid("event"), name, "/api/pay/webhook", props, props, now(), now()).run();
}
async function grant(env, { userSub, tier, status = "active", customer = null, subscription = null, periodStart = null, periodEnd = null, cancelAtPeriodEnd = 0, canceledAt = null }) {
  if (!userSub || !subscription) throw new Error("The paid checkout has no account or subscription reference.");
  const timestamp = now();
  await env.DB.prepare(`INSERT INTO subscriptions(id,user_sub,provider,provider_customer_id,provider_subscription_id,tier_id,status,current_period_start,current_period_end,cancel_at_period_end,canceled_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(provider,provider_subscription_id) DO UPDATE SET user_sub=excluded.user_sub,tier_id=excluded.tier_id,status=excluded.status,current_period_start=excluded.current_period_start,current_period_end=excluded.current_period_end,cancel_at_period_end=excluded.cancel_at_period_end,canceled_at=excluded.canceled_at,updated_at=excluded.updated_at`)
    .bind(uid("subscription"), userSub, "stripe", customer, subscription, tier, status, periodStart, periodEnd, cancelAtPeriodEnd ? 1 : 0, canceledAt, timestamp, timestamp).run();
  await env.DB.prepare("UPDATE users SET plan=? WHERE sub=?").bind(tier, userSub).run();
}
async function checkoutGrant(env, session, eventId = null) {
  const tier = session.metadata?.shipsite_tier_id;
  const userSub = session.client_reference_id || session.metadata?.user_sub;
  if (!PLAN_IDS.includes(tier) || !userSub || !session.subscription) throw new Error("Checkout entitlement details are incomplete.");
  const subscription = await stripe(env, `subscriptions/${session.subscription}`, null, "GET");
  await grant(env, { userSub, tier, status: subscription.status, customer: session.customer, subscription: subscription.id,
    periodStart: subscription.current_period_start ? new Date(subscription.current_period_start * 1000).toISOString() : null,
    periodEnd: subscription.current_period_end ? new Date(subscription.current_period_end * 1000).toISOString() : null,
    cancelAtPeriodEnd: subscription.cancel_at_period_end, canceledAt: subscription.canceled_at ? new Date(subscription.canceled_at * 1000).toISOString() : null });
  await env.DB.prepare("UPDATE billing_orders SET status='completed',amount_usd=?,updated_at=? WHERE checkout_session_id=?")
    .bind(Number(session.amount_total || PRICES[tier]) / 100, now(), session.id).run();
  if (eventId) await record(env, "purchase", Number(session.amount_total || PRICES[tier]) / 100, tier.split("-annual")[0], eventId);
}
async function currentSubscription(env, userSub) {
  return env.DB.prepare("SELECT * FROM subscriptions WHERE user_sub=? ORDER BY updated_at DESC LIMIT 1").bind(userSub).first();
}

export async function handlePay(request, env, url) {
  const path = url.pathname;
  if (path === "/api/pay/plan" && request.method === "GET") {
    const user = await currentUser(request, env);
    let plan = "free", subscription = null;
    if (user) {
      subscription = await currentSubscription(env, user.sub);
      if (subscription && activeStatuses.includes(subscription.status)) plan = subscription.tier_id;
    }
    return json({ plan, limits: LIMITS[plan.split("-annual")[0]] || LIMITS.free, subscription,
      plans: Object.fromEntries(["free", "pro", "team"].map((tier) => [tier, { limits: LIMITS[tier] }])),
      checkout_ready: Object.fromEntries(PLAN_IDS.map((id) => [id, ready(env, id)])), products: products(env) });
  }
  if (path === "/api/pay/status" && request.method === "GET") {
    const key = configuredKey(env);
    return json({ keysBound: Boolean(key), mode: key?.startsWith("sk_live_") || key?.startsWith("rk_live_") ? "live" : "test",
      project: env.SHIPSITE_PROJECT_ID, products: products(env), checkout_ready: Object.fromEntries(PLAN_IDS.map((id) => [id, ready(env, id)])) });
  }
  if (path === "/api/pay/checkout" && request.method === "GET") {
    const plan = url.searchParams.get("plan") || "pro";
    if (!PLAN_IDS.includes(plan)) return wantsHtml(request) ? pricingRedirect(url, "invalid_plan", plan) : fail("invalid_plan", "Choose a listed paid plan.", 400);
    if (!ready(env, plan)) return wantsHtml(request) ? pricingRedirect(url, "payment_not_configured", plan) : fail("payment_not_configured", "This plan is not ready for checkout.", 503);
    let user;
    try { user = await currentUser(request, env); }
    catch (error) { return wantsHtml(request) ? pricingRedirect(url, "signin_unavailable", plan) : fail("signin_unavailable", error.message, 503); }
    if (!user) {
      if (wantsHtml(request)) return Response.redirect(new URL(`/api/auth/google/start?returnTo=${encodeURIComponent(path + url.search)}`, url.origin).href, 303);
      return fail("sign_in_required", "Sign in to continue to secure checkout.", 401);
    }
    try {
      const session = await stripe(env, "checkout/sessions", {
        mode: "subscription", line_items: [{ price: priceId(env, plan), quantity: 1 }],
        success_url: `${url.origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}&plan=${plan}`,
        cancel_url: `${url.origin}/pricing/?checkout=cancelled&plan=${plan}`,
        client_reference_id: user.sub, customer_email: user.email || undefined,
        metadata: { shipsite_project_id: env.SHIPSITE_PROJECT_ID, shipsite_tier_id: plan, user_sub: user.sub },
        "subscription_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID,
        "subscription_data[metadata][shipsite_tier_id]": plan,
        allow_promotion_codes: "true",
      });
      if (!session.url) throw new Error("The payment provider did not return a checkout address.");
      await env.DB.prepare("INSERT INTO billing_orders(id,user_sub,tier_id,provider,provider_session_id,checkout_session_id,status,amount_usd,currency,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .bind(uid("order"), user.sub, plan, "stripe", session.id, session.id, "pending", PRICES[plan] / 100, "USD", now(), now()).run();
      return Response.redirect(session.url, 303);
    } catch (error) {
      return wantsHtml(request) ? pricingRedirect(url, "checkout_failed", plan) : fail("checkout_failed", error.message, 502);
    }
  }
  if (path === "/api/pay/return" && request.method === "GET") {
    const id = url.searchParams.get("session_id") || "", plan = url.searchParams.get("plan") || "";
    if (!id || !PLAN_IDS.includes(plan) || !ready(env, plan)) return pricingRedirect(url, "invalid_return", plan);
    try {
      const session = await stripe(env, `checkout/sessions/${encodeURIComponent(id)}`, null, "GET");
      if (session.metadata?.shipsite_project_id !== env.SHIPSITE_PROJECT_ID || session.metadata?.shipsite_tier_id !== plan) throw new Error("Checkout details do not match this site.");
      if (session.payment_status === "paid") { await checkoutGrant(env, session); return pricingRedirect(url, "success", plan); }
      return pricingRedirect(url, session.status === "expired" ? "expired" : "pending", plan);
    } catch { return pricingRedirect(url, "return_failed", plan); }
  }
  if (path === "/api/pay/portal" && request.method === "GET") {
    let user;
    try { user = await currentUser(request, env); }
    catch (error) { return wantsHtml(request) ? pricingRedirect(url, "signin_unavailable") : fail("signin_unavailable", error.message, 503); }
    if (!user) {
      if (wantsHtml(request)) return Response.redirect(new URL(`/api/auth/google/start?returnTo=${encodeURIComponent("/api/pay/portal")}`, url.origin).href, 303);
      return fail("sign_in_required", "Sign in to manage your subscription.", 401);
    }
    try {
      const subscription = await env.DB.prepare("SELECT provider_customer_id FROM subscriptions WHERE user_sub=? AND provider_customer_id IS NOT NULL AND status IN ('active','trialing','past_due') ORDER BY updated_at DESC LIMIT 1").bind(user.sub).first();
      if (!subscription?.provider_customer_id) return wantsHtml(request) ? pricingRedirect(url, "no_subscription") : fail("no_subscription", "There is no paid subscription to manage on this account.", 404);
      if (!configuredKey(env)) return wantsHtml(request) ? pricingRedirect(url, "payment_not_configured") : fail("payment_not_configured", "Subscription management is not connected.", 503);
      const portal = await stripe(env, "billing_portal/sessions", { customer: subscription.provider_customer_id, return_url: `${url.origin}/pricing/?portal=returned` });
      if (!portal.url) throw new Error("The payment provider did not return a portal address.");
      return Response.redirect(portal.url, 303);
    } catch (error) { return wantsHtml(request) ? pricingRedirect(url, "portal_failed") : fail("portal_failed", error.message, 502); }
  }
  if (path === "/api/pay/webhook" && request.method === "POST") {
    if (!configuredKey(env) || !webhookSecret(env)) return fail("invalid_signature", "Webhook signature verification is not configured.", 400);
    const signature = request.headers.get("stripe-signature") || "", raw = await request.text();
    let event;
    try {
      const parts = Object.fromEntries(signature.split(",").map((part) => part.split("=")));
      const timestamp = Number(parts.t);
      if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > 300 || !parts.v1) throw new Error("Invalid signature timestamp.");
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(webhookSecret(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const bytes = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${raw}`));
      const expected = [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      if (expected.length !== parts.v1.length) throw new Error("Invalid signature.");
      let difference = 0; for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ parts.v1.charCodeAt(i);
      if (difference) throw new Error("Invalid signature.");
      event = JSON.parse(raw);
    } catch { return fail("invalid_signature", "Webhook signature verification failed.", 400); }
    const inserted = await env.DB.prepare("INSERT OR IGNORE INTO stripe_webhook_events(id,provider_event_id,type,created_at,processed_at) VALUES(?,?,?,?,?)")
      .bind(uid("stripe_event"), event.id, event.type, now(), null).run();
    if (!inserted.meta.changes) return ok({ received: true, duplicate: true });
    try {
      const object = event.data.object;
      if (event.type === "checkout.session.completed") await checkoutGrant(env, object, event.id);
      else if (event.type.startsWith("customer.subscription.")) {
        const existing = await env.DB.prepare("SELECT user_sub FROM subscriptions WHERE provider='stripe' AND provider_subscription_id=?").bind(object.id).first();
        const userSub = existing?.user_sub || object.metadata?.user_sub;
        const tier = object.metadata?.shipsite_tier_id || object.items?.data?.[0]?.price?.metadata?.shipsite_tier_id;
        if (userSub && PLAN_IDS.includes(tier)) await grant(env, { userSub, tier, status: object.status, customer: object.customer, subscription: object.id,
          periodStart: object.current_period_start ? new Date(object.current_period_start * 1000).toISOString() : null,
          periodEnd: object.current_period_end ? new Date(object.current_period_end * 1000).toISOString() : null,
          cancelAtPeriodEnd: object.cancel_at_period_end, canceledAt: object.canceled_at ? new Date(object.canceled_at * 1000).toISOString() : null });
      } else if (event.type === "charge.refunded") await record(env, "refund", Number(object.amount_refunded || 0) / 100, object.metadata?.shipsite_tier_id || "unknown", event.id);
      await env.DB.prepare("UPDATE stripe_webhook_events SET processed_at=? WHERE provider_event_id=?").bind(now(), event.id).run();
      return ok({ received: true });
    } catch (error) { return fail("webhook_processing_failed", error.message, 500); }
  }
  return null;
}
