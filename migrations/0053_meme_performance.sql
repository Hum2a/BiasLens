-- PRJ-5829 to PRJ-5832: meme results with the scores each story had, and weight changes waiting for a person's decision.
CREATE TABLE IF NOT EXISTS meme_performance (
  record_id TEXT PRIMARY KEY,
  measured_at TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meme_performance_measured ON meme_performance(measured_at);
CREATE TABLE IF NOT EXISTS weight_proposals (
  proposal_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  record_json TEXT NOT NULL
);
