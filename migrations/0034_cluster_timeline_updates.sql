-- Cluster snapshots for timeline/material-change diffs and cursor-based updates feed (PRJ-5700..5705)
CREATE TABLE IF NOT EXISTS cluster_versions (
  cluster_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  captured_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (cluster_id, version)
);
CREATE INDEX IF NOT EXISTS idx_cluster_versions_captured ON cluster_versions(cluster_id, captured_at);

CREATE TABLE IF NOT EXISTS update_events (
  event_id TEXT PRIMARY KEY,
  cluster_id TEXT NOT NULL,
  event_at TEXT NOT NULL,
  kind TEXT NOT NULL,
  topics_json TEXT NOT NULL,
  entities_json TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_update_events_at ON update_events(event_at DESC, event_id DESC);
CREATE INDEX IF NOT EXISTS idx_update_events_cluster ON update_events(cluster_id, event_at DESC);
