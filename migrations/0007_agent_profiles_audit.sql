-- Agent identity profiles on keys, claim snapshots and audit trail (PRJ-5867)
ALTER TABLE api_keys ADD COLUMN profile_json TEXT;
ALTER TABLE claims ADD COLUMN agent_profile_json TEXT;
ALTER TABLE audit_events ADD COLUMN actor_profile_json TEXT;

INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0007_agent_profiles_audit', '2026-12-28T00:00:00.000Z');
