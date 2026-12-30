/** Graceful degradation / overload and stale-data banner policy (PRJ-6153). */
export const DEGRADATION_VERSION = "degradation-v2";

export interface DegradationPolicy {
  p95WarnMs: number;
  p95CriticalMs: number;
  queueWarn: number;
  queueCritical: number;
  staleWarnMinutes: number;
  staleCriticalMinutes: number;
  errorWarnRate: number;
  errorCriticalRate: number;
}

export interface OverloadSignals {
  p95RankingMs: number;
  queueDepth: number;
  staleMinutes: number;
  errorRate: number;
  loadMultiplier?: number;
}

export interface DegradationBanner {
  type: "stale_data" | "overload";
  severity: "warning" | "critical";
  message: string;
}

export interface DegradationDecision {
  version: string;
  mode: "normal" | "degraded" | "overload";
  banners: DegradationBanner[];
  actions: { feedLimit: number; disableNonEssential: boolean; preferCachedFeed: boolean; shedLoad: boolean };
  reasons: string[];
  policy: DegradationPolicy;
}

function envNum(env: Record<string, string | undefined>, key: string, def: number): number {
  const n = Number(env[key]);
  return Number.isFinite(n) && n > 0 ? n : def;
}

export function resolveDegradationPolicy(env: Record<string, string | undefined> = {}): DegradationPolicy {
  // Updates run a few times a day, so "old" is the limit the health check uses, not a fixed half hour.
  const stale = envNum(env, "FRESHNESS_STALE_MINUTES", 30);
  return {
    p95WarnMs: envNum(env, "DEGRADE_P95_WARN_MS", 500),
    p95CriticalMs: envNum(env, "DEGRADE_P95_CRITICAL_MS", 900),
    queueWarn: envNum(env, "DEGRADE_QUEUE_WARN", 100),
    queueCritical: envNum(env, "DEGRADE_QUEUE_CRITICAL", 250),
    staleWarnMinutes: envNum(env, "DEGRADE_STALE_WARN_MINUTES", stale),
    staleCriticalMinutes: envNum(env, "DEGRADE_STALE_CRITICAL_MINUTES", stale * 2),
    errorWarnRate: envNum(env, "DEGRADE_ERROR_WARN_RATE", 0.02),
    errorCriticalRate: envNum(env, "DEGRADE_ERROR_CRITICAL_RATE", 0.05),
  };
}

/** Evaluate overload signals into a mode, user-facing banners and graceful-degradation actions. */
export function assessDegradation(signals: OverloadSignals, policy: DegradationPolicy = resolveDegradationPolicy()): DegradationDecision {
  const reasons: string[] = [];
  let degraded = false;
  let overload = false;
  if (signals.p95RankingMs > policy.p95CriticalMs) {
    overload = true;
    reasons.push(`p95 ranking latency ${Math.round(signals.p95RankingMs)}ms > critical ${policy.p95CriticalMs}ms`);
  } else if (signals.p95RankingMs > policy.p95WarnMs) {
    degraded = true;
    reasons.push(`p95 ranking latency ${Math.round(signals.p95RankingMs)}ms > warn ${policy.p95WarnMs}ms`);
  }
  if (signals.queueDepth > policy.queueCritical) {
    overload = true;
    reasons.push(`queue depth ${signals.queueDepth} > critical ${policy.queueCritical}`);
  } else if (signals.queueDepth > policy.queueWarn) {
    degraded = true;
    reasons.push(`queue depth ${signals.queueDepth} > warn ${policy.queueWarn}`);
  }
  if (signals.staleMinutes > policy.staleCriticalMinutes) {
    reasons.push(`data stale for ${signals.staleMinutes} minutes > critical ${policy.staleCriticalMinutes}`);
  } else if (signals.staleMinutes > policy.staleWarnMinutes) {
    reasons.push(`data stale for ${signals.staleMinutes} minutes > warn ${policy.staleWarnMinutes}`);
  }
  if (signals.errorRate > policy.errorCriticalRate) {
    overload = true;
    reasons.push(`error rate ${(signals.errorRate * 100).toFixed(1)}% > critical ${(policy.errorCriticalRate * 100).toFixed(1)}%`);
  } else if (signals.errorRate > policy.errorWarnRate) {
    degraded = true;
    reasons.push(`error rate ${(signals.errorRate * 100).toFixed(1)}% > warn ${(policy.errorWarnRate * 100).toFixed(1)}%`);
  }
  // Old data is not high demand: it gets its own notice and sheds no load.
  const stale = signals.staleMinutes > policy.staleWarnMinutes;
  const mode: DegradationDecision["mode"] = overload ? "overload" : degraded || stale ? "degraded" : "normal";
  const banners: DegradationBanner[] = [];
  if (stale) {
    banners.push({
      type: "stale_data",
      severity: signals.staleMinutes > policy.staleCriticalMinutes ? "critical" : "warning",
      message: `These headlines were last updated ${signals.staleMinutes < 120 ? `${Math.round(signals.staleMinutes)} minutes` : `${Math.round(signals.staleMinutes / 60)} hours`} ago. Newer ones will appear after the next update.`,
    });
  }
  if (overload || degraded) {
    banners.push({
      type: "overload",
      severity: overload ? "critical" : "warning",
      message: overload
        ? "High demand: BiasLens is temporarily serving a smaller, cached feed to keep headlines available. Some features may be limited."
        : "High demand: BiasLens is serving a reduced feed and refreshing caches; headline freshness may be briefly delayed.",
    });
  }
  return {
    version: DEGRADATION_VERSION,
    mode,
    banners,
    actions: {
      feedLimit: overload ? 20 : degraded ? 40 : 60,
      disableNonEssential: overload,
      preferCachedFeed: overload || degraded,
      shedLoad: overload,
    },
    reasons,
    policy,
  };
}
