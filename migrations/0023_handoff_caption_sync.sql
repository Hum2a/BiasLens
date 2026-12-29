-- Caption edit-back sync, caption version history and caption A/B variant feedback (PRJ-5886, PRJ-5897)
ALTER TABLE handoffs ADD COLUMN caption TEXT;
ALTER TABLE handoffs ADD COLUMN caption_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE handoffs ADD COLUMN caption_history_json TEXT;
ALTER TABLE claims ADD COLUMN caption TEXT;
ALTER TABLE claims ADD COLUMN caption_version INTEGER;
ALTER TABLE claims ADD COLUMN caption_updated_at TEXT;
ALTER TABLE feedback ADD COLUMN caption_variant_id TEXT;
ALTER TABLE feedback ADD COLUMN caption_style TEXT;
