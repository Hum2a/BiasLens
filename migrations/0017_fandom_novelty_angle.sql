-- Fandom relevance, corpus novelty and angle novelty (controversy lives inside scores_json)
ALTER TABLE articles ADD COLUMN fandom_json TEXT;
ALTER TABLE articles ADD COLUMN novelty_json TEXT;
ALTER TABLE story_clusters ADD COLUMN angle_novelty_json TEXT;
