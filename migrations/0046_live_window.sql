-- One outlet's stories are read by source now that the site no longer loads every story (docs/ops/LIVE_WINDOW.md).
CREATE INDEX IF NOT EXISTS idx_articles_source ON articles(source_id);
