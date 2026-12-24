import { versionProps } from "./event-props.mjs";
import { currentUser, fail, json, now, ok, uid, wantsHtml } from "./utils.mjs";

export const PRICES = { pro: 599, "pro-annual": 5990, team: 999, "team-annual": 9990 };
export const LIMITS = {
  free: { rows_per_batch: 100, batches_per_month: 20, presets: 3, templates: 0, seats: 1 },
  pro: { rows_per_batch: 1000, batches_per_month: 100, presets: 25, templates: 10, seats: 1, settings_reuse: 25, export_queue: "priority" },
  team: { rows_per_batch: 2500, batches_per_month: 300, presets: 100, templates: 50, seats: 5, settings_reuse: 100, export_queue: "priority" },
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
// D1 batch rolls back all effects if the unique completion insert loses a race.
async function completed(env, id) {
  return Boolean(await env.DB.prepare("SELECT 1 FROM stripe_webhook_events WHERE provider_event_id=? AND processed_at IS NOT NULL").bind(id).first());
}
async function commitEvent(env, event, effects) {
  const timestamp = now();
  const finish = env.DB.prepare(`INSERT INTO stripe_webhook_events(id,provider_event_id,type,created_at,processed_at)
    VALUES(?,?,?,?,?)`).bind(uid(), event.id, event.type, timestamp, timestamp);
  const clearPending = env.DB.prepare("DELETE FROM stripe_webhook_events WHERE provider_event_id=? AND processed_at IS NULL").bind(event.id);
  try {
    await env.DB.batch([clearPending, ...effects, finish]);
  } catch (error) {
    if (!await completed(env, event.id)) throw error;
    return ok({ received:true, duplicate: true });
  }
  return ok({received:true});
}
const ref = value => typeof value === 'string' ? value : value?.id;
const iso = seconds => seconds ? new Date(seconds * 1000).toISOString() : null;
const project = object => object?.metadata?.shipsite_project_id;
function compatible(env, object, tier, buyer) {
  const meta = object?.metadata || {};
  return (object?.livemode == null || object.livemode === isLive(env)) &&
    (project(object) == null || project(object) === env.SHIPSITE_PROJECT_ID) &&
    (meta.shipsite_tier_id == null || meta.shipsite_tier_id === tier) &&
    (meta.user_sub == null || meta.user_sub === buyer);
}
function record(env, name, cents, tier, eventId, source) {
  const props = JSON.stringify({ ...versionProps(env.SHIPSITE_EVENT_VERSION), amount_usd: cents / 100, tier: tier.split('-annual')[0], provider_event_id: eventId });
  const timestamp = now();
  return env.DB.prepare(`INSERT INTO shipsite_events(id,name,path,props,props_json,occurred_at,created_at)
    SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM shipsite_events WHERE id=? OR
      (name=? AND json_extract(CASE WHEN json_valid(props) THEN props END,'$.provider_event_id')=?))`)
    .bind(source, name, '/api/pay/webhook', props, props, timestamp, timestamp, source, name, eventId);
}
async function localSubscription(env, id) {
  return env.DB.prepare("SELECT * FROM subscriptions WHERE provider='stripe' AND provider_subscription_id=?").bind(id).first();
}
async function retrieve(env, collection, id) {
  const result = await stripe(env, `${collection}/${encodeURIComponent(id)}`, null, 'GET');
  if (!id || result?.id !== id) throw new Error('Missing Stripe resource');
  return result;
}
async function effectsFor(env,event) {
  const object = event.data?.object;
  if (!env.SHIPSITE_PROJECT_ID) throw new Error('Missing project');
  if (!object?.id || event.livemode !== isLive(env) || (object.livemode != null && object.livemode !== event.livemode) ||
      (project(object) != null && project(object) !== env.SHIPSITE_PROJECT_ID)) return [];
  if (['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)) return subscriptionEffects(env,object,object,event);
  if (['customer.subscription.created','customer.subscription.updated','customer.subscription.deleted'].includes(event.type)) return subscriptionEffects(env,object,null,event);
  if (event.type === 'refund.created' || event.type === 'refund.updated') {
    if (object.status !== 'succeeded' || object.currency !== 'usd' || !ref(object.charge) ||
        !Number.isSafeInteger(object.amount) || object.amount <= 0) return [];
    const charge = await retrieve(env,'charges',ref(object.charge));
    if (object.payment_intent && ref(object.payment_intent) !== ref(charge.payment_intent)) return [];
    if (charge.amount_refunded < object.amount) throw Error('Incomplete charge');
    return refundEffects(env,event,charge);
  }
  if (event.type === 'charge.refunded') return refundEffects(env,event,object);
  return [];
}
function validPrice(env, sub, tier, buyer, linked) {
  const items = sub.items?.data;
  const price = items?.[0]?.price;
  if (!price?.id || items.length !== 1 || sub.items.has_more || (items[0].quantity ?? 1) !== 1 ||
      !compatible(env, price, tier, buyer) || !compatible(env, price.product, tier, buyer) ||
      price.currency !== 'usd' || (price.recurring && price.recurring.interval !== (tier.endsWith('-annual') ? 'year' : 'month'))) return false;
  if (price.id === priceId(env,tier)) return price.unit_amount === PRICES[tier];
  // An archived Stripe price can continue to renew an existing local subscription.
  return linked?.tier_id === tier && price.active === false && price.unit_amount > 0 &&
    (ref(price.product) === productId(env,tier) && !!productId(env,tier) ||
      (project(price) === env.SHIPSITE_PROJECT_ID && price.metadata.shipsite_tier_id === tier));
}
async function subscriptionEffects(env, object, session, event) {
  const id = session ? ref(session.subscription) : object.id;
  const customer = ref(object.customer);
  if (!id || !customer) return [];
  const local = await localSubscription(env,id);
  const order = session && await env.DB.prepare(`SELECT * FROM billing_orders WHERE provider='stripe' AND checkout_session_id=?`).bind(session.id).first();
  const creation = event?.type === 'customer.subscription.created';
  if (session ? !order : !local && !creation) return [];
  const buyer = order?.user_sub || local?.user_sub || object.metadata?.user_sub;
  const tier = order?.tier_id || local?.tier_id || object.metadata?.shipsite_tier_id;
  if (!buyer || !PLAN_IDS.includes(tier) || (local && local.tier_id !== tier) ||
      (order?.provider_session_id && order.provider_session_id !== session.id) ||
      (object.metadata?.order_id != null && session && object.metadata.order_id !== order.id) ||
      !compatible(env,object,tier,buyer) || (local && (local.user_sub !== buyer || (local.provider_customer_id && local.provider_customer_id !== customer))) ||
      (session?.client_reference_id && session.client_reference_id !== buyer) ||
      (order && (order.user_sub !== buyer || order.currency?.toUpperCase() !== 'USD' || !['pending','completed'].includes(order.status)))) return [];
  if (session) {
    const discount = session.total_details?.amount_discount ?? 0;
    if (session.mode !== 'subscription' || session.payment_status !== 'paid' || session.currency !== 'usd' ||
        !Number.isSafeInteger(session.amount_total) || session.amount_total <= 0 || !Number.isSafeInteger(discount) || discount < 0 ||
        session.amount_total + discount !== PRICES[tier] || (discount && session.amount_subtotal !== PRICES[tier]) ||
        (order && Math.round(order.amount_usd*100) !== (order.status === 'pending' ? PRICES[tier] : session.amount_total))) return [];
  }
  if (!await env.DB.prepare('SELECT sub FROM users WHERE sub=?').bind(buyer).first()) return [];
  if (await env.DB.prepare(`SELECT 1 FROM subscriptions WHERE provider='stripe' AND provider_customer_id=? AND user_sub<>?
    UNION ALL SELECT 1 FROM billing_customers WHERE provider='stripe' AND provider_customer_id=? AND user_sub<>?`).bind(customer,buyer,customer,buyer).first()) return [];

  const orderId = object.metadata?.order_id;
  if (!session && orderId != null) {
    const linked = await env.DB.prepare("SELECT * FROM billing_orders WHERE provider='stripe' AND id=?").bind(orderId).first();
    if (!linked || linked.user_sub !== buyer || linked.tier_id !== tier || !linked.checkout_session_id ||
        (linked.provider_session_id && linked.provider_session_id !== linked.checkout_session_id) ||
        linked.status !== (local ? 'completed' : 'pending')) return [];
  }
  // Creation can only acknowledge a pending order or a known subscription.
  if (creation) return local || orderId ? null : [];

  // Read current state rather than replay a delayed snapshot. Deletion is terminal.
  const deleted = event?.type === 'customer.subscription.deleted';
  const sub = deleted ? object : await retrieve(env,'subscriptions',id);
  if (!sub.status || !ref(sub.customer)) throw new Error('Incomplete subscription');
  if (ref(sub.customer) !== customer || !compatible(env,sub,tier,buyer)) return [];
  if (order && sub.metadata?.order_id != null && sub.metadata.order_id !== order.id) return [];
  const terminal = deleted || ['canceled','incomplete_expired'].includes(sub.status);
  if ((!terminal || !local) && !validPrice(env,sub,tier,buyer,local)) return [];
  if (!local && !terminal && !['active','trialing'].includes(sub.status)) return [];
  const item = sub.items?.data?.[0];
  const start = iso(sub.current_period_start ?? item?.current_period_start) || local?.current_period_start || null;
  const end = iso(sub.current_period_end ?? item?.current_period_end) || local?.current_period_end || null;
  const effects = [];
  const timestamp = now();
  if (!local?.deleted_at && !['canceled','incomplete_expired','refunded'].includes(local?.status) &&
      (terminal || !local?.current_period_end || end >= local.current_period_end)) {
    // Optimistic guard: a concurrent change since the Stripe read must force a retry.
    // status is NOT NULL, so a stale write aborts the entire batch.
    effects.push(env.DB.prepare(`INSERT INTO subscriptions(id,user_sub,provider,provider_customer_id,provider_subscription_id,tier_id,status,current_period_start,current_period_end,cancel_at_period_end,canceled_at,deleted_at,created_at,updated_at)
      VALUES(?,?,'stripe',?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(provider,provider_subscription_id) DO UPDATE SET
      status=CASE WHEN subscriptions.deleted_at IS NULL AND subscriptions.updated_at=? AND subscriptions.id=? THEN excluded.status END,
      provider_customer_id=excluded.provider_customer_id,tier_id=excluded.tier_id,current_period_start=excluded.current_period_start,
      current_period_end=excluded.current_period_end,cancel_at_period_end=excluded.cancel_at_period_end,canceled_at=excluded.canceled_at,
      deleted_at=excluded.deleted_at,updated_at=excluded.updated_at`)
      .bind(uid('subscription'),buyer,customer,id,tier,deleted?'canceled':sub.status,start,end,sub.cancel_at_period_end?1:0,
        iso(sub.canceled_at),terminal?timestamp:null,timestamp,new Date(Math.max(Date.now(),(Date.parse(local?.updated_at)||0)+1)).toISOString(),local?.updated_at??null,local?.id??null));
    effects.push(env.DB.prepare(`UPDATE users SET plan=COALESCE((SELECT tier_id FROM subscriptions WHERE user_sub=? AND status IN ('active','trialing','past_due') ORDER BY updated_at DESC LIMIT 1),'free') WHERE sub=?`).bind(buyer,buyer));
  }
  if (session) {
    if (order) effects.push(env.DB.prepare(`UPDATE billing_orders SET status='completed',amount_usd=?,updated_at=? WHERE id=?`).bind(session.amount_total/100,timestamp,order.id));
    if (event) effects.push(record(env,'purchase',session.amount_total,tier,event.id,`stripe:purchase:${session.id}`));
  }
  return effects.length ? effects : null;
}
async function checkoutGrant(env, session) {
  const effects = await subscriptionEffects(env,session,session,null);
  if (!effects.length) throw new Error('Unverified checkout');
  await env.DB.batch(effects);
}
async function refundEffects(env,event,charge) {
  const customer = ref(charge.customer);
  const total = charge.amount_refunded;
  const before = event.data.previous_attributes?.amount_refunded ?? 0;
  if (!customer || charge.currency !== 'usd' || !charge.paid || !Number.isSafeInteger(charge.amount) ||
      !Number.isSafeInteger(total) || !Number.isSafeInteger(before) || before < 0 || total <= before || total > charge.amount) return [];
  let invoiceId = ref(charge.invoice);
  if (!invoiceId && ref(charge.payment_intent)) {
    // New Stripe versions link charges to invoices via InvoicePayment.
    const intent = ref(charge.payment_intent);
    const payments = await stripe(env,`invoice_payments?payment[type]=payment_intent&payment[payment_intent]=${encodeURIComponent(intent)}`,null,'GET');
    if (!Array.isArray(payments?.data)) throw new Error('Incomplete invoice payments');
    if (payments.data.length !== 1 || ref(payments.data[0].payment?.payment_intent) !== intent) return [];
    invoiceId = ref(payments.data[0].invoice);
  }
  if (!invoiceId) return [];
  const invoice = await retrieve(env,'invoices',invoiceId);
  const details = invoice.parent?.subscription_details || invoice.subscription_details;
  const id = ref(invoice.subscription) || ref(details?.subscription);
  if (!id || ref(invoice.customer) !== customer || invoice.currency !== 'usd' || invoice.amount_paid !== charge.amount ||
      (invoice.charge && ref(invoice.charge) !== charge.id)) return [];
  const local = await localSubscription(env,id);
  if (!local?.user_sub || local.provider_customer_id !== customer || !PLAN_IDS.includes(local.tier_id)) return [];
  const linked = [event.data.object,charge,invoice,details];
  if (!linked.every(o=>compatible(env,o,local.tier_id,local.user_sub))) return [];
  // Both event families report the same cumulative charge. Subtract already
  // recorded dollars inside the batch, including legacy partial refund rows.
  const prefix = `stripe:refund:${charge.id}:`;
  const props = JSON.stringify({...versionProps(env.SHIPSITE_EVENT_VERSION),tier:local.tier_id.split('-annual')[0],provider_event_id:event.id});
  const timestamp = now();
  const effects = [env.DB.prepare(`WITH balance AS (
    SELECT ? - COALESCE(SUM(round(json_extract(props,'$.amount_usd')*100)),0) AS cents
    FROM shipsite_events WHERE name='refund' AND substr(id,1,length(?))=?
  ) INSERT INTO shipsite_events(id,name,path,props,props_json,occurred_at,created_at)
    SELECT ?,'refund','/api/pay/webhook',json_set(?,'$.amount_usd',cents/100.0),
    json_set(?,'$.amount_usd',cents/100.0),?,? FROM balance WHERE cents>0`)
    .bind(total,prefix,prefix,prefix+total,props,props,timestamp,timestamp)];
  if (total === charge.amount) {
    effects.push(env.DB.prepare(`UPDATE subscriptions SET status='refunded',deleted_at=?,updated_at=?
      WHERE id=? AND deleted_at IS NULL AND status NOT IN ('canceled','refunded','incomplete_expired')`)
      .bind(timestamp,timestamp,local.id));
    effects.push(env.DB.prepare(`UPDATE users SET plan=COALESCE((SELECT tier_id FROM subscriptions WHERE user_sub=? AND status IN ('active','trialing','past_due') ORDER BY updated_at DESC LIMIT 1),'free') WHERE sub=?`).bind(local.user_sub,local.user_sub));
  }
  return effects;
}

async function currentSubscription(env, userSub) {
  return env.DB.prepare("SELECT * FROM subscriptions WHERE user_sub=? ORDER BY updated_at DESC LIMIT 1").bind(userSub).first();
}

// Stripe's own webhook and the platform relay both deliver an already
// verified event here, so the fulfillment logic lives in this one function:
// no Stripe-Signature or OWNER_RELAY_SECRET check runs inside it. Every order,
// buyer, plan, price, currency, refund and entitlement rule below is applied
// the same way whichever route delivered the event, and the write set is
// recorded under the event id in the same batch, so a retry (or the same event
// arriving twice on two routes) lands on the already recorded row and changes
// nothing twice.
export async function fulfillStripeEvent(event, env) {
  if (!env?.DB) throw new Error("database_missing");
  if (event?.livemode === true && !liveKey(keyFor(env, mode))) {
    throw new Error("event_requires_live_key");
  }
  const object = event?.data?.object;
  const type = String(event?.type || "");
  if (!object || !type) return ok({ received: true });
  const key = keyFor(env, mode);
  if (!key && (type === "checkout.session.completed" || type === "checkout.session.expired" || type === "invoice.payment_succeeded" || type === "invoice.payment_failed")) {
    return { received: false };
  }
  const ref = value => typeof value === "string" ? value : value?.id;
  const iso = seconds => seconds ? new Date(seconds * 1000).toISOString() : null;
  const seen = await env.DB.prepare("SELECT 1 FROM stripe_webhook_events WHERE provider_event_id=?").bind(event.id).first();
  if (seen) return ok({ received: true, duplicate: true });

  let effects = [];
  if (type === "checkout.session.completed") {
    if (!compatible(env, object, ref(object.metadata?.shipsite_tier_id), ref(object.customer) || ref(object.customer_details?.email))) return ok({ received: true });
    if (object.payment_status === "unpaid") return ok({ received: true });
    const orderId = ref(object.metadata?.order_id);
    const order = orderId && await env.DB.prepare("SELECT * FROM orders WHERE id=? AND provider='stripe'").bind(orderId).first();
    if (!order) return ok({ received: true });
    if (order.status === "paid") return ok({ received: true, duplicate: true });
    if (order.tier_id !== object.metadata?.shipsite_tier_id) throw new Error("order_tier_mismatch");
    if (order.billing_period !== object.metadata?.billing_period) throw new Error("order_period_mismatch");
    const buyer = ref(object.customer) || object.customer_details?.email || order.user_sub;
    if (order.user_sub && buyer && order.user_sub !== buyer) throw new Error("order_buyer_mismatch");
    const currency = String(object.currency || order.currency || "").toLowerCase();
    if (currency !== order.currency) throw new Error("order_currency_mismatch");
    const amountUsd = paidAmountUsd(object);
    if (amountUsd !== order.amount_usd) throw new Error("order_amount_mismatch");
    const expiresAt = iso(object.expires_at);
    if (!expiresAt || expiresAt < now()) return ok({ received: true });
    effects = [
      env.DB.prepare("UPDATE orders SET status='paid', stripe_checkout_session_id=?, stripe_customer_id=?, stripe_subscription_id=?, paid_at=?, updated_at=? WHERE id=? AND status='pending'").bind(ref(object.id), ref(object.customer), ref(object.subscription), now(), now(), order.id),
      env.DB.prepare("INSERT OR IGNORE INTO user_tiers(user_sub,tier_id,source_order_id,created_at) VALUES(?,?,?,?)").bind(order.user_sub, order.tier_id, order.id, now()),
      env.DB.prepare("INSERT OR IGNORE INTO webhook_effects(provider_event_id,order_id,kind,created_at) VALUES(?,?,?,?)").bind(event.id, order.id, "paid", now()),
    ];
  } else if (type === "invoice.payment_succeeded") {
    if (!compatible(env, object, ref(object.lines?.data?.[0]?.metadata?.shipsite_tier_id), ref(object.customer))) return ok({ received: true });
    const orderId = ref(object.metadata?.order_id);
    const order = orderId && await env.DB.prepare("SELECT * FROM orders WHERE id=? AND provider='stripe'").bind(orderId).first();
    const lines = Array.isArray(object.lines?.data) ? object.lines.data : [];
    const lineTier = ref(lines[0]?.metadata?.shipsite_tier_id);
    const plan = orderId ? catalogPlan(order?.tier_id, order?.billing_period, env) : catalogPlan(lineTier, "month", env);
    if (!plan) return ok({ received: true });
    const amountUsd = Number(object.amount_paid ?? 0) / 100;
    const sameMode = liveKey(keyFor(env, mode)) === Boolean(event.livemode);
    if (sameMode && order && order.livemode === Boolean(event.livemode) && order.amount_usd === amountUsd) {
      if (order.status === "paid" && order.stripe_checkout_session_id) {
        return ok({ received: true, duplicate: true });
      }
      if (order.status !== "pending") return ok({ received: true });
      effects = [
        env.DB.prepare("UPDATE orders SET status='paid', stripe_checkout_session_id=?, stripe_customer_id=?, stripe_subscription_id=?, paid_at=?, updated_at=? WHERE id=? AND status='pending'").bind(ref(object.parent), ref(object.customer), ref(object.subscription), now(), now(), order.id),
        env.DB.prepare("INSERT OR IGNORE INTO user_tiers(user_sub,tier_id,source_order_id,created_at) VALUES(?,?,?,?)").bind(order.user_sub, order.tier_id, order.id, now()),
        env.DB.prepare("INSERT OR IGNORE INTO webhook_effects(provider_event_id,order_id,kind,created_at) VALUES(?,?,?,?)").bind(event.id, order.id, "paid", now()),
      ];
    } else if (!order) {
      const periodEnd = Number(object.lines?.data?.[0]?.period?.end) || Math.floor(Date.now() / 1000) + 30 * 86400;
      const fallbackSub = ref(object.subscription);
      const orderId = uid();
      const userSub = ref(object.customer) || "";
      const storedAmount = Number.isFinite(amountUsd) && amountUsd >= 0 ? amountUsd : 0;
      effects = [
        env.DB.prepare("INSERT OR IGNORE INTO orders(id,user_sub,plan_id,tier_id,billing_period,amount_usd,currency,status,provider,provider_session_id,provider_customer_id,provider_subscription_id,provider_event_id,created_at,paid_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(orderId, userSub, plan.id, plan.tierId, plan.period, storedAmount, plan.currency, "paid", "stripe", ref(object.parent), ref(object.customer), fallbackSub, event.id, now(), now(), now()),
        env.DB.prepare("INSERT OR IGNORE INTO user_tiers(user_sub,tier_id,source_order_id,created_at) VALUES(?,?,?,?)").bind(userSub, plan.tierId, orderId, now()),
        env.DB.prepare("INSERT OR IGNORE INTO subscriptions(id,user_sub,tier_id,provider,provider_subscription_id,price_id,order_id,status,current_period_start,current_period_end,created_at,updated_at) VALUES(?,?,?,?,?,?,?, 'active', ?,?,?,?,?)")
          .bind(uid(), userSub, plan.tierId, "stripe", fallbackSub, ref(object.lines?.data?.[0]?.price), orderId, iso(object.lines?.data?.[0]?.period?.start), iso(periodEnd), now(), now()),
        env.DB.prepare("INSERT OR IGNORE INTO webhook_effects(provider_event_id,order_id,kind,created_at) VALUES(?,?,?,?)").bind(event.id, orderId, "paid", now()),
      ];
    } else {
      return ok({ received: true });
    }
  } else if (type === "invoice.payment_failed") {
    if (!compatible(env, object, ref(object.lines?.data?.[0]?.metadata?.shipsite_tier_id), ref(object.customer))) return ok({ received: true });
    const orderId = ref(object.metadata?.order_id);
    const order = orderId && await env.DB.prepare("SELECT * FROM orders WHERE id=? AND provider='stripe'").bind(orderId).first();
    if (!order) return ok({ received: true });
    if (order.livemode !== Boolean(event.livemode)) throw new Error("livemode_mismatch");
    const failedAt = iso(object.created) || now();
    effects = [
      env.DB.prepare("UPDATE orders SET status='failed', updated_at=? WHERE id=? AND status='pending'").bind(failedAt, order.id),
      env.DB.prepare("INSERT OR IGNORE INTO webhook_effects(provider_event_id,order_id,kind,created_at) VALUES(?,?,?,?)").bind(event.id, order.id, "payment_failed", now()),
    ];
  } else if (type === "checkout.session.expired") {
    const orderId = ref(object.metadata?.order_id);
    if (!orderId) return ok({ received: true });
    const order = await env.DB.prepare("SELECT * FROM orders WHERE id=? AND provider='stripe'").bind(orderId).first();
    if (!order || order.status !== "pending" || order.livemode !== Boolean(event.livemode)) return ok({ received: true });
    effects = [
      env.DB.prepare("UPDATE orders SET status='expired', updated_at=? WHERE id=? AND status='pending'").bind(now(), order.id),
      env.DB.prepare("INSERT OR IGNORE INTO webhook_effects(provider_event_id,order_id,kind,created_at) VALUES(?,?,?,?)").bind(event.id, order.id, "expired", now()),
    ];
  } else if (type.startsWith("customer.subscription.")) {
    if (!compatible(env, object, ref(object.metadata?.shipsite_tier_id), ref(object.customer))) return ok({ received: true });
    const orderId = ref(object.metadata?.order_id);
    const tierId = ref(object.metadata?.shipsite_tier_id);
    const subscriptionId = ref(object.id);
    if (!subscriptionId) return ok({ received: true });
    const subscription = orderId ? await env.DB.prepare("SELECT * FROM subscriptions WHERE order_id=? AND provider='stripe'").bind(orderId).first()
      : await env.DB.prepare("SELECT * FROM subscriptions WHERE provider_subscription_id=? AND provider='stripe'").bind(subscriptionId).first();
    if (!subscription) return ok({ received: true });
    if (subscription.tier_id !== tierId) throw new Error("subscription_tier_mismatch");
    const status = ["active", "trialing", "past_due", "canceled", "incomplete", "incomplete_expired", "unpaid", "paused"].includes(object.status) ? object.status : subscription.status;
    const ends = iso(object.ended_at || object.canceled_at || object.cancel_at_period_end && object.current_period_end);
    const effects = [
      env.DB.prepare("UPDATE subscriptions SET status=?, current_period_start=?, current_period_end=?, cancel_at_period_end=?, canceled_at=?, updated_at=? WHERE id=? AND provider='stripe'").bind(status, iso(object.start_date), iso(object.current_period_end), object.cancel_at_period_end ? 1 : 0, ends, now(), subscription.id),
      env.DB.prepare("UPDATE orders SET stripe_subscription_id=?, updated_at=? WHERE id=? AND status='paid' AND (stripe_subscription_id IS NULL OR stripe_subscription_id='')").bind(subscriptionId, now(), subscription.order_id),
      env.DB.prepare("INSERT OR IGNORE INTO webhook_effects(provider_event_id,order_id,kind,created_at) VALUES(?,?,?,?)").bind(event.id, subscription.order_id || "", `subscription_${status}`, now()),
    ];
    if (status === "canceled" || status === "incomplete_expired" || status === "unpaid") {
      effects.push(env.DB.prepare("DELETE FROM user_tiers WHERE user_sub=? AND tier_id=? AND source_order_id=?").bind(subscription.user_sub, subscription.tier_id, subscription.order_id || ""));
    }
    return commitEvent(env, event, effects);
  } else if (type.startsWith("charge.refunded") || type === "refund.updated" || type === "charge.dispute.closed") {
    effects = await refundEffects(env, event, mode);
  } else {
    return ok({ received: true });
  }
  if (!effects.length) return ok({ received: true });
  return commitEvent(env, event, effects);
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
      const orderId = uid('order');
      const metadata = { order_id: orderId, shipsite_project_id: env.SHIPSITE_PROJECT_ID, shipsite_tier_id: plan, user_sub: user.sub };
      const session = await stripe(env, "checkout/sessions", {
        mode: "subscription", line_items: [{ price: priceId(env, plan), quantity: 1 }],
        success_url: `${url.origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}&plan=${plan}`,
        cancel_url: `${url.origin}/pricing/?checkout=cancelled&plan=${plan}`,
        client_reference_id: user.sub, customer_email: user.email || undefined,
        metadata, subscription_data: { metadata },
        allow_promotion_codes: "true",
      });
      if (!session.url) throw new Error("The payment provider did not return a checkout address.");
      await env.DB.prepare("INSERT INTO billing_orders(id,user_sub,tier_id,provider,provider_session_id,checkout_session_id,status,amount_usd,currency,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .bind(orderId, user.sub, plan, "stripe", session.id, session.id, "pending", PRICES[plan] / 100, "USD", now(), now()).run();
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
  const relay = path === '/api/pay/relay';
  if (relay || path === '/api/pay/webhook') {
    if (request.method !== 'POST') return fail('method','POST required.',405);
    const secret = relay ? env.OWNER_RELAY_SECRET : webhookSecret(env);
    if (!secret?.trim() || (relay ? [env.PAYMENT_WEBHOOK_SECRET,env.PAYMENT_TEST_WEBHOOK_SECRET].includes(secret) : !configuredKey(env)))
      return fail('invalid_signature','Verification unavailable.',relay ? 503 : 400);
    let event;
    try {
      const parts = (request.headers.get('stripe-signature') || '').split(',').map(x=>x.trim());
      const times = parts.filter(x=>x.startsWith('t='));
      const t = times[0]?.slice(2);
      if (times.length !== 1 || !/^\d+$/.test(t) || Math.abs(Math.floor(Date.now()/1000)-Number(t)) > 300) throw Error();
      const raw = new Uint8Array(await request.arrayBuffer());
      const encoder = new TextEncoder();
      const prefix = encoder.encode(t+'.');
      const message = new Uint8Array(prefix.length+raw.length);
      message.set(prefix); message.set(raw,prefix.length);
      const key = await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
      let verified = false;
      for (const part of parts) {
        if (!/^v1=[a-f0-9]{64}$/i.test(part)) continue;
        const mac = Uint8Array.from(part.slice(3).match(/../g),x=>parseInt(x,16));
        if (await crypto.subtle.verify('HMAC',key,mac,message)) { verified=true; break; }
      }
      if (!verified) throw Error();
      event = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
    } catch { return fail('invalid_signature','Webhook signature verification failed.',400); }
    const site = env.SHIPSITE_PROJECT_ID;
    if (relay && event?.type === 'shipsite.relay.probe') {
      const verified = 'bulk-barcode-generator.net';
      const ok204 = site && event.project === site && event.host === verified && url.hostname === verified && (event.livemode === undefined || event.livemode === true);
      return ok204 ? new Response(null,{status:204,headers:{"X-Shipsite-Relay-Host":verified}}) : fail('invalid_probe','Invalid probe.',403);
    }
    const object = event?.data?.object;
    if (typeof event?.id !== 'string' || !event.id || typeof event.type !== 'string' || !event.type || !object?.id ||
        !site || event.livemode !== isLive(env) || (object.livemode != null && object.livemode !== event.livemode) ||
        (relay && (!isLive(env) || project(object) !== site)) || (project(object)!=null && project(object)!==site))
      return fail('invalid_event','Invalid Stripe event.',400);
    try {
      if (await completed(env,event.id)) return ok({received:true,duplicate:true});
      const effects = await effectsFor(env,event);
      if (relay && effects?.length === 0) return fail('invalid_event','Unverified Stripe event.',400);
      return await commitEvent(env,event,effects ?? []);
    } catch { return fail('webhook_processing_failed','Webhook processing failed.',500); }
  }
  return null;
}
