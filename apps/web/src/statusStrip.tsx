/** One line on how fresh the headlines are and which outlets are missing (PRJ-6002). */
import { useEffect, useState } from "react";
import { formatClock, formatRelativeTime, type HealthResponse } from "./lib";

export interface FeedHealth {
  sourceId: string;
  sourceName: string;
  enabled: boolean;
  status: string;
  lastSuccessAt: string | null;
}

export interface OutletState {
  id: string;
  name: string;
  lastReadAt: string | null;
  /** In words, or null when nothing is wrong. */
  problem: string | null;
}

const PROBLEMS: Record<string, string> = {
  degraded: "failed at the last update",
  down: "not answering",
  auto_disabled: "switched off after repeated failures",
  licence_expired: "stopped because its licence ran out",
};
const HOUR = 3_600_000;

/** One row per outlet, those with a problem first. A skipped update is not blamed on the outlets. */
export function outletStates(feeds: FeedHealth[]): OutletState[] {
  const on = feeds.filter((f) => f.enabled);
  const newest = Math.max(...on.map((f) => (f.lastSuccessAt ? Date.parse(f.lastSuccessAt) : 0)), 0);
  const rows = new Map<string, OutletState>();
  for (const f of on) {
    const row = rows.get(f.sourceId) ?? { id: f.sourceId, name: f.sourceName, lastReadAt: null, problem: null };
    if (f.lastSuccessAt && (!row.lastReadAt || f.lastSuccessAt > row.lastReadAt)) row.lastReadAt = f.lastSuccessAt;
    row.problem ??= PROBLEMS[f.status] ?? (f.lastSuccessAt && newest - Date.parse(f.lastSuccessAt) > 2 * HOUR ? "missed the last update" : null);
    rows.set(f.sourceId, row);
  }
  return [...rows.values()].sort((a, b) => Number(Boolean(b.problem)) - Number(Boolean(a.problem)) || a.name.localeCompare(b.name));
}

/** Why the headlines are old, and when newer ones are due. */
export function updateNote(updates: HealthResponse["updates"]): string {
  if (!updates) return "";
  if (updates.paused === "switched_off") return "Updates are switched off for now.";
  if (updates.paused === "limit") return "Updates are paused by a usage limit.";
  if (updates.paused === "daily_limit") return `Updates are paused because today's free allowance is used up. The next one is due ${formatClock(updates.nextAt)}.`;
  return `The next update is due ${formatClock(updates.nextAt)}.`;
}

export function StatusLine({ health, outlets, nowMs = Date.now() }: { health: HealthResponse; outlets: OutletState[]; nowMs?: number }) {
  const missing = outlets.filter((o) => o.problem);
  const names = missing.slice(0, 3).map((o) => o.name).join(", ") + (missing.length > 3 ? ` and ${missing.length - 3} more` : "");
  const paused = health.updates?.paused;
  return (
    <>
      <span className={`status-strip__dot${health.freshness.stale || paused || missing.length ? " is-warn" : ""}`} aria-hidden="true" />
      Headlines updated {formatRelativeTime(health.freshness.latestFetchedAt, nowMs)}
      {paused && " · updates paused"}
      {missing.length > 0 && ` · missing: ${names}`}
      {!paused && health.updates?.nextAt && ` · next ${formatClock(health.updates.nextAt)}`}
    </>
  );
}

const OPEN_KEY = "biaslens_status_open";

export function StatusStrip({ health }: { health: HealthResponse }) {
  const [feeds, setFeeds] = useState<FeedHealth[] | null>(null);
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(OPEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/sources/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => !cancelled && j?.feeds && setFeeds(j.feeds))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [health.freshness.latestFetchedAt]);
  const outlets = outletStates(feeds ?? []);
  return (
    <details
      className="status-strip"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        setOpen(next);
        try {
          localStorage.setItem(OPEN_KEY, next ? "1" : "0");
        } catch {
          /* private mode */
        }
      }}
    >
      <summary>
        <StatusLine health={health} outlets={outlets} />
      </summary>
      <p>
        {updateNote(health.updates)} {health.counts.stories.toLocaleString()} stories are stored.
        {health.queues && ` ${health.queues.toCheck.toLocaleString()} risky ${health.queues.toCheck === 1 ? "story is" : "stories are"} waiting for a person to check.`} {health.counts.activeClaims.toLocaleString()} {health.counts.activeClaims === 1 ? "is" : "are"} claimed for a meme.
      </p>
      {feeds === null ? (
        <p>Outlet details are not available right now.</p>
      ) : (
        <ul>
          {outlets.map((o) => (
            <li key={o.id} className={o.problem ? "is-warn" : undefined}>
              <a href={`/sources/${encodeURIComponent(o.id)}`}>{o.name}</a>: {o.problem ? `${o.problem}, ` : ""}
              {o.lastReadAt ? `last read ${formatRelativeTime(o.lastReadAt)}` : "not read yet"}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
