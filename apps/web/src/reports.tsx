/** Report a problem with a story, then follow the outcome (PRJ-6183). The tracking codes stay in this browser. */
import { useEffect, useState } from "react";
import { REPORT_APPEAL_WINDOW_DAYS, REPORT_REASONS, REPORT_TARGET_HOURS, type ReportReason } from "@biaslens/shared";

const KEY = "biaslens_reports";
export interface SavedReport {
  id: string;
  headline: string;
}

export function parseReports(raw: string | null): SavedReport[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((r): r is SavedReport => typeof r?.id === "string" && typeof r?.headline === "string") : [];
  } catch {
    return [];
  }
}

function readReports(): SavedReport[] {
  try {
    return parseReports(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

function writeReports(reports: SavedReport[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(reports.slice(0, 50)));
    return true;
  } catch {
    return false;
  }
}

interface Outcome {
  outcome: "upheld" | "rejected";
  reason: string;
  note: string | null;
}
export interface ReportView {
  status: "open" | "decided" | "appealed" | "closed";
  dueAt: string;
  decision: Outcome | null;
  appeal: { dueAt: string; decision: Outcome | null } | null;
  canAppeal: boolean;
}

const day = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const describe = (d: Outcome) => `${d.outcome === "upheld" ? "We agreed with you" : "We did not agree"}: ${d.reason.charAt(0).toLowerCase()}${d.reason.slice(1)}.${d.note ? ` ${d.note}` : ""}`;

export function reportStatusText(r: ReportView): string {
  if (r.appeal?.decision) return `Appeal decided. ${describe(r.appeal.decision)}`;
  if (r.appeal) return `Appeal sent. A different reviewer aims to decide by ${day(r.appeal.dueAt)}.`;
  if (r.decision) return describe(r.decision);
  return `Waiting for review. We aim to decide by ${day(r.dueAt)}.`;
}

async function send(url: string, body?: unknown) {
  const res = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.detail ?? `Request failed (${res.status})`);
  return json.report as ReportView & { reportId: string };
}

export function ReportStory({ storyId, headline }: { storyId: string; headline: string }) {
  const [reason, setReason] = useState<ReportReason | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) return;
    setBusy(true);
    setMessage(null);
    try {
      const report = await send("/api/v1/reports", { storyId, reason, note });
      const saved = writeReports([{ id: report.reportId, headline }, ...readReports()]);
      setSent(true);
      setMessage(saved ? `Report sent. We aim to decide within ${REPORT_TARGET_HOURS} hours. See the outcome on the Saved page in this browser.` : `Report sent. Your browser could not store it, so keep this code to check the outcome: ${report.reportId}`);
    } catch (err) {
      setMessage(`The report was not sent. ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="report">
      <summary>Report a problem</summary>
      {!sent && (
        <form onSubmit={submit} aria-label={`Report a problem with ${headline}`}>
          <label className="field">
            <span>What is wrong?</span>
            <select required value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
              <option value="">Choose a reason</option>
              {Object.entries(REPORT_REASONS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Details (optional). Please leave out personal information.</span>
            <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="submit" className="btn btn--ghost" disabled={busy}>
            {busy ? "Sending…" : "Send report"}
          </button>
        </form>
      )}
      <p role="status">{message}</p>
    </details>
  );
}

function ReportRow({ saved, onForget }: { saved: SavedReport; onForget: () => void }) {
  const [report, setReport] = useState<ReportView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statement, setStatement] = useState("");
  const url = `/api/v1/reports/${encodeURIComponent(saved.id)}`;

  useEffect(() => {
    let cancelled = false;
    send(url).then(
      (r) => !cancelled && setReport(r),
      (e: Error) => !cancelled && setError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [url]);

  const appeal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setReport(await send(`${url}/appeal`, { statement }));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <li>
      <strong>{saved.headline}</strong>
      <p role="status">{error ?? (report ? reportStatusText(report) : "Checking…")}</p>
      {report?.canAppeal && (
        <details className="report">
          <summary>Appeal this decision</summary>
          <form onSubmit={appeal}>
            <label className="field">
              <span>Tell a different reviewer what was missed. You can appeal once, within {REPORT_APPEAL_WINDOW_DAYS} days.</span>
              <textarea required rows={3} minLength={10} maxLength={1000} value={statement} onChange={(e) => setStatement(e.target.value)} />
            </label>
            <button type="submit" className="btn btn--ghost">
              Send appeal
            </button>
          </form>
        </details>
      )}
      <button type="button" className="btn btn--ghost" onClick={onForget} aria-label={`Remove the report about ${saved.headline} from this list`}>
        Remove from list
      </button>
    </li>
  );
}

export function MyReports() {
  const [reports, setReports] = useState(readReports);
  if (reports.length === 0) return null;
  return (
    <section className="panel my-reports" aria-labelledby="my-reports-title">
      <h2 id="my-reports-title">Your reports ({reports.length})</h2>
      <ul>
        {reports.map((r) => (
          <ReportRow
            key={r.id}
            saved={r}
            onForget={() => {
              const next = reports.filter((x) => x.id !== r.id);
              writeReports(next);
              setReports(next);
            }}
          />
        ))}
      </ul>
    </section>
  );
}
