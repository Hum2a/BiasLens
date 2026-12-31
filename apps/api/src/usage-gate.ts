/**
 * Hard free-tier gate (account-wide).
 *
 * Combines two sources of truth for D1 usage:
 *   1. Local D1 usage_ledger (updated by Worker requests & ingestion runs).
 *   2. Cloudflare GraphQL account-wide D1 analytics (d1AnalyticsAdaptiveGroups across EVERY D1
 *      database on the account — production, staging, preview, search, scratch, other apps).
 *
 * Effective D1 reads/writes today = Math.max(localLedger, accountAnalytics).
 * If Cloudflare analytics is required (CLOUDFLARE_ANALYTICS_TOKEN configured or
 * REQUIRE_ACCOUNT_ANALYTICS === "true") and the analytics query fails or the token is missing,
 * the gate FAILS CLOSED (blocks writes & ingestion) so uncounted bursts cannot slip through.
 *
 * Budgets (env vars, safe defaults under free limits even on Workers Paid):
 *   BUDGET_D1_ROWS_WRITTEN_PER_DAY   default 50000    (D1 free: 100,000 rows written/day)
 *   BUDGET_D1_ROWS_READ_PER_DAY      default 2500000  (D1 free: 5,000,000 rows read/day)
 *   BUDGET_D1_ROWS_WRITTEN_PER_RUN   default 15000    (cap on rows written by one ingestion run)
 *   BUDGET_NEON_CU_HOURS_PER_MONTH   default 60       (Neon Free: 100 CU-hours/month)
 *   BUDGET_NEON_STORAGE_GB           default 0.4      (Neon Free: 0.5 GB)
 *   BUDGET_R2_OPS_PER_DAY            default 5000
 *   FREE_TIER_GATE_ENABLED           default true ("false" disables the gate; not recommended)
 *   CLOUDFLARE_ACCOUNT_ID            Cloudflare account tag for GraphQL D1 analytics
 *   CLOUDFLARE_ANALYTICS_TOKEN       Scoped read-only Account Analytics Read token (secret)
 *   REQUIRE_ACCOUNT_ANALYTICS        "true" in deployed envs so missing token fails closed
 */
import type { D1Like, D1Stmt } from "./d1";

export interface UsageBudgets {
  d1RowsWrittenPerDay: number;
  d1RowsReadPerDay: number;
  d1RowsWrittenPerRun: number;
  neonCuHoursPerMonth: number;
  neonStorageGb: number;
  r2OpsPerDay: number;
  enabled: boolean;
}

export const DEFAULT_BUDGETS: UsageBudgets = {
  d1RowsWrittenPerDay: 50_000,
  d1RowsReadPerDay: 2_500_000,
  d1RowsWrittenPerRun: 15_000,
  neonCuHoursPerMonth: 60,
  neonStorageGb: 0.4,
  r2OpsPerDay: 5_000,
  enabled: true,
};

export const FREE_LIMITS = {
  d1RowsWrittenPerDay: 100_000,
  d1RowsReadPerDay: 5_000_000,
  neonCuHoursPerMonth: 100,
  neonStorageGb: 0.5,
};

const CLOUDFLARE_GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";
const ANALYTICS_CACHE_TTL_MS = 60_000;

function num(env: Record<string, string | undefined>, key: string, fallback: number): number {
  const n = Number(env[key] ?? "");
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function resolveBudgets(env: Record<string, string | undefined> = {}): UsageBudgets {
  return {
    d1RowsWrittenPerDay: num(env, "BUDGET_D1_ROWS_WRITTEN_PER_DAY", DEFAULT_BUDGETS.d1RowsWrittenPerDay),
    d1RowsReadPerDay: num(env, "BUDGET_D1_ROWS_READ_PER_DAY", DEFAULT_BUDGETS.d1RowsReadPerDay),
    d1RowsWrittenPerRun: num(env, "BUDGET_D1_ROWS_WRITTEN_PER_RUN", DEFAULT_BUDGETS.d1RowsWrittenPerRun),
    neonCuHoursPerMonth: num(env, "BUDGET_NEON_CU_HOURS_PER_MONTH", DEFAULT_BUDGETS.neonCuHoursPerMonth),
    neonStorageGb: num(env, "BUDGET_NEON_STORAGE_GB", DEFAULT_BUDGETS.neonStorageGb),
    r2OpsPerDay: num(env, "BUDGET_R2_OPS_PER_DAY", DEFAULT_BUDGETS.r2OpsPerDay),
    enabled: env.FREE_TIER_GATE_ENABLED !== "false",
  };
}

export interface D1Meter {
  rowsRead: number;
  rowsWritten: number;
}

const originals = new WeakMap<D1Like, D1Like>();

/** The database behind a metered one, for work that keeps its own count. Metering it twice would charge the budget twice. */
export function unmetered(db: D1Like): D1Like {
  let d = db;
  while (originals.has(d)) d = originals.get(d)!;
  return d;
}

/** Wraps a D1 binding and accumulates meta.rows_read / meta.rows_written from every statement. */
export function meterD1(db: D1Like, meter: D1Meter): D1Like {
  const add = (res: unknown) => {
    const meta = (res as { meta?: { rows_read?: number; rows_written?: number } } | null)?.meta;
    if (meta) {
      meter.rowsRead += Number(meta.rows_read ?? 0);
      meter.rowsWritten += Number(meta.rows_written ?? 0);
    }
  };
  const wrapStmt = (stmt: D1Stmt): D1Stmt => {
    const wrapped: D1Stmt = {
      bind: (...values: unknown[]) => wrapStmt(stmt.bind(...values)),
      first: async <T = Record<string, unknown>>(colName?: string) => {
        // first() does not expose meta; count the lookup as one row read.
        meter.rowsRead += 1;
        return (stmt as unknown as { first<U>(c?: string): Promise<U | null> }).first<T>(colName);
      },
      all: async <T = Record<string, unknown>>() => {
        const res = await stmt.all<T>();
        add(res);
        return res;
      },
      run: async () => {
        const res = await stmt.run();
        add(res);
        return res;
      },
    };
    return wrapped;
  };
  const wrappedDb: D1Like = {
    prepare: (sql: string) => wrapStmt(db.prepare(sql)),
  };
  if (db.batch) {
    wrappedDb.batch = async (statements: D1Stmt[]) => {
      const originals = statements.map((s) => (s as unknown as { __orig?: D1Stmt }).__orig ?? s);
      const res = (await db.batch!(originals)) as unknown[];
      for (const r of res ?? []) add(r);
      return res;
    };
  }
  wrappedDb.prepare = (sql: string) => {
    const orig = db.prepare(sql);
    const build = (o: D1Stmt): D1Stmt => {
      const w = wrapStmt(o) as D1Stmt & { __orig?: D1Stmt };
      w.__orig = o;
      w.bind = (...values: unknown[]) => build(o.bind(...values));
      return w;
    };
    return build(orig);
  };
  originals.set(wrappedDb, db);
  return wrappedDb;
}

export interface LedgerDay {
  day: string;
  d1RowsRead: number;
  d1RowsWritten: number;
  neonActiveMs: number;
  neonCuMs: number;
  r2Ops: number;
  ingestionRuns: number;
  skippedRuns: number;
}

export interface AccountD1DatabaseUsage {
  databaseId: string;
  rowsRead: number;
  rowsWritten: number;
}

export interface AccountD1Analytics {
  status: "ok" | "unconfigured" | "error";
  day: string;
  d1RowsRead: number;
  d1RowsWritten: number;
  byDatabase: AccountD1DatabaseUsage[];
  fetchedAt: string | null;
  cached: boolean;
  error?: string;
}

export interface GateDecision {
  allowed: boolean;
  reasons: string[];
  /** Effective day usage (max of local ledger and account-wide Cloudflare D1 analytics). */
  day: LedgerDay;
  /** Local D1 ledger usage for this database only. */
  localDay: LedgerDay;
  /** Account-wide Cloudflare GraphQL D1 analytics across all databases on the account. */
  accountAnalytics: AccountD1Analytics;
  month: { d1RowsRead: number; d1RowsWritten: number; neonCuHours: number; neonActiveHours: number };
  budgets: UsageBudgets;
  neonStorageGb: number | null;
}

const emptyDay = (day: string): LedgerDay => ({ day, d1RowsRead: 0, d1RowsWritten: 0, neonActiveMs: 0, neonCuMs: 0, r2Ops: 0, ingestionRuns: 0, skippedRuns: 0 });

interface AnalyticsCacheEntry {
  key: string;
  expiresAt: number;
  value: AccountD1Analytics;
}
let analyticsCache: AnalyticsCacheEntry | null = null;

export function resetAccountAnalyticsCache(): void {
  analyticsCache = null;
}

function nextUtcDay(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Fetches today's actual D1 rows read and written across ALL databases on the Cloudflare account
 * using Cloudflare's GraphQL Analytics API (d1AnalyticsAdaptiveGroups).
 */
export async function fetchAccountD1Analytics(
  env: Record<string, string | undefined>,
  day: string,
  opts: { fetcher?: FetchLike; bypassCache?: boolean; nowMs?: number } = {},
): Promise<AccountD1Analytics> {
  const token = env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const required = env.REQUIRE_ACCOUNT_ANALYTICS === "true";

  if (!token || !accountId) {
    if (required) {
      return {
        status: "error",
        day,
        d1RowsRead: 0,
        d1RowsWritten: 0,
        byDatabase: [],
        fetchedAt: null,
        cached: false,
        error: !token ? "CLOUDFLARE_ANALYTICS_TOKEN secret is not set" : "CLOUDFLARE_ACCOUNT_ID var is not set",
      };
    }
    return {
      status: "unconfigured",
      day,
      d1RowsRead: 0,
      d1RowsWritten: 0,
      byDatabase: [],
      fetchedAt: null,
      cached: false,
    };
  }

  const nowMs = opts.nowMs ?? Date.now();
  const cacheKey = `${accountId}:${day}`;
  if (!opts.bypassCache && analyticsCache && analyticsCache.key === cacheKey && analyticsCache.expiresAt > nowMs) {
    return { ...analyticsCache.value, cached: true };
  }

  const startIso = `${day}T00:00:00Z`;
  const endIso = `${nextUtcDay(day)}T00:00:00Z`;
  const query = `query($accountTag: string!, $start: Time!, $end: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        d1AnalyticsAdaptiveGroups(
          limit: 500
          filter: { datetimeHour_geq: $start, datetimeHour_lt: $end }
        ) {
          dimensions { databaseId }
          sum { rowsRead rowsWritten }
        }
      }
    }
  }`;

  const doFetch = opts.fetcher ?? (globalThis.fetch as FetchLike);
  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    let res: Response;
    try {
      res = await doFetch(CLOUDFLARE_GRAPHQL_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query, variables: { accountTag: accountId, start: startIso, end: endIso } }),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (!res.ok) {
      return {
        status: "error",
        day,
        d1RowsRead: 0,
        d1RowsWritten: 0,
        byDatabase: [],
        fetchedAt: null,
        cached: false,
        error: `Cloudflare GraphQL HTTP ${res.status}`,
      };
    }

    const payload = (await res.json()) as {
      errors?: { message?: string }[] | null;
      data?: {
        viewer?: {
          accounts?: {
            d1AnalyticsAdaptiveGroups?: {
              dimensions?: { databaseId?: string };
              sum?: { rowsRead?: number; rowsWritten?: number };
            }[];
          }[];
        };
      };
    };

    if (payload.errors && payload.errors.length > 0) {
      return {
        status: "error",
        day,
        d1RowsRead: 0,
        d1RowsWritten: 0,
        byDatabase: [],
        fetchedAt: null,
        cached: false,
        error: payload.errors.map((e) => e.message ?? "GraphQL error").join("; ").slice(0, 300),
      };
    }

    const groups = payload.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups ?? [];
    const byDbMap = new Map<string, { rowsRead: number; rowsWritten: number }>();
    let totalRead = 0;
    let totalWritten = 0;
    for (const g of groups) {
      const dbId = g.dimensions?.databaseId ?? "unknown";
      const rr = Number(g.sum?.rowsRead ?? 0);
      const rw = Number(g.sum?.rowsWritten ?? 0);
      totalRead += rr;
      totalWritten += rw;
      const cur = byDbMap.get(dbId) ?? { rowsRead: 0, rowsWritten: 0 };
      cur.rowsRead += rr;
      cur.rowsWritten += rw;
      byDbMap.set(dbId, cur);
    }

    const byDatabase: AccountD1DatabaseUsage[] = [...byDbMap.entries()]
      .map(([databaseId, v]) => ({ databaseId, rowsRead: v.rowsRead, rowsWritten: v.rowsWritten }))
      .sort((a, b) => b.rowsWritten - a.rowsWritten || b.rowsRead - a.rowsRead);

    const value: AccountD1Analytics = {
      status: "ok",
      day,
      d1RowsRead: totalRead,
      d1RowsWritten: totalWritten,
      byDatabase,
      fetchedAt: new Date(nowMs).toISOString(),
      cached: false,
    };
    analyticsCache = { key: cacheKey, expiresAt: nowMs + ANALYTICS_CACHE_TTL_MS, value };
    return value;
  } catch (err) {
    return {
      status: "error",
      day,
      d1RowsRead: 0,
      d1RowsWritten: 0,
      byDatabase: [],
      fetchedAt: null,
      cached: false,
      error: String((err as Error)?.message ?? err).slice(0, 300),
    };
  }
}

export async function readLedgerDay(db: D1Like, day: string): Promise<LedgerDay> {
  const r = await db.prepare(`SELECT * FROM usage_ledger WHERE day = ?`).bind(day).all<Record<string, unknown>>();
  const row = r.results[0];
  if (!row) return emptyDay(day);
  return {
    day,
    d1RowsRead: Number(row.d1_rows_read ?? 0),
    d1RowsWritten: Number(row.d1_rows_written ?? 0),
    neonActiveMs: Number(row.neon_active_ms ?? 0),
    neonCuMs: Number(row.neon_cu_ms ?? 0),
    r2Ops: Number(row.r2_ops ?? 0),
    ingestionRuns: Number(row.ingestion_runs ?? 0),
    skippedRuns: Number(row.skipped_runs ?? 0),
  };
}

export async function readLedgerMonth(db: D1Like, month: string) {
  const r = await db
    .prepare(`SELECT COALESCE(SUM(d1_rows_read),0) AS rr, COALESCE(SUM(d1_rows_written),0) AS rw, COALESCE(SUM(neon_cu_ms),0) AS cu, COALESCE(SUM(neon_active_ms),0) AS act FROM usage_ledger WHERE day LIKE ?`)
    .bind(`${month}%`)
    .all<Record<string, unknown>>();
  const row = r.results[0] ?? {};
  return {
    d1RowsRead: Number(row.rr ?? 0),
    d1RowsWritten: Number(row.rw ?? 0),
    neonCuHours: Number(row.cu ?? 0) / 3_600_000,
    neonActiveHours: Number(row.act ?? 0) / 3_600_000,
  };
}

/**
 * Saves up the usage of requests that only read, so each one does not cost a database write of its own (PRJ-6198).
 * What an instance has not saved when it stops is lost: at most `maxReads` rows read, never rows written.
 */
export class LedgerBuffer {
  private reads = 0;
  private since: number | null = null;
  constructor(private readonly maxReads = 20_000, private readonly maxMs = 60_000) {}

  /** The usage to save now, or null to wait. */
  add(rowsRead: number, rowsWritten: number, now = Date.now()): { rowsRead: number; rowsWritten: number } | null {
    this.reads += rowsRead;
    this.since ??= now;
    if (!rowsWritten && this.reads < this.maxReads && now - this.since < this.maxMs) return null;
    const due = { rowsRead: this.reads, rowsWritten };
    this.reads = 0;
    this.since = null;
    return due;
  }
}

export async function addLedgerUsage(
  db: D1Like,
  day: string,
  delta: Partial<{ d1RowsRead: number; d1RowsWritten: number; neonActiveMs: number; neonCuMs: number; r2Ops: number; ingestionRuns: number; skippedRuns: number }>,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO usage_ledger (day, d1_rows_read, d1_rows_written, neon_active_ms, neon_cu_ms, r2_ops, ingestion_runs, skipped_runs, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(day) DO UPDATE SET
         d1_rows_read = d1_rows_read + excluded.d1_rows_read,
         d1_rows_written = d1_rows_written + excluded.d1_rows_written,
         neon_active_ms = neon_active_ms + excluded.neon_active_ms,
         neon_cu_ms = neon_cu_ms + excluded.neon_cu_ms,
         r2_ops = r2_ops + excluded.r2_ops,
         ingestion_runs = ingestion_runs + excluded.ingestion_runs,
         skipped_runs = skipped_runs + excluded.skipped_runs,
         updated_at = excluded.updated_at`,
    )
    .bind(
      day,
      Math.round(delta.d1RowsRead ?? 0),
      Math.round(delta.d1RowsWritten ?? 0),
      Math.round(delta.neonActiveMs ?? 0),
      Math.round(delta.neonCuMs ?? 0),
      Math.round(delta.r2Ops ?? 0),
      Math.round(delta.ingestionRuns ?? 0),
      Math.round(delta.skippedRuns ?? 0),
      new Date().toISOString(),
    )
    .run();
}

export async function recordAlert(db: D1Like, kind: string, detail: Record<string, unknown>): Promise<void> {
  await db.prepare(`INSERT INTO usage_alerts (ts, kind, detail) VALUES (?,?,?)`).bind(new Date().toISOString(), kind, JSON.stringify(detail).slice(0, 2000)).run();
}

/**
 * Evaluate the gate from the D1 ledger AND Cloudflare account-wide D1 analytics (never touches Neon).
 * Takes Math.max(localLedger, accountAnalytics) for D1 reads and writes, and fails closed if
 * account analytics is configured/required but unavailable.
 */
export async function evaluateGate(
  db: D1Like,
  env: Record<string, string | undefined>,
  now = new Date(),
  opts: { neonStorageBytes?: number | null; reserveWrites?: number; fetcher?: FetchLike; bypassCache?: boolean } = {},
): Promise<GateDecision> {
  const budgets = resolveBudgets(env);
  const day = now.toISOString().slice(0, 10);
  const [localDay, m, accountAnalytics] = await Promise.all([
    readLedgerDay(db, day),
    readLedgerMonth(db, day.slice(0, 7)),
    fetchAccountD1Analytics(env, day, { fetcher: opts.fetcher, bypassCache: opts.bypassCache, nowMs: now.getTime() }),
  ]);

  const effectiveDay: LedgerDay = {
    ...localDay,
    d1RowsRead: accountAnalytics.status === "ok" ? Math.max(localDay.d1RowsRead, accountAnalytics.d1RowsRead) : localDay.d1RowsRead,
    d1RowsWritten: accountAnalytics.status === "ok" ? Math.max(localDay.d1RowsWritten, accountAnalytics.d1RowsWritten) : localDay.d1RowsWritten,
  };

  const reasons: string[] = [];
  const reserve = opts.reserveWrites ?? 0;
  if (budgets.enabled) {
    if (accountAnalytics.status === "error") {
      reasons.push(`Cloudflare account D1 analytics unavailable (fail-safe): ${accountAnalytics.error ?? "unknown error"}`);
    }
    if (effectiveDay.d1RowsWritten + reserve >= budgets.d1RowsWrittenPerDay) {
      const src = accountAnalytics.status === "ok" && accountAnalytics.d1RowsWritten > localDay.d1RowsWritten ? "account-wide" : "local";
      reasons.push(`D1 rows written today (${src}) ${effectiveDay.d1RowsWritten} (+reserve ${reserve}) >= budget ${budgets.d1RowsWrittenPerDay}`);
    }
    if (effectiveDay.d1RowsRead >= budgets.d1RowsReadPerDay) {
      const src = accountAnalytics.status === "ok" && accountAnalytics.d1RowsRead > localDay.d1RowsRead ? "account-wide" : "local";
      reasons.push(`D1 rows read today (${src}) ${effectiveDay.d1RowsRead} >= budget ${budgets.d1RowsReadPerDay}`);
    }
    if (m.neonCuHours >= budgets.neonCuHoursPerMonth) reasons.push(`Neon CU-hours this month ${m.neonCuHours.toFixed(2)} >= budget ${budgets.neonCuHoursPerMonth}`);
    if (effectiveDay.r2Ops >= budgets.r2OpsPerDay) reasons.push(`R2 ops today ${effectiveDay.r2Ops} >= budget ${budgets.r2OpsPerDay}`);
    if (opts.neonStorageBytes != null && opts.neonStorageBytes / 1e9 >= budgets.neonStorageGb) reasons.push(`Neon storage ${(opts.neonStorageBytes / 1e9).toFixed(3)} GB >= budget ${budgets.neonStorageGb} GB`);
  }
  return {
    allowed: reasons.length === 0,
    reasons,
    day: effectiveDay,
    localDay,
    accountAnalytics,
    month: m,
    budgets,
    neonStorageGb: opts.neonStorageBytes != null ? opts.neonStorageBytes / 1e9 : null,
  };
}

export async function gateStatus(
  db: D1Like,
  env: Record<string, string | undefined>,
  now = new Date(),
  opts: { fetcher?: FetchLike; bypassCache?: boolean } = {},
) {
  const g = await evaluateGate(db, env, now, opts);
  const alerts = await db.prepare(`SELECT ts, kind, detail FROM usage_alerts ORDER BY id DESC LIMIT 10`).all<Record<string, unknown>>();
  const runs = await db.prepare(`SELECT * FROM usage_runs ORDER BY started_at DESC LIMIT 6`).all<Record<string, unknown>>();
  return {
    gate: g.allowed ? "open" : "blocked",
    enabled: g.budgets.enabled,
    reasons: g.reasons,
    budgets: g.budgets,
    freeLimits: FREE_LIMITS,
    today: g.day,
    todayLocal: g.localDay,
    accountAnalytics: g.accountAnalytics,
    month: { ...g.month, neonCuHours: Math.round(g.month.neonCuHours * 1000) / 1000 },
    recentRuns: runs.results,
    recentAlerts: alerts.results,
    source: g.accountAnalytics.status === "ok" ? "d1-usage-ledger+cloudflare-account-analytics" : "d1-usage-ledger",
  };
}
