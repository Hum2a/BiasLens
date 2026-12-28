-- Shared meme queues for read-only/assignable collaboration + agent handoff view (PRJ-5996)
CREATE TABLE IF NOT EXISTS shared_queues (
  share_id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  owner_agent TEXT NOT NULL,
  title TEXT NOT NULL,
  permission TEXT NOT NULL CHECK (permission IN ('read_only','assignable')),
  board_json TEXT NOT NULL DEFAULT '{}',
  instructions TEXT NOT NULL DEFAULT '',
  revoked_at TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_completion_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_shared_queues_owner ON shared_queues(owner_agent);

CREATE TABLE IF NOT EXISTS shared_queue_events (
  id TEXT PRIMARY KEY,
  share_id TEXT NOT NULL,
  type TEXT NOT NULL,
  cluster_id TEXT,
  actor TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shared_queue_events_share ON shared_queue_events(share_id, created_at);

INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0005_queue_shares', '2026-12-28T00:00:00.000Z');
