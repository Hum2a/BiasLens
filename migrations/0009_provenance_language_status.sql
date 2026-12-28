-- First-seen provenance, language detection flags and cluster status signals (PRJ-5623, PRJ-5694, PRJ-5703)
ALTER TABLE articles ADD COLUMN first_seen_at TEXT;
ALTER TABLE articles ADD COLUMN last_seen_at TEXT;
ALTER TABLE articles ADD COLUMN language_confidence REAL;
ALTER TABLE articles ADD COLUMN language_low_confidence INTEGER;
ALTER TABLE articles ADD COLUMN language_method TEXT;
ALTER TABLE articles ADD COLUMN provenance_json TEXT;
ALTER TABLE story_clusters ADD COLUMN status_since TEXT;
ALTER TABLE story_clusters ADD COLUMN status_signals_json TEXT;

INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0009_provenance_language_status', '2026-12-28T00:00:00.000Z');
