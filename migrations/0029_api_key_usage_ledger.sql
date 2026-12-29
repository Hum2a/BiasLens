-- API key usage ledger and key labels (PRJ-6058, PRJ-5864)
ALTER TABLE api_keys ADD COLUMN label TEXT;
CREATE TABLE IF NOT EXISTS api_key_usage (
  key_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  write_requests INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT NOT NULL,
  PRIMARY KEY (key_id, day)
);
CREATE INDEX IF NOT EXISTS idx_api_key_usage_key_day ON api_key_usage(key_id, day);
CREATE INDEX IF NOT EXISTS idx_api_key_usage_agent_day ON api_key_usage(agent, day);
