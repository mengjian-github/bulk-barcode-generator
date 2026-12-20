import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// Offline checkout harness (plan: offline-checkout.json, offlineOnly: true).
// A mock provider captures every request; nothing leaves this process.
import { handlePay, PRICES } from '../backend/pay.mjs';

const SECRET = 'offline-relay-secret';
const SITE = 'prj_c03c8ce1-1d1';
const VERIFIED_HOST = 'bulk-barcode-generator.net';
const TIERS = ['pro', 'pro-annual', 'team', 'team-annual'];
const priceKey = (tier) => `PAYMENT_TEST_${tier.toUpperCase().replace(/-/g, '_')}_PRICE_ID`;
const productKey = (tier) => `PAYMENT_TEST_${tier.toUpperCase().replace(/-/g, '_')}_PRODUCT_ID`;
const PRICE_IDS = { pro: 'price_pro', 'pro-annual': 'price_pro_annual', team: 'price_team', 'team-annual': 'price_team_annual' };
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function fixture(t, { drop = [] } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of ['0001_initial', '0006_pay_tables']) {
    db.exec(readFileSync(new URL(`../migrations/${migration}.sql`, import.meta.url), 'utf8'));
  }
  db.exec(`INSERT INTO users(sub,email,created_at) VALUES('alice','alice@example.test','now')`);
  const token = 'offline-session';
  db.exec(`INSERT INTO shipsite_sessions(id,token_hash,user_sub,user_email,created_at,expires_at)
    VALUES('sess_alice','${sha256(token)}','alice','alice@example.test','now','2999-01-01T00:00:00.000Z')`);

  const DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return { bind: (...args) => ({ first: () => stmt.get(...args) ?? null, all: () => stmt.all(...args), run: () => stmt.run(...args) }) };
    },
    batch(statements) {
      db.exec('BEGIN');
      try { for (const s of statements) s.run(); db.exec('COMMIT'); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  const env = {
    DB, SHIPSITE_ENVIRONMENT: 'preview', SHIPSITE_PROJECT_ID: SITE,
    PAYMENT_TEST_SECRET_KEY: 'sk_test_offline', PAYMENT_TEST_WEBHOOK_SECRET: 'offline',
    OWNER_RELAY_SECRET: SECRET,
  };
  for (const tier of TIERS) { env[priceKey(tier)] = PRICE_IDS[tier]; env[productKey(tier)] = `product_${tier}`; }
  for (const name of drop) delete env[name];

  // Mock provider: every request is captured, nothing leaves the process.
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const body = init.body ? String(init.body) : null;
    const params = body ? Object.fromEntries(new URLSearchParams(body)) : null;
    calls.push({ url, method: (init.method || 'GET').toUpperCase(), params });
    if (url.includes('/v1/checkout/sessions')) return Response.json({ id: 'cs_offline', url: 'https://provider.test/pay/cs_offline' });
    const price = url.match(/\/v1\/prices\/([^/?]+)/)?.[1];
    if (price) return Response.json({ id: price, currency: 'usd', unit_amount: PRICES.pro, active: true, product: `product_${price.replace('price_', '')}`, recurring: { interval: 'month' } });
    if (url.includes('/v1/subscriptions/')) return Response.json({
      id: 'sub_offline', customer: 'cus_offline', status: 'active', livemode: false,
      current_period_start: 1700000000, current_period_end: 2000000000, cancel_at_period_end: false,
      items: { data: [{ price: { id: PRICE_IDS.pro, currency: 'usd', unit_amount: PRICES.pro, product: 'product_pro', metadata: { shipsite_project_id: SITE, shipsite_tier_id: 'pro' }, recurring: { interval: 'month' } } }] },
      metadata: { shipsite_project_id: SITE, shipsite_tier_id: 'pro' },
    });
    return Response.json({}, { status: 200 });
  });

  const one = (sql) => db.prepare(sql).get();
  const count = (table) => one(`SELECT COUNT(*) n FROM ${table}`).n;
  return { env, calls, db, one, count, cookie: `shipsite_session=${token}` };
}

const post = (path, body, cookie) => new Request(`https://${VERIFIED_HOST}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});
const get = (path, cookie) => new Request(`https://${VERIFIED_HOST}${path}`, { headers: cookie ? { cookie } : {} });

function sign(body, { t = Math.floor(Date.now() / 1000), secret = SECRET, tamper } = {}) {
  const raw = JSON.stringify(body);
  const mac = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return { body: tamper ? tamper(raw) : raw, headers: { 'stripe-signature': `t=${t},v1=${mac}` } };
}
async function relay(t, body, opts = {}) {
  const f = fixture(t);
  const { body: raw, headers } = sign(body, opts);
  const res = await handlePay(new Request(`https://${opts.host || VERIFIED_HOST}/api/pay/relay`, { method: 'POST', headers, body: raw }), f.env, new URL(`https://${opts.host || VERIFIED_HOST}/api/pay/relay`));
  return { res, f };
}

test('checkout maps every approved plan to its own price, interval and amount', async (t) => {
  const f = fixture(t);
  for (const tier of TIERS) {
    const res = await handlePay(get(`/api/pay/checkout?plan=${tier}`, f.cookie), f.env, new URL(`https://${VERIFIED_HOST}/api/pay/checkout?plan=${tier}`));
    assert.equal(res.status, 303, `${tier} should redirect to the provider checkout`);
    const created = f.calls.at(-1);
    assert.equal(created.url, 'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(created.params.mode, 'subscription');
    assert.equal(created.params['line_items[0][price]'], PRICE_IDS[tier], `${tier} must charge its own price id`);
    assert.equal(created.params['line_items[0][quantity]'], '1');
    assert.equal(created.params['metadata[shipsite_tier_id]'], tier);
    assert.equal(created.params['metadata[shipsite_project_id]'], SITE);
    assert.equal(created.params.client_reference_id, 'alice');
    const order = f.one(`SELECT * FROM billing_orders WHERE tier_id='${tier}' ORDER BY created_at DESC`);
    assert.equal(order.amount_usd, PRICES[tier] / 100, `${tier} amount must match the contract`);
    assert.equal(order.currency, 'USD');
    assert.equal(order.status, 'pending');
  }
  assert.equal(f.count('billing_orders'), TIERS.length);
});

test('checkout rejects an unknown plan, a plan with no price id, and an HTML buyer', async (t) => {
  const unknown = fixture(t);
  const r1 = await handlePay(get('/api/pay/checkout?plan=starter', unknown.cookie), unknown.env, new URL(`https://${VERIFIED_HOST}/api/pay/checkout?plan=starter`));
  assert.equal(r1.status, 400);
  assert.equal(unknown.calls.length, 0, 'an unknown plan must never reach the provider');

  const missing = fixture(t, { drop: [priceKey('pro')] });
  const r2 = await handlePay(get('/api/pay/checkout?plan=pro', missing.cookie), missing.env, new URL(`https://${VERIFIED_HOST}/api/pay/checkout?plan=pro`));
  assert.equal(r2.status, 503, 'a plan without a price must be refused, not sold');
  assert.equal(missing.calls.length, 0);

  const noKey = fixture(t, { drop: ['PAYMENT_TEST_SECRET_KEY'] });
  const r3 = await handlePay(get('/api/pay/checkout?plan=pro', noKey.cookie), noKey.env, new URL(`https://${VERIFIED_HOST}/api/pay/checkout?plan=pro`));
  assert.equal(r3.status, 503);
  assert.equal(noKey.calls.length, 0);

  const anon = fixture(t);
  const r4 = await handlePay(get('/api/pay/checkout?plan=pro'), anon.env, new URL(`https://${VERIFIED_HOST}/api/pay/checkout?plan=pro`));
  assert.equal(r4.status, 401, 'a signed-out visitor must sign in before checkout');
  assert.equal(anon.calls.length, 0);
});

test('the signed webhook grants only a checkout this site saved, at its own price', async (t) => {
  const f = fixture(t);
  const event = {
    id: 'evt_offline_1', type: 'checkout.session.completed', livemode: false,
    data: { object: {
      id: 'cs_offline', mode: 'subscription', payment_status: 'paid', currency: 'usd',
      amount_total: PRICES.pro, amount_subtotal: PRICES.pro, total_details: { amount_discount: 0 },
      subscription: 'sub_offline', customer: 'cus_offline', client_reference_id: 'alice',
      metadata: { order_id: 'order_pending', shipsite_project_id: SITE, shipsite_tier_id: 'pro', user_sub: 'alice' },
    } },
  };
  const pending = f.one(`SELECT * FROM billing_orders WHERE id='order_pending'`);
  if (!pending) f.db.prepare(`INSERT INTO billing_orders(id,user_sub,tier_id,provider,provider_session_id,checkout_session_id,status,amount_usd,currency,created_at,updated_at)
    VALUES('order_pending','alice','pro','stripe','cs_offline','cs_offline','pending',5.99,'USD','now','now')`).run();
  const sig = createHmac('sha256', 'offline').update(`${Math.floor(Date.now() / 1000)}.${JSON.stringify(event)}`).digest('hex');
  const res = await handlePay(new Request(`https://${VERIFIED_HOST}/api/pay/webhook`, {
    method: 'POST', headers: { 'stripe-signature': `t=${Math.floor(Date.now() / 1000)},v1=${sig}` }, body: JSON.stringify(event),
  }), f.env, new URL(`https://${VERIFIED_HOST}/api/pay/webhook`));
  assert.equal(res.status, 200, 'a saved checkout at the contract price must grant');
  const sub = f.one(`SELECT * FROM subscriptions WHERE provider_subscription_id='sub_offline'`);
  assert.equal(sub?.tier_id, 'pro');
  assert.equal(f.one(`SELECT plan FROM users WHERE sub='alice'`).plan, 'pro');
  assert.equal(f.one(`SELECT status FROM billing_orders WHERE id='order_pending'`).status, 'completed');
  assert.equal(f.count('shipsite_events'), 1, 'exactly one purchase event is recorded');
});

test('the webhook refuses a price this site never sold and an order it never saved', async (t) => {
  const wrongPrice = fixture(t);
  const base = {
    id: 'evt_offline_2', type: 'checkout.session.completed', livemode: false,
    data: { object: {
      id: 'cs_offline', mode: 'subscription', payment_status: 'paid', currency: 'usd',
      amount_total: PRICES.pro, amount_subtotal: PRICES.pro, total_details: { amount_discount: 0 },
      subscription: 'sub_offline', customer: 'cus_offline', client_reference_id: 'alice',
      metadata: { order_id: 'order_pending', shipsite_project_id: SITE, shipsite_tier_id: 'pro', user_sub: 'alice' },
    } },
  };
  wrongPrice.db.prepare(`INSERT INTO billing_orders(id,user_sub,tier_id,provider,provider_session_id,checkout_session_id,status,amount_usd,currency,created_at,updated_at)
    VALUES('order_pending','alice','pro','stripe','cs_offline','cs_offline','pending',5.99,'USD','now','now')`).run();
  const t0 = Math.floor(Date.now() / 1000);
  const send = (f, ev) => {
    const sig = createHmac('sha256', 'offline').update(`${t0}.${JSON.stringify(ev)}`).digest('hex');
    return handlePay(new Request(`https://${VERIFIED_HOST}/api/pay/webhook`, {
      method: 'POST', headers: { 'stripe-signature': `t=${t0},v1=${sig}` }, body: JSON.stringify(ev),
    }), f.env, new URL(`https://${VERIFIED_HOST}/api/pay/webhook`));
  };
  const wrongTier = JSON.parse(JSON.stringify(base));
  wrongTier.data.object.metadata.shipsite_tier_id = 'free';
  const r1 = await send(wrongPrice, wrongTier);
  assert.equal(r1.status, 200, 'an unrelated notification is acknowledged');
  assert.equal(wrongPrice.one(`SELECT plan FROM users WHERE sub='alice'`).plan, 'free', 'a tier this contract does not sell grants nothing');
  assert.equal(wrongPrice.count('subscriptions'), 0);

  const noOrder = fixture(t);
  const orphan = JSON.parse(JSON.stringify(base));
  orphan.id = 'evt_offline_3';
  const r2 = await send(noOrder, orphan);
  assert.equal(r2.status, 200);
  assert.equal(noOrder.one(`SELECT plan FROM users WHERE sub='alice'`).plan, 'free', 'a session this site never saved grants nothing');
  assert.equal(noOrder.count('subscriptions'), 0);
});

test('relay probe: correct, forged, wrong host, wrong project', async (t) => {
  const probe = { type: 'shipsite.relay.probe', project: SITE, host: VERIFIED_HOST, livemode: true };

  const good = await relay(t, probe);
  assert.equal(good.res.status, 204);
  assert.equal(good.res.headers.get('x-shipsite-relay-host'), VERIFIED_HOST);

  const forged = await relay(t, probe, { secret: 'not-the-secret' });
  assert.equal(forged.res.status, 400, 'a forged signature never reaches the handler body');

  const wrongHost = await relay(t, { ...probe, host: 'evil.example' });
  assert.equal(wrongHost.res.status, 403);

  const wrongProject = await relay(t, { ...probe, project: 'prj_other' });
  assert.equal(wrongProject.res.status, 403);

  const wrongUrlHost = await relay(t, probe, { host: 'other.example' });
  assert.equal(wrongUrlHost.res.status, 403);

  for (const f of [good.f, forged.f, wrongHost.f, wrongProject.f, wrongUrlHost.f]) {
    assert.equal(f.count('billing_orders'), 0, 'a probe must not touch sales state');
    assert.equal(f.count('subscriptions'), 0);
    assert.equal(f.count('shipsite_events'), 0);
    assert.equal(f.count('stripe_webhook_events'), 0);
  }
});
