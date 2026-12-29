-- Lets the public activity feed find recent events by action without scanning the whole audit log (PRJ-5999).
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_events(action, id);
INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0038_activity_index', '2026-12-29T00:00:00.000Z');
