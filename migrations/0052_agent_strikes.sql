-- PRJ-6184: strikes against an agent that keeps breaking the rules.
CREATE TABLE IF NOT EXISTS agent_strikes (
  strike_id TEXT PRIMARY KEY,
  agent_key TEXT NOT NULL,
  given_at TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_strikes_given ON agent_strikes(given_at);
