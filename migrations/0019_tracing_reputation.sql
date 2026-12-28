-- Request-id tracing on claims/handoffs/audit events + reputation resets (abuse/reputation/digest features)
ALTER TABLE claims ADD COLUMN request_id TEXT;
ALTER TABLE handoffs ADD COLUMN request_id TEXT;
ALTER TABLE audit_events ADD COLUMN request_id TEXT;
CREATE INDEX IF NOT EXISTS idx_audit_request ON audit_events(request_id);
CREATE TABLE IF NOT EXISTS reputation_resets (
  agent TEXT PRIMARY KEY,
  reset_at TEXT NOT NULL,
  reset_by TEXT NOT NULL,
  reason TEXT NOT NULL
);
