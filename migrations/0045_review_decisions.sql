-- What a person decided about each automatic call: approve, correct or overturn (PRJ-6001). Rows are only added.
CREATE TABLE IF NOT EXISTS review_decisions (
  decision_id TEXT PRIMARY KEY,
  call_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  decision TEXT NOT NULL,
  decided_at TEXT NOT NULL,
  record_json TEXT NOT NULL
);
-- One decision per call: a second reviewer, or a double key press, cannot record it twice.
CREATE UNIQUE INDEX IF NOT EXISTS uq_review_decisions_call ON review_decisions(call_key);
CREATE INDEX IF NOT EXISTS idx_review_decisions_at ON review_decisions(decided_at);
