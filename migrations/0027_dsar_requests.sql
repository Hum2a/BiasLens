-- Privacy DSAR requests: export/erasure workflow with deadlines, export hash and backups timetable (PRJ-6173)
CREATE TABLE IF NOT EXISTS dsar_requests (
  dsar_id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('export','erasure','export_and_erasure')),
  contact TEXT,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','exported','completed','rejected')),
  received_at TEXT NOT NULL,
  target_due_at TEXT NOT NULL,
  statutory_due_at TEXT NOT NULL,
  completed_at TEXT,
  handling_days REAL,
  export_hash TEXT,
  deletion_summary_json TEXT,
  backups_timetable_json TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_dsar_subject ON dsar_requests(subject_id, received_at);
CREATE INDEX IF NOT EXISTS idx_dsar_status ON dsar_requests(status, statutory_due_at);
