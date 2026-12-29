/** Free-tier usage metering, headroom dashboard, unit costs and anomaly detection (PRJ-6103). */
export const USAGE_HEADROOM_VERSION = "usage-headroom-v1";

export interface UsagePolicy {
  workersRequestsDaily: number;
  d1RowsReadDaily: number;
  d1RowsWrittenDaily: number;
  d1StorageBytes: number;
  r2StorageBytes: number;
  queueOpsMonthly: number;
  vectorQueriesMonthly: number;
  warnRatio: number;
  criticalRatio: number;
}

export interface UsageSnapshot {
  day: string;
  generatedAt: string;
  workersRequests: number;
  d1RowsRead: number;
  d1RowsWritten: number;
  d1StorageBytes: number;
  r2StorageBytes: number;
  queueOpsMonth: number;
  vectorQueriesMonth: number;
  units: { stories: number; claims: number; handoffs: number; mcpCalls: number };
  paidSpendUsd: number;
}

function envNum(env: Record<string, string | undefined>, key: string, def: number): number {
  const n = Number(env[key]);
  return Number.isFinite(n) && n >= 0 ? n : def;
}

export function resolveUsagePolicy(env: Record<string, string | undefined> = {}): UsagePolicy {
  const warn = envNum(env, "USAGE_WARN_RATIO", 0.8);
  const crit = envNum(env, "USAGE_CRITICAL_RATIO", 0.95);
  return {
    workersRequestsDaily: envNum(env, "USAGE_WORKERS_REQUESTS_DAILY_LIMIT", 100_000),
    d1RowsReadDaily: envNum(env, "USAGE_D1_ROWS_READ_DAILY_LIMIT", 5_000_000),
    d1RowsWrittenDaily: envNum(env, "USAGE_D1_ROWS_WRITTEN_DAILY_LIMIT", 100_000),
    d1StorageBytes: envNum(env, "USAGE_D1_STORAGE_BYTES_LIMIT", 5 * 1024 ** 3),
    r2StorageBytes: envNum(env, "USAGE_R2_STORAGE_BYTES_LIMIT", 10 * 1024 ** 3),
    queueOpsMonthly: envNum(env, "USAGE_QUEUE_OPS_MONTHLY_LIMIT", 1_000_000),
    vectorQueriesMonthly: envNum(env, "USAGE_VECTOR_QUERIES_MONTHLY_LIMIT", 0),
    warnRatio: warn > 0 && warn < 1 ? warn : 0.8,
    criticalRatio: crit > 0 && crit <= 1 ? crit : 0.95,
  };
}

export interface HeadroomRow {
  service: "workers" | "d1" | "d1_storage" | "r2" | "queues" | "vectorize";
  label: string;
  metric: "requests/day" | "rows read/day" | "rows written/day" | "bytes" | "GB" | "ops/month";
  used: number;
  limit: number;
  ratio: number;
  headroom: number;
  status: "ok" | "warning" | "critical" | "unused";
  note: string;
}

export interface UsageAlert {
  code: "headroom_warning_80" | "headroom_critical_95" | "usage_anomaly";
  service: string;
  severity: "warning" | "critical";
  message: string;
  value: number;
  threshold: number;
}

export interface UsageHeadroomReport {
  version: string;
  day: string;
  generatedAt: string;
  policy: UsagePolicy;
  services: HeadroomRow[];
  alerts: UsageAlert[];
  unitCosts: { paidSpendUsd: number; costPer1kStoriesUsd: number; costPer1kClaimsUsd: number; costPer1kHandoffsUsd: number; costPer1kMcpCallsUsd: number; note: string };
  estimationNote: string;
  anomalies: { service: string; metric: string; current: number; baseline: number; ratio: number; message: string }[];
}

function statusFor(used: number, limit: number, policy: UsagePolicy): HeadroomRow["status"] {
  if (limit <= 0) return used > 0 ? "critical" : "unused";
  const ratio = used / limit;
  return ratio >= policy.criticalRatio ? "critical" : ratio >= policy.warnRatio ? "warning" : "ok";
}

/** Compare current usage against provider free-tier limits; emits 80%/95% headroom alerts and unit costs. */
export function computeUsageHeadroom(snapshot: UsageSnapshot, policy: UsagePolicy = resolveUsagePolicy(), opts: { baseline?: Partial<UsageSnapshot> } = {}): UsageHeadroomReport {
  const rowsDef: { service: HeadroomRow["service"]; label: string; metric: HeadroomRow["metric"]; used: number; limit: number; note: string }[] = [
    { service: "workers", label: "Workers requests", metric: "requests/day", used: snapshot.workersRequests, limit: policy.workersRequestsDaily, note: "Mutating API calls audited today (+ quota-counted read/agent actions); compare with Cloudflare dashboard" },
    { service: "d1", label: "D1 rows read", metric: "rows read/day", used: snapshot.d1RowsRead, limit: policy.d1RowsReadDaily, note: "Estimated reads = list queries weighted per request; verify with D1 metrics" },
    { service: "d1", label: "D1 rows written", metric: "rows written/day", used: snapshot.d1RowsWritten, limit: policy.d1RowsWrittenDaily, note: "Stories + clusters + claims + feedback + audit rows written today" },
    { service: "d1_storage", label: "D1 storage", metric: "bytes", used: snapshot.d1StorageBytes, limit: policy.d1StorageBytes, note: "Estimated JSON size of current stories/clusters/claims/feedback" },
    { service: "r2", label: "R2 storage (raw archive)", metric: "bytes", used: snapshot.r2StorageBytes, limit: policy.r2StorageBytes, note: "Stored (compressed) raw payload bytes in biaslens-raw; compare with R2 dashboard" },
    { service: "queues", label: "Queues ops", metric: "ops/month", used: snapshot.queueOpsMonth, limit: policy.queueOpsMonthly, note: "v1 cron-direct ingestion does not use external queues" },
    { service: "vectorize", label: "Vectorize queries", metric: "ops/month", used: snapshot.vectorQueriesMonth, limit: policy.vectorQueriesMonthly, note: "No vectors in v1 (ADR 0004/deferred); must remain 0/unused" },
  ];
  const services: HeadroomRow[] = rowsDef.map((r) => {
    const status = statusFor(r.used, r.limit, policy);
    const ratio = r.limit > 0 ? Math.round((r.used / r.limit) * 10000) / 10000 : r.used > 0 ? 999 : 0;
    return {
      service: r.service,
      label: r.label,
      metric: r.metric,
      used: r.used,
      limit: r.limit,
      ratio,
      headroom: Math.max(0, r.limit - r.used),
      status,
      note: r.note,
    };
  });
  const alerts: UsageAlert[] = [];
  for (const s of services) {
    if (s.limit <= 0 && s.used <= 0) continue;
    if (s.status === "critical") {
      alerts.push({ code: "headroom_critical_95", service: `${s.service}:${s.metric}`, severity: "critical", message: `${s.label} at ${s.limit > 0 ? Math.round(s.ratio * 100) : 100}% of free-tier limit (${s.used}/${s.limit}); disable ingestion/writes or present cost options before upgrading`, value: s.used, threshold: s.limit });
    } else if (s.status === "warning") {
      alerts.push({ code: "headroom_warning_80", service: `${s.service}:${s.metric}`, severity: "warning", message: `${s.label} at ${Math.round(s.ratio * 100)}% of free-tier limit (${s.used}/${s.limit}); investigate and prepare degradation`, value: s.used, threshold: s.limit });
    }
  }
  const anomalies = detectUsageAnomalies(snapshot, opts.baseline);
  for (const a of anomalies) alerts.push({ code: "usage_anomaly", service: a.service, severity: "warning", message: a.message, value: a.current, threshold: a.baseline * 2 });
  const per1k = (n: number) => (n > 0 ? Math.round(((snapshot.paidSpendUsd ?? 0) / n) * 1000 * 1_000_000) / 1_000_000 : 0);
  return {
    version: USAGE_HEADROOM_VERSION,
    day: snapshot.day,
    generatedAt: snapshot.generatedAt,
    policy,
    services,
    alerts,
    unitCosts: {
      paidSpendUsd: snapshot.paidSpendUsd ?? 0,
      costPer1kStoriesUsd: per1k(snapshot.units.stories),
      costPer1kClaimsUsd: per1k(snapshot.units.claims),
      costPer1kHandoffsUsd: per1k(snapshot.units.handoffs),
      costPer1kMcpCallsUsd: per1k(snapshot.units.mcpCalls),
      note: "v1 policy is $0 paid spend; unit costs are shown for transparency and future paid-provider estimates.",
    },
    estimationNote: "Dashboard values are computed from local D1/R2 metadata and audit counters. Compare with the Cloudflare dashboard before relying on absolute usage; tolerance expectation is qualitative until provider usage export is enabled.",
    anomalies,
  };
}

/** Anomaly detection: flag metrics that more than doubled vs baseline (and increased by a meaningful absolute amount). */
export function detectUsageAnomalies(current: Partial<UsageSnapshot>, baseline: Partial<UsageSnapshot> | undefined, opts: { multiplier?: number } = {}): UsageHeadroomReport["anomalies"] {
  if (!baseline) return [];
  const mult = opts.multiplier && opts.multiplier > 1 ? opts.multiplier : 2;
  const metrics: { key: keyof UsageSnapshot; minDelta: number }[] = [
    { key: "workersRequests", minDelta: 100 },
    { key: "d1RowsRead", minDelta: 500 },
    { key: "d1RowsWritten", minDelta: 50 },
    { key: "d1StorageBytes", minDelta: 1_000_000 },
    { key: "r2StorageBytes", minDelta: 1_000_000 },
    { key: "queueOpsMonth", minDelta: 100 },
    { key: "vectorQueriesMonth", minDelta: 1 },
  ];
  const out: UsageHeadroomReport["anomalies"] = [];
  for (const m of metrics) {
    const cur = Number(current[m.key] ?? 0);
    const base = Number(baseline[m.key] ?? 0);
    if (base <= 0) {
      if (cur > m.minDelta * 2) out.push({ service: String(m.key), metric: String(m.key), current: cur, baseline: 0, ratio: 999, message: `${String(m.key)} jumped from 0 to ${cur} (above anomaly floor ${m.minDelta * 2})` });
      continue;
    }
    if (cur > base * mult && cur - base >= m.minDelta) {
      out.push({ service: String(m.key), metric: String(m.key), current: cur, baseline: base, ratio: Math.round((cur / base) * 100) / 100, message: `${String(m.key)} grew ${Math.round((cur / base) * 100) / 100}x vs baseline (${base} → ${cur}); investigate runaway job or traffic spike` });
    }
  }
  return out;
}
