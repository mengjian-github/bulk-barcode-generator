CREATE TABLE IF NOT EXISTS users (
  sub TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  name TEXT,
  image TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON shipsite_sessions(user_sub);
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  return_to TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  owner_sub TEXT NOT NULL,
  name TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'free',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workspaces_owner ON workspaces(owner_sub);
CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner',
  created_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id, user_sub)
);
CREATE TABLE IF NOT EXISTS presets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  owner_sub TEXT NOT NULL,
  name TEXT NOT NULL,
  format TEXT NOT NULL,
  width REAL NOT NULL DEFAULT 2,
  height REAL NOT NULL DEFAULT 80,
  show_text INTEGER NOT NULL DEFAULT 1,
  data_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS presets_workspace ON presets(workspace_id, created_at DESC);
CREATE TABLE IF NOT EXISTS label_templates (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  owner_sub TEXT NOT NULL,
  name TEXT NOT NULL,
  template TEXT NOT NULL DEFAULT 'sheet',
  width_mm REAL NOT NULL DEFAULT 70,
  height_mm REAL NOT NULL DEFAULT 37,
  columns INTEGER NOT NULL DEFAULT 3,
  rows INTEGER NOT NULL DEFAULT 8,
  gap_mm REAL NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS templates_workspace ON label_templates(workspace_id, created_at DESC);
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  owner_sub TEXT NOT NULL,
  name TEXT,
  format TEXT,
  row_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS batches_workspace ON batches(workspace_id, created_at DESC);
CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  email TEXT NOT NULL,
  invited_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS billing_customers (
  user_sub TEXT PRIMARY KEY,
  stripe_customer_id TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS billing_orders (
  order_id TEXT PRIMARY KEY,
  session_id TEXT UNIQUE,
  user_sub TEXT,
  tier TEXT,
  amount_usd REAL,
  status TEXT NOT NULL DEFAULT 'pending',
  stripe_customer_id TEXT,
  subscription_id TEXT,
  payment_intent_id TEXT,
  invoice_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS billing_orders_user ON billing_orders(user_sub);
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_sub TEXT,
  stripe_customer_id TEXT,
  tier TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_end TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  event_id TEXT PRIMARY KEY,
  type TEXT,
  received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  props_json TEXT,
  occurred_at TEXT,
  sid TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contact_messages (
  id TEXT PRIMARY KEY,
  name TEXT,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  user_sub TEXT,
  created_at TEXT NOT NULL
);
