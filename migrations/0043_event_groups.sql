-- How each group was formed: rule version, how close its stories are, and the one that fits least (PRJ-6079).
ALTER TABLE story_clusters ADD COLUMN grouping_json TEXT;
-- One active claim per event, not per story (PRJ-5871). Where an event already has several, the earliest stays.
UPDATE claims SET status = 'released', released_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'active' AND cluster_id IS NOT NULL AND claim_id NOT IN (
  SELECT claim_id FROM (
    SELECT claim_id, ROW_NUMBER() OVER (PARTITION BY cluster_id ORDER BY created_at, claim_id) AS place FROM claims WHERE status = 'active' AND cluster_id IS NOT NULL
  ) WHERE place = 1
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_claims_active_cluster ON claims(cluster_id) WHERE status = 'active';
