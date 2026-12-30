/** Operational alerts for freshness/feed outage, ranking latency and moderation SLA (PRJ-6212). */
export const OBSERVABILITY_ALERTS_VERSION = "observability-alerts-v1";
export const DEFAULT_ONCALL_ALERT_MINUTES = 10;
/** Same limit as FRESHNESS_STALE_MINUTES: updates are up to 10 hours apart. */
export const DEFAULT_STALE_FEED_MINUTES = 780;
export const DEFAULT_RANKING_P95_WARN_MS = 500;

export interface AlertPolicy {
  version: string;
  onCallMinutes: number;
  staleFeedMinutes: number;
  rankingP95WarnMs: number;
  target: "on_call";
  staleBannerMinutes: number;
}

export function resolveAlertPolicy(env: Record<string, string | undefined> = {}): AlertPolicy {
  const mins = Number(env.ONCALL_ALERT_MINUTES ?? "");
  const stale = Number(env.ALERT_STALE_FEED_MINUTES ?? "");
  const p95 = Number(env.ALERT_RANKING_P95_MS ?? "");
  return {
    version: OBSERVABILITY_ALERTS_VERSION,
    onCallMinutes: Number.isFinite(mins) && mins >= 1 && mins <= 60 ? Math.floor(mins) : DEFAULT_ONCALL_ALERT_MINUTES,
    staleFeedMinutes: Number.isFinite(stale) && stale >= 1 ? Math.floor(stale) : DEFAULT_STALE_FEED_MINUTES,
    rankingP95WarnMs: Number.isFinite(p95) && p95 >= 50 ? Math.floor(p95) : DEFAULT_RANKING_P95_WARN_MS,
    target: "on_call",
    staleBannerMinutes: 30,
  };
}

export interface FeedHealthAlertInput {
  feedId: string;
  sourceId?: string;
  status: "ok" | "pending" | "degraded" | "down" | "stale" | "disabled" | "auto_disabled" | "licence_expired";
  lastSuccessAt?: string | null;
  consecutiveFailures?: number;
}

export interface OperationalAlert {
  id: string;
  type: "feed_outage" | "freshness_stale" | "ranking_latency" | "moderation_overdue";
  severity: "warning" | "critical";
  title: string;
  message: string;
  sourceIds: string[];
  createdAt: string;
  notifyBy: string;
  target: "on_call";
  notifyMinutes: number;
  staleBanner: boolean;
  dedupeKey: string;
}

export interface OperationalAlertsResult {
  version: string;
  generatedAt: string;
  policy: AlertPolicy;
  alerts: OperationalAlert[];
  summary: { total: number; critical: number; warning: number; staleBannerActive: boolean; onCallNotifyBy: string };
  delivery: { target: "on_call"; withinMinutes: number; channels: string[]; note: string };
}

/**
 * Evaluate operational alert rules. Simulated feed outage: stale/down/auto_disabled feeds raise critical
 * feed_outage alerts with notifyBy <= now + ONCALL_ALERT_MINUTES and staleBanner enabled.
 */
export function evaluateOperationalAlerts(
  input: {
    now?: Date;
    feeds?: FeedHealthAlertInput[];
    rankingP95Ms?: number;
    moderationOverdueCount?: number;
  },
  env: Record<string, string | undefined> = {},
): OperationalAlertsResult {
  const policy = resolveAlertPolicy(env);
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const notifyBy = new Date(nowMs + policy.onCallMinutes * 60_000).toISOString();
  const alerts: OperationalAlert[] = [];
  let staleBanner = false;
  const pushes = (a: Omit<OperationalAlert, "id" | "createdAt" | "notifyBy" | "target" | "notifyMinutes">) => {
    if (a.staleBanner) staleBanner = true;
    alerts.push({
      ...a,
      id: `alert_${a.dedupeKey.replace(/[^a-z0-9]+/gi, "_").slice(0, 80)}_${nowMs.toString(36)}`,
      createdAt: now.toISOString(),
      notifyBy,
      target: policy.target,
      notifyMinutes: policy.onCallMinutes,
    });
  };
  for (const f of input.feeds ?? []) {
    const lastMs = f.lastSuccessAt ? Date.parse(f.lastSuccessAt) : NaN;
    const staleMinutes = Number.isFinite(lastMs) ? Math.round((nowMs - lastMs) / 60_000) : null;
    const outage = f.status === "down" || f.status === "auto_disabled" || f.status === "licence_expired";
    const stale = f.status === "stale" || (staleMinutes !== null && staleMinutes >= policy.staleFeedMinutes);
    if (outage) {
      pushes({
        type: "feed_outage",
        severity: "critical",
        title: `Feed outage: ${f.feedId}`,
        message: `Feed ${f.feedId} is ${f.status}${f.consecutiveFailures ? ` after ${f.consecutiveFailures} failures` : ""}; serving cached/stale content and paging on-call within ${policy.onCallMinutes} min.`,
        sourceIds: f.sourceId ? [f.sourceId] : [],
        staleBanner: true,
        dedupeKey: `feed_outage:${f.feedId}`,
      });
    } else if (stale) {
      pushes({
        type: "freshness_stale",
        severity: "warning",
        title: `Stale feed: ${f.feedId}`,
        message: `Feed ${f.feedId} has not succeeded for ${staleMinutes ?? "unknown"} minutes (threshold ${policy.staleFeedMinutes}m); stale banner shown while cached headlines serve.`,
        sourceIds: f.sourceId ? [f.sourceId] : [],
        staleBanner: true,
        dedupeKey: `freshness_stale:${f.feedId}`,
      });
    }
  }
  if (typeof input.rankingP95Ms === "number" && input.rankingP95Ms > policy.rankingP95WarnMs) {
    pushes({
      type: "ranking_latency",
      severity: input.rankingP95Ms > policy.rankingP95WarnMs * 2 ? "critical" : "warning",
      title: "Ranking latency above threshold",
      message: `Ranking p95 ${Math.round(input.rankingP95Ms)}ms exceeds ${policy.rankingP95WarnMs}ms; degraded mode and reduced feed limits apply.`,
      sourceIds: [],
      staleBanner: false,
      dedupeKey: "ranking_latency:p95",
    });
  }
  if ((input.moderationOverdueCount ?? 0) > 0) {
    pushes({
      type: "moderation_overdue",
      severity: "warning",
      title: "Moderation queue SLA breached",
      message: `${input.moderationOverdueCount} moderation item(s) are overdue for human review; escalate to on-call/legal if high-risk.`,
      sourceIds: [],
      staleBanner: false,
      dedupeKey: "moderation_overdue:queue",
    });
  }
  return {
    version: OBSERVABILITY_ALERTS_VERSION,
    generatedAt: now.toISOString(),
    policy,
    alerts,
    summary: {
      total: alerts.length,
      critical: alerts.filter((a) => a.severity === "critical").length,
      warning: alerts.filter((a) => a.severity === "warning").length,
      staleBannerActive: staleBanner,
      onCallNotifyBy: notifyBy,
    },
    delivery: {
      target: "on_call",
      withinMinutes: policy.onCallMinutes,
      channels: ["on_call_contact", "webhook_subscription", "status_banner"],
      note: `On-call alert must be acknowledged/received within ${policy.onCallMinutes} minutes; feed outage/stale alerts surface the stale-data banner.`,
    },
  };
}
