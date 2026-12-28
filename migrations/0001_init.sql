-- BiasLens D1 schema v1 (PRJ-6051, PRJ-6066)
-- Apply with: wrangler d1 migrations apply biaslens-db --local|--remote
-- Store UTC ISO-8601 strings; JSON columns hold validated payloads from @biaslens/shared schemas.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publishers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  homepage TEXT NOT NULL,
  ownership TEXT NOT NULL DEFAULT '',
  ownership_type TEXT NOT NULL DEFAULT 'unknown',
  region TEXT NOT NULL DEFAULT 'GLOBAL',
  language TEXT NOT NULL DEFAULT 'en',
  verticals_json TEXT NOT NULL DEFAULT '[]',
  trust_tier INTEGER NOT NULL DEFAULT 3 CHECK (trust_tier BETWEEN 1 AND 5),
  attribution_text TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feeds (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES publishers(id),
  kind TEXT NOT NULL CHECK (kind IN ('rss','atom','json','gdelt','guardian')),
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  requires_key INTEGER NOT NULL DEFAULT 0,
  key_env TEXT,
  cadence_minutes INTEGER NOT NULL DEFAULT 15,
  priority INTEGER NOT NULL DEFAULT 3,
  licence_status TEXT NOT NULL DEFAULT 'unknown',
  paywall INTEGER NOT NULL DEFAULT 0,
  excerpt_limit INTEGER NOT NULL DEFAULT 280 CHECK (excerpt_limit BETWEEN 0 AND 280),
  image_rights TEXT NOT NULL DEFAULT 'none',
  attribution_text TEXT NOT NULL,
  tos_url TEXT,
  tos_checked_at TEXT,
  robots_status TEXT NOT NULL DEFAULT 'pending',
  region TEXT NOT NULL DEFAULT 'GLOBAL',
  language TEXT NOT NULL DEFAULT 'en',
  query TEXT,
  notes TEXT,
  etag TEXT,
  last_modified TEXT,
  last_success_at TEXT,
  last_error_at TEXT,
  last_error_class TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feeds_source ON feeds(source_id);
CREATE INDEX IF NOT EXISTS idx_feeds_enabled ON feeds(enabled);

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES publishers(id),
  feed_id TEXT NOT NULL REFERENCES feeds(id),
  title TEXT NOT NULL,
  excerpt TEXT CHECK (excerpt IS NULL OR length(excerpt) <= 280),
  url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  guid TEXT,
  author TEXT,
  published_at TEXT,
  fetched_at TEXT NOT NULL,
  updated_at TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  topics_json TEXT NOT NULL DEFAULT '[]',
  entities_json TEXT NOT NULL DEFAULT '[]',
  rights_json TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  simhash TEXT NOT NULL,
  cluster_id TEXT,
  duplicate_of TEXT REFERENCES articles(id),
  lifecycle TEXT NOT NULL DEFAULT 'active' CHECK (lifecycle IN ('ingested','active','archived','takedown','quarantined')),
  scores_json TEXT,
  explanation_json TEXT,
  created_at TEXT NOT NULL,
  updated_at_ts TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_articles_source_url ON articles(source_id, canonical_url);
CREATE INDEX IF NOT EXISTS idx_articles_content_hash ON articles(content_hash);
CREATE INDEX IF NOT EXISTS idx_articles_cluster ON articles(cluster_id);
CREATE INDEX IF NOT EXISTS idx_articles_published ON articles(published_at);
CREATE INDEX IF NOT EXISTS idx_articles_lifecycle ON articles(lifecycle);

CREATE VIRTUAL TABLE IF NOT EXISTS articles_fts USING fts5(
  title,
  excerpt,
  content='articles',
  content_rowid='rowid',
  tokenize='porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS articles_ai AFTER INSERT ON articles BEGIN
  INSERT INTO articles_fts(rowid, title, excerpt) VALUES (new.rowid, new.title, new.excerpt);
END;
CREATE TRIGGER IF NOT EXISTS articles_ad AFTER DELETE ON articles BEGIN
  INSERT INTO articles_fts(articles_fts, rowid, title, excerpt) VALUES ('delete', old.rowid, old.title, old.excerpt);
END;
CREATE TRIGGER IF NOT EXISTS articles_au AFTER UPDATE ON articles BEGIN
  INSERT INTO articles_fts(articles_fts, rowid, title, excerpt) VALUES ('delete', old.rowid, old.title, old.excerpt);
  INSERT INTO articles_fts(rowid, title, excerpt) VALUES (new.rowid, new.title, new.excerpt);
END;

CREATE TABLE IF NOT EXISTS story_clusters (
  id TEXT PRIMARY KEY,
  representative_headline TEXT NOT NULL,
  representative_article_id TEXT NOT NULL REFERENCES articles(id),
  source_ids_json TEXT NOT NULL DEFAULT '[]',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  topics_json TEXT NOT NULL DEFAULT '[]',
  bias_json TEXT NOT NULL,
  scores_json TEXT,
  lifecycle TEXT NOT NULL DEFAULT 'developing' CHECK (lifecycle IN ('breaking','developing','settled','archived','takedown','quarantined')),
  confidence REAL NOT NULL DEFAULT 0.5,
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_clusters_lastseen ON story_clusters(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_clusters_lifecycle ON story_clusters(lifecycle);

CREATE TABLE IF NOT EXISTS cluster_articles (
  cluster_id TEXT NOT NULL REFERENCES story_clusters(id),
  article_id TEXT NOT NULL REFERENCES articles(id),
  added_at TEXT NOT NULL,
  PRIMARY KEY (cluster_id, article_id)
);

CREATE TABLE IF NOT EXISTS scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL CHECK (target_type IN ('article','cluster')),
  target_id TEXT NOT NULL,
  rubric_version TEXT NOT NULL,
  inputs_hash TEXT NOT NULL,
  score_json TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  UNIQUE (target_type, target_id, rubric_version, inputs_hash)
);
CREATE INDEX IF NOT EXISTS idx_scores_target ON scores(target_type, target_id);

CREATE TABLE IF NOT EXISTS claims (
  claim_id TEXT PRIMARY KEY,
  story_id TEXT NOT NULL REFERENCES articles(id),
  cluster_id TEXT,
  agent TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT 'meme' CHECK (intent IN ('meme','research','other')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','released','expired','converted')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  released_at TEXT,
  idempotency_key TEXT
);
-- At most one active claim per story (atomic claim guard, PRJ-5869)
CREATE UNIQUE INDEX IF NOT EXISTS uq_claims_active_story ON claims(story_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_claims_agent_status ON claims(agent, status);
CREATE INDEX IF NOT EXISTS idx_claims_expires ON claims(expires_at);

CREATE TABLE IF NOT EXISTS feedback (
  feedback_id TEXT PRIMARY KEY,
  story_id TEXT NOT NULL,
  claim_id TEXT,
  agent TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  outcome TEXT,
  posted_url TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  idempotency_key TEXT
);
CREATE INDEX IF NOT EXISTS idx_feedback_story ON feedback(story_id);
CREATE INDEX IF NOT EXISTS idx_feedback_agent ON feedback(agent, created_at);

CREATE TABLE IF NOT EXISTS handoffs (
  handoff_id TEXT PRIMARY KEY,
  brief_id TEXT NOT NULL,
  story_id TEXT NOT NULL,
  cluster_id TEXT NOT NULL,
  claim_id TEXT,
  agent TEXT NOT NULL,
  preset TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_handoffs_story ON handoffs(story_id);

CREATE TABLE IF NOT EXISTS api_keys (
  key_id TEXT PRIMARY KEY,
  key_prefix TEXT NOT NULL UNIQUE,
  key_hash TEXT NOT NULL,
  agent TEXT NOT NULL,
  scopes_json TEXT NOT NULL DEFAULT '["stories:read"]',
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_api_keys_prefix ON api_keys(key_prefix);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON idempotency_keys(expires_at);

CREATE TABLE IF NOT EXISTS ingestion_runs (
  run_id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  stats_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS fetch_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feed_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  status TEXT NOT NULL,
  http_status INTEGER,
  latency_ms INTEGER,
  items INTEGER NOT NULL DEFAULT 0,
  error_class TEXT,
  error_message TEXT
);
CREATE INDEX IF NOT EXISTS idx_fetch_attempts_feed_ts ON fetch_attempts(feed_id, ts);

CREATE TABLE IF NOT EXISTS moderation_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT,
  actor TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_events(target_type, target_id, ts);

CREATE TABLE IF NOT EXISTS raw_archive (
  content_hash TEXT PRIMARY KEY,
  feed_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  bytes INTEGER NOT NULL
);

INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0001_init', '2026-12-28T00:00:00.000Z');
