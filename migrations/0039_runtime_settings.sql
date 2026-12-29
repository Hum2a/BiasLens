-- Settings changed while the Worker is running, such as kill switches. Before this they were lost after each request.
CREATE TABLE IF NOT EXISTS runtime_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0039_runtime_settings', '2026-12-29T00:00:00.000Z');
