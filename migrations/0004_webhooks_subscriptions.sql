-- Subscriptions, events, webhook deliveries, dead-letter replay and breaking-alert caps (PRJ-5906..5913)
CREATE TABLE IF NOT EXISTS subscriptions (
  sub_id TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  filters_json TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'realtime' CHECK (mode IN ('realtime','hourly','daily')),
  digest_limit INTEGER NOT NULL DEFAULT 5,
  kind TEXT NOT NULL DEFAULT 'watch' CHECK (kind IN ('watch','breaking')),
  breaking_json TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  verified INTEGER NOT NULL DEFAULT 0,
  verification_token TEXT,
  digest_buffer_json TEXT NOT NULL DEFAULT '[]',
  last_digest_at TEXT,
  last_delivery_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_agent ON subscriptions(agent);

CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  version TEXT NOT NULL,
  agent TEXT,
  subscription_id TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_agent_created ON events(agent, created_at);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  delivery_id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  url TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  status TEXT NOT NULL DEFAULT 'pending',
  response_code INTEGER,
  latency_ms INTEGER,
  error TEXT,
  signature TEXT,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  next_attempt_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_deliveries_sub ON webhook_deliveries(subscription_id, created_at);
CREATE INDEX IF NOT EXISTS idx_deliveries_event ON webhook_deliveries(event_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_pending ON webhook_deliveries(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS breaking_alerts (
  subscription_id TEXT NOT NULL,
  cluster_id TEXT NOT NULL,
  alerted_at TEXT NOT NULL,
  PRIMARY KEY (subscription_id, cluster_id)
);

INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0004_webhooks_subscriptions', '2026-12-28T00:00:00.000Z');
