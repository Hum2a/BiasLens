-- Scheduled-post target slot intent on claims and handoffs (PRJ-5887)
ALTER TABLE claims ADD COLUMN target_slot TEXT;
ALTER TABLE handoffs ADD COLUMN target_slot TEXT;

INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0006_scheduled_post_slots', '2026-12-28T00:00:00.000Z');
