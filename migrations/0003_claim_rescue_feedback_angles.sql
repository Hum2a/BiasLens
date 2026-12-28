-- Claim rescue nudge/heartbeat timestamps (PRJ-5875) and brief angle feedback (PRJ-5902)
ALTER TABLE claims ADD COLUMN nudged_at TEXT;
ALTER TABLE claims ADD COLUMN last_heartbeat_at TEXT;

ALTER TABLE feedback ADD COLUMN angle_id TEXT;
ALTER TABLE feedback ADD COLUMN angle_outcome TEXT;
ALTER TABLE feedback ADD COLUMN rejection_reason TEXT;
ALTER TABLE feedback ADD COLUMN brief_version TEXT;
CREATE INDEX IF NOT EXISTS idx_feedback_brief_version ON feedback(brief_version);

INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0003_claim_rescue_feedback_angles', '2026-12-28T00:00:00.000Z');
