-- What each update replaced, so an admin can undo it (PRJ-6082). The last 6 updates are kept.
CREATE TABLE IF NOT EXISTS read_model_editions (
  edition_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  stories INTEGER NOT NULL,
  clusters INTEGER NOT NULL,
  rolled_back_at TEXT,
  rolled_back_by TEXT
);
-- kind: story, cluster, link_added or link_removed. before_json is NULL for rows the update added.
CREATE TABLE IF NOT EXISTS read_model_edition_rows (
  edition_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  row_id TEXT NOT NULL,
  before_json TEXT,
  PRIMARY KEY (edition_id, kind, row_id)
) WITHOUT ROWID;
