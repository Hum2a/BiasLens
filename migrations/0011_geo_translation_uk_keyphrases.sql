-- Geo tagging, original-language provenance, UK relevance and cluster keyphrases
ALTER TABLE articles ADD COLUMN geo_json TEXT;
ALTER TABLE articles ADD COLUMN translation_json TEXT;
ALTER TABLE articles ADD COLUMN uk_relevance_json TEXT;
ALTER TABLE story_clusters ADD COLUMN keyphrases_json TEXT;
