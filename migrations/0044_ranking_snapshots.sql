-- One saved ranking per preset, so the site, API, MCP and meme picks all read the same order (PRJ-6081).
CREATE TABLE IF NOT EXISTS ranking_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  preset TEXT NOT NULL,
  -- Changes when anything the ranking depends on changes. A snapshot with another key is never served.
  state_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  built_by TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  candidates INTEGER NOT NULL,
  ranked INTEGER NOT NULL,
  excluded INTEGER NOT NULL,
  preset_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ranking_snapshots_preset ON ranking_snapshots(preset, created_at);
-- The ranked list with its stories, as JSON cut into parts because a D1 row holds at most 2 MB. Only the newest is kept.
CREATE TABLE IF NOT EXISTS ranking_snapshot_parts (
  snapshot_id TEXT NOT NULL,
  part INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, part)
) WITHOUT ROWID;
