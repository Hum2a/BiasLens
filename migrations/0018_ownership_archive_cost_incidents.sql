-- Ownership provenance/syndication graph, raw payload archive, agent cost analytics and incident comms
ALTER TABLE articles ADD COLUMN ownership_json TEXT;
ALTER TABLE articles ADD COLUMN raw_hash TEXT;
ALTER TABLE story_clusters ADD COLUMN syndication_graph_json TEXT;

ALTER TABLE raw_archive ADD COLUMN source_id TEXT;
ALTER TABLE raw_archive ADD COLUMN content_type TEXT;
ALTER TABLE raw_archive ADD COLUMN encoding TEXT NOT NULL DEFAULT 'gzip';
ALTER TABLE raw_archive ADD COLUMN original_bytes INTEGER;
CREATE INDEX IF NOT EXISTS idx_raw_archive_feed ON raw_archive(feed_id, fetched_at);
CREATE TABLE IF NOT EXISTS raw_archive_links (
  content_hash TEXT NOT NULL,
  article_id TEXT NOT NULL,
  PRIMARY KEY (content_hash, article_id)
);

CREATE TABLE IF NOT EXISTS agent_cost_events (
  event_id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  day TEXT NOT NULL,
  agent TEXT NOT NULL,
  job_id TEXT,
  run_id TEXT,
  task TEXT,
  provider TEXT,
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  usd REAL NOT NULL DEFAULT 0,
  meta_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_cost_day_agent ON agent_cost_events(day, agent);
CREATE INDEX IF NOT EXISTS idx_agent_cost_job ON agent_cost_events(job_id);

CREATE TABLE IF NOT EXISTS agent_job_kills (
  job_id TEXT PRIMARY KEY,
  killed_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  killed_by TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS incidents (
  incident_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  affected_json TEXT NOT NULL,
  approval_chain_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  created_by TEXT NOT NULL,
  meta_json TEXT
);
CREATE TABLE IF NOT EXISTS incident_updates (
  update_id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  author TEXT NOT NULL,
  approvals_json TEXT NOT NULL,
  publish_state TEXT NOT NULL,
  created_at TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_incident_updates_incident ON incident_updates(incident_id, created_at);
