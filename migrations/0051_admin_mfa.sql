-- PRJ-6201: a second step for admin and moderator keys, and audit records that cannot be rewritten.
CREATE TABLE IF NOT EXISTS admin_mfa (
  key_id TEXT PRIMARY KEY,
  secret TEXT NOT NULL,
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  last_step INTEGER NOT NULL DEFAULT 0
);

-- The only change allowed is replacing a name when someone asks to be erased.
CREATE TRIGGER IF NOT EXISTS audit_events_no_rewrite
BEFORE UPDATE ON audit_events
WHEN NEW.ts IS NOT OLD.ts
  OR NEW.action IS NOT OLD.action
  OR NEW.target_type IS NOT OLD.target_type
  OR NEW.meta_json IS NOT OLD.meta_json
  OR NEW.request_id IS NOT OLD.request_id
  OR (NEW.actor IS NOT OLD.actor AND NEW.actor <> 'erased_subject')
  OR (NEW.target_id IS NOT OLD.target_id AND NEW.target_id <> 'erased_subject')
  OR (NEW.actor_profile_json IS NOT OLD.actor_profile_json AND NEW.actor_profile_json IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'audit records cannot be changed');
END;
