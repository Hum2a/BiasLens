-- Numeric claim normalisation and independent corroboration origin graph
ALTER TABLE articles ADD COLUMN numeric_claims_json TEXT;
ALTER TABLE story_clusters ADD COLUMN corroboration_json TEXT;
