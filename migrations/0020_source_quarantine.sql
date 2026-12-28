-- Source feed quarantine for outage/poisoning incidents (PRJ-6213)
CREATE TABLE IF NOT EXISTS source_quarantines (
  source_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  quarantined_at TEXT NOT NULL,
  quarantined_by TEXT NOT NULL,
  released_at TEXT,
  released_by TEXT,
  incident_opened_at TEXT
);
