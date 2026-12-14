-- Tables the payment handlers in backend/pay.mjs read and write.
-- 0001 created legacy versions of these with a different shape; the payment
-- handlers were never live against it (no data), so rebuild to this shape.
DROP TABLE IF EXISTS billing_customers;
CREATE TABLE billing_customers (
  id TEXT PRIMARY KEY,
  user_sub TEXT,
  user_email TEXT,
  provider TEXT NOT NULL,
  provider_customer_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(provider, provider_customer_id)
);
DROP TABLE IF EXISTS billing_orders;
CREATE TABLE billing_orders (
  id TEXT PRIMARY KEY,
  user_sub TEXT,
  tier_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_session_id TEXT,
  checkout_session_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  amount_usd REAL,
  currency TEXT DEFAULT 'USD',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_billing_orders_session ON billing_orders(checkout_session_id);
DROP TABLE IF EXISTS subscriptions;
CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  user_sub TEXT,
  provider TEXT NOT NULL,
  provider_customer_id TEXT,
  provider_subscription_id TEXT NOT NULL,
  tier_id TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_start TEXT,
  current_period_end TEXT,
  cancel_at_period_end INTEGER DEFAULT 0,
  canceled_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(provider, provider_subscription_id)
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_sub);
DROP TABLE IF EXISTS stripe_webhook_events;
CREATE TABLE stripe_webhook_events (
  id TEXT PRIMARY KEY,
  provider_event_id TEXT NOT NULL UNIQUE,
  type TEXT,
  created_at TEXT NOT NULL,
  processed_at TEXT
);
CREATE TABLE IF NOT EXISTS owner_analytics_aggregates (
  event_date TEXT NOT NULL,
  event_name TEXT NOT NULL,
  session_count INTEGER DEFAULT 0,
  event_count INTEGER DEFAULT 0,
  amount_usd REAL DEFAULT 0,
  updated_at TEXT,
  PRIMARY KEY(event_date, event_name)
);
