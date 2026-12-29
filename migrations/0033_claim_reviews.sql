-- ClaimReview structured data ingestion with versions and verdict taxonomy (PRJ-5661)
CREATE TABLE IF NOT EXISTS claim_reviews (
  record_id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL,
  logical_version INTEGER NOT NULL,
  source_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  url TEXT NOT NULL,
  claim_reviewed TEXT NOT NULL,
  original_rating TEXT NOT NULL,
  normalized_verdict TEXT NOT NULL,
  rating_rule TEXT NOT NULL,
  rating_confidence REAL NOT NULL,
  review_date TEXT,
  publisher_name TEXT,
  item_reviewed_name TEXT,
  claim_url TEXT,
  provenance_json TEXT NOT NULL,
  supersedes TEXT,
  fetched_at TEXT NOT NULL,
  UNIQUE (review_id, logical_version)
);
CREATE INDEX IF NOT EXISTS idx_claim_reviews_review ON claim_reviews(review_id, logical_version);
CREATE INDEX IF NOT EXISTS idx_claim_reviews_source ON claim_reviews(source_id, fetched_at);
