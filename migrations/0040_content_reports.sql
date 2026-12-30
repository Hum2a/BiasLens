-- Anonymous reader reports, decisions and appeals (PRJ-6183).
CREATE TABLE IF NOT EXISTS content_reports (
  report_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_content_reports_created ON content_reports(created_at);
