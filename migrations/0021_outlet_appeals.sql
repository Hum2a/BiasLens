-- Outlet correction and bias-label appeal process (PRJ-6192)
CREATE TABLE IF NOT EXISTS outlet_appeals (
  appeal_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  type TEXT NOT NULL,
  cluster_id TEXT,
  story_id TEXT,
  statement TEXT NOT NULL,
  evidence_urls_json TEXT NOT NULL,
  status TEXT NOT NULL,
  action TEXT,
  resolution TEXT,
  reviewer TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  sla_due_at TEXT NOT NULL,
  sla_hours INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outlet_appeals_source ON outlet_appeals(source_id, created_at);
