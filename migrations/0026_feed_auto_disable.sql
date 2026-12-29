-- Feed stale/auto-disable state columns (PRJ-5601)
ALTER TABLE feeds ADD COLUMN auto_disabled_at TEXT;
ALTER TABLE feeds ADD COLUMN auto_disabled_reason TEXT;
