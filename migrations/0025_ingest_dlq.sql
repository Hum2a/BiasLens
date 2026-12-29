-- Dead-letter queue for failed ingestion fetches/items with replay/discard lifecycle (PRJ-5604)
CREATE TABLE IF NOT EXISTS ingest_dlq (
  dlq_id TEXT PRIMARY KEY,
  feed_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'feed_error',
  error_class TEXT NOT NULL,
  error_message TEXT NOT NULL,
  item_url TEXT,
  item_title TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  first_failed_at TEXT NOT NULL,
  last_failed_at TEXT NOT NULL,
  replayed_at TEXT,
  replayed_run_id TEXT,
  replayed_stories INTEGER,
  discarded_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ingest_dlq_status ON ingest_dlq(status, last_failed_at);
CREATE INDEX IF NOT EXISTS idx_ingest_dlq_feed ON ingest_dlq(feed_id, last_failed_at);
