/** Per-source/API cost tracking and free-tier budget alerts (PRJ-5610). */
import type { SourceRegistry } from "./schemas";

export const SOURCE_COST_VERSION = "source-cost-v1";
export const SOURCE_COST_WARN_RATIO = 0.8;
export const SOURCE_COST_CRITICAL_RATIO = 0.95;

export interface SourceApiCostPolicy {
  api: string;
  kind: string;
  freeTier: boolean;
  monthlyQuotaCalls: number | null;
  estimatedCallsPerFetch: number;
  costPer1kCallsUsd: number;
  paidSpendAllowed: false;
  notes: string;
}

/** Free-tier API policies ($0 budget; env overrides can lower daily/monthly caps). */
export const SOURCE_API_COST_POLICIES: Record<string, SourceApiCostPolicy> = {
  guardian: { api: "guardian-content-api", kind: "guardian", freeTier: true, monthlyQuotaCalls: 150_000, estimatedCallsPerFetch: 1, costPer1kCallsUsd: 0, paidSpendAllowed: false, notes: "Guardian Open Platform free non-commercial tier; no paid upgrade without approval." },
  gdelt: { api: "gdelt-doc-2", kind: "gdelt", freeTier: true, monthlyQuotaCalls: 75_000, estimatedCallsPerFetch: 1, costPer1kCallsUsd: 0, paidSpendAllowed: false, notes: "GDELT DOC 2.0 free API; fair-use throttling." },
  rss: { api: "public-rss", kind: "rss", freeTier: true, monthlyQuotaCalls: null, estimatedCallsPerFetch: 1, costPer1kCallsUsd: 0, paidSpendAllowed: false, notes: "Public publisher feeds; no API fee, respect robots/ToS/cadence." },
  atom: { api: "public-atom", kind: "atom", freeTier: true, monthlyQuotaCalls: null, estimatedCallsPerFetch: 1, costPer1kCallsUsd: 0, paidSpendAllowed: false, notes: "Public publisher feeds; no API fee." },
  json: { api: "public-jsonfeed", kind: "json", freeTier: true, monthlyQuotaCalls: null, estimatedCallsPerFetch: 1, costPer1kCallsUsd: 0, paidSpendAllowed: false, notes: "Public JSON Feed; no API fee." },
  sitemap: { api: "public-sitemap", kind: "sitemap", freeTier: true, monthlyQuotaCalls: null, estimatedCallsPerFetch: 1, costPer1kCallsUsd: 0, paidSpendAllowed: false, notes: "Public news sitemap; no API fee." },
};

export interface SourceApiCostRow {
  sourceId: string;
  api: string;
  feeds: number;
  enabledFeeds: number;
  licenceStatuses: string[];
  estimatedCallsThisMonth: number;
  monthlyQuotaCalls: number | null;
  quotaRatio: number | null;
  projectedMonthlyCostUsd: number;
  freeTier: boolean;
  paidSpendAllowed: false;
  status: "ok" | "warning" | "critical" | "unlimited_free";
}

export interface SourceApiCostAlert {
  code: "budget_warning_80" | "budget_critical_95" | "paid_spend_blocked";
  severity: "warning" | "critical";
  sourceId: string;
  api: string;
  ratio?: number | null;
  message: string;
  action: string;
}

export interface SourceApiCostReport {
  version: string;
  generatedAt: string;
  policy: { paidSpendAllowed: false; warnRatio: number; criticalRatio: number; budgetUsd: 0 };
  daysElapsedInMonth: number;
  rows: SourceApiCostRow[];
  alerts: SourceApiCostAlert[];
  summary: { sources: number; apis: number; estimatedCallsThisMonth: number; projectedMonthlyCostUsd: number; warnings: number; criticals: number; paidSpendAllowed: false };
  note: string;
}

/** Evaluate per-source/API monthly call budgets and $0 cost guardrails; deterministic and configurable. */
export function evaluateSourceApiCosts(input: {
  registry: SourceRegistry;
  now?: Date;
  /** Override observed/estimated monthly calls per sourceId (otherwise estimated from enabled feed cadence). */
  callsBySource?: Record<string, number>;
  env?: Record<string, string | undefined>;
}): SourceApiCostReport {
  const now = input.now ?? new Date();
  const env = input.env ?? {};
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const daysElapsed = Math.max(1, now.getUTCDate());
  const bySource = new Map<string, { feeds: number; enabled: number; kinds: Set<string>; licences: Set<string>; estimatedCalls: number }>();
  for (const f of input.registry.feeds) {
    const cur = bySource.get(f.sourceId) ?? { feeds: 0, enabled: 0, kinds: new Set<string>(), licences: new Set<string>(), estimatedCalls: 0 };
    cur.feeds++;
    if (f.enabled) {
      cur.enabled++;
      const fetchesPerDay = Math.max(1, Math.ceil(1440 / Math.max(1, f.cadenceMinutes)));
      cur.estimatedCalls += fetchesPerDay * daysElapsed;
    }
    cur.kinds.add(f.kind);
    cur.licences.add(f.licenceStatus);
    bySource.set(f.sourceId, cur);
  }
  const rows: SourceApiCostRow[] = [];
  for (const [sourceId, info] of [...bySource.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const kind = [...info.kinds].sort()[0] ?? "rss";
    const policy = SOURCE_API_COST_POLICIES[kind] ?? SOURCE_API_COST_POLICIES.rss;
    const override = env[`SOURCE_MONTHLY_QUOTA_${policy.api.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`];
    const overrideQuota = override && Number.isFinite(Number(override)) && Number(override) > 0 ? Number(override) : null;
    const quota = overrideQuota ?? policy.monthlyQuotaCalls;
    const calls = input.callsBySource?.[sourceId] !== undefined && Number.isFinite(input.callsBySource[sourceId]) ? Math.max(0, Math.floor(input.callsBySource[sourceId])) : info.estimatedCalls;
    const ratio = quota ? Math.round((calls / quota) * 1000) / 1000 : null;
    const status: SourceApiCostRow["status"] = quota === null ? "unlimited_free" : ratio! >= SOURCE_COST_CRITICAL_RATIO ? "critical" : ratio! >= SOURCE_COST_WARN_RATIO ? "warning" : "ok";
    rows.push({
      sourceId,
      api: policy.api,
      feeds: info.feeds,
      enabledFeeds: info.enabled,
      licenceStatuses: [...info.licences].sort(),
      estimatedCallsThisMonth: calls,
      monthlyQuotaCalls: quota,
      quotaRatio: ratio,
      projectedMonthlyCostUsd: Math.round(((calls / 1000) * policy.costPer1kCallsUsd) * 100) / 100,
      freeTier: policy.freeTier,
      paidSpendAllowed: false,
      status,
    });
  }
  const alerts: SourceApiCostAlert[] = [];
  for (const row of rows) {
    if (row.status === "warning") alerts.push({ code: "budget_warning_80", severity: "warning", sourceId: row.sourceId, api: row.api, ratio: row.quotaRatio, message: `${row.api} usage ${(row.quotaRatio! * 100).toFixed(0)}% of free monthly quota (${row.estimatedCallsThisMonth}/${row.monthlyQuotaCalls}).`, action: "Reduce polling cadence or pause non-essential feeds; do not upgrade to paid plan without Humza approval." });
    if (row.status === "critical") alerts.push({ code: "budget_critical_95", severity: "critical", sourceId: row.sourceId, api: row.api, ratio: row.quotaRatio, message: `${row.api} usage ${(row.quotaRatio! * 100).toFixed(0)}% of free monthly quota (${row.estimatedCallsThisMonth}/${row.monthlyQuotaCalls}).`, action: "Pause feed/source until quota resets; paid spend is blocked and requires explicit approval." });
  }
  return {
    version: SOURCE_COST_VERSION,
    generatedAt: now.toISOString(),
    policy: { paidSpendAllowed: false, warnRatio: SOURCE_COST_WARN_RATIO, criticalRatio: SOURCE_COST_CRITICAL_RATIO, budgetUsd: 0 },
    daysElapsedInMonth: daysElapsed,
    rows,
    alerts,
    summary: {
      sources: rows.length,
      apis: new Set(rows.map((r) => r.api)).size,
      estimatedCallsThisMonth: rows.reduce((s, r) => s + r.estimatedCallsThisMonth, 0),
      projectedMonthlyCostUsd: rows.reduce((s, r) => s + r.projectedMonthlyCostUsd, 0),
      warnings: alerts.filter((a) => a.code === "budget_warning_80").length,
      criticals: alerts.filter((a) => a.code === "budget_critical_95").length,
      paidSpendAllowed: false,
    },
    note: "All enabled v1 APIs are free tier ($0 budget). Calls are estimated from enabled feed cadence unless overridden; provider dashboards remain the source of truth. Any paid upgrade requires explicit Humza approval.",
  };
}
export const SOURCE_COST_DOC = "docs/ops/SOURCE_API_COST_TRACKING.md";
export const SOURCE_COST_REPORT_PATH = "docs/ops/SOURCE_API_COST_REPORT.md";
