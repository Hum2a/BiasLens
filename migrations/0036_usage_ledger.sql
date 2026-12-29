-- Free-tier usage ledger and gate (hard budget guard).
CREATE TABLE IF NOT EXISTS usage_ledger (
  day TEXT PRIMARY KEY,
  d1_rows_read INTEGER NOT NULL DEFAULT 0,
  d1_rows_written INTEGER NOT NULL DEFAULT 0,
  neon_active_ms INTEGER NOT NULL DEFAULT 0,
  neon_cu_ms INTEGER NOT NULL DEFAULT 0,
  r2_ops INTEGER NOT NULL DEFAULT 0,
  ingestion_runs INTEGER NOT NULL DEFAULT 0,
  skipped_runs INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_runs (
  run_id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,
  d1_rows_read INTEGER NOT NULL DEFAULT 0,
  d1_rows_written INTEGER NOT NULL DEFAULT 0,
  neon_active_ms INTEGER NOT NULL DEFAULT 0,
  stories_new INTEGER NOT NULL DEFAULT 0,
  stories_changed INTEGER NOT NULL DEFAULT 0,
  stories_unchanged INTEGER NOT NULL DEFAULT 0,
  detail_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_usage_runs_started ON usage_runs(started_at);

CREATE TABLE IF NOT EXISTS usage_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL
);
