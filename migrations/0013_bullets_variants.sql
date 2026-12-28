-- Grounded cluster bullets with staleness, and summary variants (PRJ-5644, PRJ-5647)
ALTER TABLE story_clusters ADD COLUMN bullets_json TEXT;
ALTER TABLE story_clusters ADD COLUMN bullets_as_of TEXT;
ALTER TABLE story_clusters ADD COLUMN bullets_version TEXT;
ALTER TABLE story_clusters ADD COLUMN bullets_material_hash TEXT;
ALTER TABLE story_clusters ADD COLUMN bullets_stale INTEGER NOT NULL DEFAULT 0;
ALTER TABLE story_clusters ADD COLUMN bullets_stale_since TEXT;
ALTER TABLE story_clusters ADD COLUMN summary_variants_json TEXT;
