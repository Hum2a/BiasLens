/**
 * Hard free-tier gate.
 *
 * Keeps a D1 usage ledger (usage_ledger per UTC day, usage_runs per ingestion run, usage_alerts) built from the
 * actual D1 `meta.rows_read` / `meta.rows_written` counters, plus Neon active time and R2 operations.
 * Before each ingestion run, and before public/admin/MCP writes, the day's and month's usage is compared with
 * budgets set well under the free limits. Over budget => ingestion is skipped / writes are refused, and an alert is recorded.
 *
 * Budgets (env vars, safe defaults):
 *   BUDGET_D1_ROWS_WRITTEN_PER_DAY   default 50000    (D1 free: 100,000 rows written/day)
 *   BUDGET_D1_ROWS_READ_PER_DAY      default 2500000  (D1 free: 5,000,000 rows read/day)
 *   BUDGET_D1_ROWS_WRITTEN_PER_RUN   default 15000    (cap on rows written by one ingestion run)
 *   BUDGET_NEON_CU_HOURS_PER_MONTH   default 60       (Neon Free: 100 CU-hours/month)
 *   BUDGET_NEON_STORAGE_GB           default 0.4      (Neon Free: 0.5 GB)
 *   BUDGET_R2_OPS_PER_DAY            default 5000
 *   FREE_TIER_GATE_ENABLED           default true ("false" disables the gate; not recommended)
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
      // Statements created through the wrapped prepare() are wrappers; unwrap not possible, so run individually
      // through the original batch when the originals are known. Fall back to per-statement run.
      const originals = statements.map((s) => (s as unknown as { __orig?: D1Stmt }).__orig ?? s);
      const res = (await db.batch!(originals)) as unknown[];
      for (const r of res ?? []) add(r);
      return res;
    };
  }
  // tag wrappers with original statement so batch() can pass originals
  const origPrepare = wrappedDb.prepare;
  wrappedDb.prepare = (sql: string) => {
    const orig = db.prepare(sql);
    const build = (o: D1Stmt): D1Stmt => {
      const w = wrapStmt(o) as D1Stmt & { __orig?: D1Stmt };
      w.__orig = o;
      const bound = w.bind;
      w.bind = (...values: unknown[]) => build(o.bind(...values));
      void bound;
      return w;
    };
    return build(orig);
  };
  void origPrepare;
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

export interface GateDecision {
  allowed: boolean;
  reasons: string[];
  day: LedgerDay;
  month: { d1RowsRead: number; d1RowsWritten: number; neonCuHours: number; neonActiveHours: number };
  budgets: UsageBudgets;
  neonStorageGb: number | null;
}

const emptyDay = (day: string): LedgerDay => ({ day, d1RowsRead: 0, d1RowsWritten: 0, neonActiveMs: 0, neonCuMs: 0, r2Ops: 0, ingestionRuns: 0, skippedRuns: 0 });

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

/** Evaluate the gate from the D1 ledger only (never touches Neon). */
export async function evaluateGate(db: D1Like, env: Record<string, string | undefined>, now = new Date(), opts: { neonStorageBytes?: number | null; reserveWrites?: number } = {}): Promise<GateDecision> {
  const budgets = resolveBudgets(env);
  const day = now.toISOString().slice(0, 10);
  const [d, m] = await Promise.all([readLedgerDay(db, day), readLedgerMonth(db, day.slice(0, 7))]);
  const reasons: string[] = [];
  const reserve = opts.reserveWrites ?? 0;
  if (budgets.enabled) {
    if (d.d1RowsWritten + reserve >= budgets.d1RowsWrittenPerDay) reasons.push(`D1 rows written today ${d.d1RowsWritten} (+reserve ${reserve}) >= budget ${budgets.d1RowsWrittenPerDay}`);
    if (d.d1RowsRead >= budgets.d1RowsReadPerDay) reasons.push(`D1 rows read today ${d.d1RowsRead} >= budget ${budgets.d1RowsReadPerDay}`);
    if (m.neonCuHours >= budgets.neonCuHoursPerMonth) reasons.push(`Neon CU-hours this month ${m.neonCuHours.toFixed(2)} >= budget ${budgets.neonCuHoursPerMonth}`);
    if (d.r2Ops >= budgets.r2OpsPerDay) reasons.push(`R2 ops today ${d.r2Ops} >= budget ${budgets.r2OpsPerDay}`);
    if (opts.neonStorageBytes != null && opts.neonStorageBytes / 1e9 >= budgets.neonStorageGb) reasons.push(`Neon storage ${(opts.neonStorageBytes / 1e9).toFixed(3)} GB >= budget ${budgets.neonStorageGb} GB`);
  }
  return { allowed: reasons.length === 0, reasons, day: d, month: m, budgets, neonStorageGb: opts.neonStorageBytes != null ? opts.neonStorageBytes / 1e9 : null };
}

export async function gateStatus(db: D1Like, env: Record<string, string | undefined>, now = new Date()) {
  const g = await evaluateGate(db, env, now);
  const alerts = await db.prepare(`SELECT ts, kind, detail FROM usage_alerts ORDER BY id DESC LIMIT 10`).all<Record<string, unknown>>();
  const runs = await db.prepare(`SELECT * FROM usage_runs ORDER BY started_at DESC LIMIT 6`).all<Record<string, unknown>>();
  return {
    gate: g.allowed ? "open" : "blocked",
    enabled: g.budgets.enabled,
    reasons: g.reasons,
    budgets: g.budgets,
    freeLimits: FREE_LIMITS,
    today: g.day,
    month: { ...g.month, neonCuHours: Math.round(g.month.neonCuHours * 1000) / 1000 },
    recentRuns: runs.results,
    recentAlerts: alerts.results,
    source: "d1-usage-ledger",
  };
}
