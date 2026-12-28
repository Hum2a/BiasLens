-- Multi-label topic classifications, NER entity payloads and sentiment divergence
ALTER TABLE articles ADD COLUMN topic_labels_json TEXT;
ALTER TABLE articles ADD COLUMN sentiment_json TEXT;
ALTER TABLE story_clusters ADD COLUMN topic_counts_json TEXT;
