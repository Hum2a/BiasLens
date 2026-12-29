-- Meme jobs and artifacts with headline/cluster lineage, rights and moderation metadata (PRJ-6059)
CREATE TABLE IF NOT EXISTS meme_jobs (
  job_id TEXT PRIMARY KEY,
  story_id TEXT NOT NULL,
  cluster_id TEXT,
  agent TEXT NOT NULL,
  template_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed')),
  artifact_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_meme_jobs_story ON meme_jobs(story_id, created_at);
CREATE TABLE IF NOT EXISTS meme_artifacts (
  artifact_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  story_id TEXT NOT NULL,
  cluster_id TEXT,
  brief_id TEXT,
  claim_id TEXT,
  template_id TEXT NOT NULL,
  template_version TEXT NOT NULL,
  input_story_ids_json TEXT NOT NULL,
  input_cluster_ids_json TEXT NOT NULL,
  caption TEXT NOT NULL,
  caption_variant_id TEXT,
  caption_style TEXT,
  model_version TEXT NOT NULL,
  r2_keys_json TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  moderation_status TEXT NOT NULL DEFAULT 'pending' CHECK (moderation_status IN ('pending','approved','rejected','quarantined')),
  moderation_reason TEXT,
  licence_json TEXT NOT NULL,
  attribution TEXT NOT NULL,
  source_url TEXT,
  agent TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meme_artifacts_story ON meme_artifacts(story_id, created_at);
CREATE INDEX IF NOT EXISTS idx_meme_artifacts_cluster ON meme_artifacts(cluster_id, created_at);
CREATE INDEX IF NOT EXISTS idx_meme_artifacts_status ON meme_artifacts(moderation_status, created_at);
