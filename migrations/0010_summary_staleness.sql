-- Summary provenance and staleness tracking (PRJ-5649)
ALTER TABLE story_clusters ADD COLUMN summary_as_of TEXT;
ALTER TABLE story_clusters ADD COLUMN summary_version TEXT;
ALTER TABLE story_clusters ADD COLUMN summary_material_hash TEXT;
ALTER TABLE story_clusters ADD COLUMN summary_stale INTEGER NOT NULL DEFAULT 0;
ALTER TABLE story_clusters ADD COLUMN summary_stale_since TEXT;
