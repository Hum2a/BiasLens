-- Per-article/per-cluster AI cost accounting events for dashboard + reconciliation (PRJ-5712)
CREATE TABLE IF NOT EXISTS ai_cost_events (
  event_id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  task TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  story_id TEXT,
  cluster_id TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 1,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  usd REAL NOT NULL DEFAULT 0,
  saved_usd REAL NOT NULL DEFAULT 0,
  registry_entry_id TEXT,
  prompt_version TEXT,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_cost_day ON ai_cost_events(day, occurred_at);
CREATE INDEX IF NOT EXISTS idx_ai_cost_cluster ON ai_cost_events(cluster_id, day);
CREATE INDEX IF NOT EXISTS idx_ai_cost_story ON ai_cost_events(story_id, day);
