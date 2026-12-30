-- PRJ-5665: the first story seen with each feed picture. Holds a fingerprint of the address, never the picture or its address.
CREATE TABLE IF NOT EXISTS picture_first_seen (
  fingerprint TEXT PRIMARY KEY,
  story_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  published_at TEXT NOT NULL
) WITHOUT ROWID;
