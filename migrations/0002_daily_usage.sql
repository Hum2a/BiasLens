-- Daily per-agent usage counters for pick/claim/handoff quotas (PRJ-5862)
CREATE TABLE IF NOT EXISTS daily_usage (
  agent TEXT NOT NULL,
  day TEXT NOT NULL,
  metric TEXT NOT NULL CHECK (metric IN ('pick','claim','handoff')),
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (agent, day, metric)
);
CREATE INDEX IF NOT EXISTS idx_daily_usage_day ON daily_usage(day);

INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0002_daily_usage', '2026-12-28T00:00:00.000Z');
