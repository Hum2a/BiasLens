-- Meme outcome feedback loop: drafted/posted/performed/flopped outcomes with bucket-only display (PRJ-5973)
CREATE TABLE IF NOT EXISTS meme_outcomes (
  outcome_id TEXT PRIMARY KEY,
  story_id TEXT NOT NULL,
  cluster_id TEXT,
  agent TEXT NOT NULL,
  claim_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('drafted','posted','performed','flopped')),
  posted_url TEXT,
  performance_bucket TEXT NOT NULL CHECK (performance_bucket IN ('unrated','flopped','steady','performed')),
  platform TEXT,
  metrics_json TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meme_outcomes_story ON meme_outcomes(story_id, created_at);
CREATE INDEX IF NOT EXISTS idx_meme_outcomes_agent ON meme_outcomes(agent, created_at);
CREATE INDEX IF NOT EXISTS idx_meme_outcomes_cluster ON meme_outcomes(cluster_id, created_at);
