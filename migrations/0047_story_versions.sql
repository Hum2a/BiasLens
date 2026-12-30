-- Keep the old wording when an outlet changes a headline or excerpt (PRJ-5625). A trigger covers every way a story is saved.
-- Rolling back to an earlier update is not an edit, so only a more recent copy counts.
CREATE TABLE IF NOT EXISTS story_versions (
  story_id TEXT NOT NULL,
  replaced_at TEXT NOT NULL,
  title TEXT NOT NULL,
  excerpt TEXT,
  PRIMARY KEY (story_id, replaced_at)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS story_versions_keep AFTER UPDATE OF title, excerpt ON articles
WHEN (OLD.title IS NOT NEW.title OR OLD.excerpt IS NOT NEW.excerpt) AND NEW.lifecycle <> 'takedown' AND NEW.updated_at_ts > OLD.updated_at_ts BEGIN
  INSERT OR IGNORE INTO story_versions (story_id, replaced_at, title, excerpt) VALUES (OLD.id, NEW.updated_at_ts, OLD.title, OLD.excerpt);
END;
-- Old wording goes when the story goes.
CREATE TRIGGER IF NOT EXISTS story_versions_takedown AFTER UPDATE OF lifecycle ON articles
WHEN NEW.lifecycle = 'takedown' BEGIN
  DELETE FROM story_versions WHERE story_id = NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS story_versions_delete AFTER DELETE ON articles BEGIN
  DELETE FROM story_versions WHERE story_id = OLD.id;
END;
