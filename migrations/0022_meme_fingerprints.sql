-- Meme-level fingerprint dedupe registry and cooldown history (PRJ-5872, PRJ-5873)
CREATE TABLE IF NOT EXISTS meme_fingerprints (
  fingerprint TEXT PRIMARY KEY,
  cluster_id TEXT NOT NULL,
  story_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  format TEXT,
  angle_key TEXT NOT NULL,
  caption_hash TEXT NOT NULL,
  handoff_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meme_fingerprints_agent_created ON meme_fingerprints(agent, created_at);
CREATE INDEX IF NOT EXISTS idx_meme_fingerprints_cluster ON meme_fingerprints(cluster_id, created_at);
