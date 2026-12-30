/**
 * Scheduled weekly agent digest runner (PRJ-5905).
 * Builds the digest from real claim/feedback/store data and delivers it through the existing digest/webhook channel.
 */
import { SOURCE_REGISTRY_SEED, type SourceRegistry, buildWeeklyAgentDigest, mondayUtc, type WeeklyAgentDigest } from "@biaslens/shared";
import type { Store } from "./store";
import { WebhookService, type FetchLike, type HostResolver } from "./webhooks";

export interface RunWeeklyDigestOptions {
  store: Store;
  registry?: SourceRegistry;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  /** Skip the Monday-only schedule guard and send now (also used by admin endpoints/tests). */
  force?: boolean;
  /** Explicit Monday-based week start (YYYY-MM-DD or ISO); defaults to previous week for scheduled runs. */
  weekStart?: string | null;
  fetchImpl?: FetchLike;
  resolveHost?: HostResolver;
}

export interface RunWeeklyDigestResult {
  skipped: boolean;
  reason?: "not_monday" | "already_sent";
  digest: WeeklyAgentDigest;
  deliveries: number;
  eventIds: string[];
}

export async function runWeeklyDigest(opts: RunWeeklyDigestOptions): Promise<RunWeeklyDigestResult> {
  const now = (opts.now ?? (() => new Date()))();
  const env = opts.env ?? {};
  const currentMonday = mondayUtc(now);
  const isMonday = now.getUTCDay() === 1;
  const force = Boolean(opts.force);
  const weekStartDate = opts.weekStart
    ? mondayUtc(new Date(opts.weekStart))
    : new Date(currentMonday.getTime() - 7 * 86_400_000);
  const [claims, feedback] = await Promise.all([opts.store.listAllClaims(), opts.store.listFeedback()]);
  const stories = await opts.store.listStories({ ids: feedback.map((f) => f.storyId) });
  const digest = buildWeeklyAgentDigest({
    claims,
    feedback,
    stories: stories.map((s) => ({ id: s.id, clusterId: s.clusterId ?? null, title: s.title })),
    now,
    weekStart: weekStartDate,
  });
  if (!force && !opts.weekStart && !isMonday && env.WEEKLY_DIGEST_RUN_ANY_DAY !== "1") {
    return { skipped: true, reason: "not_monday", digest, deliveries: 0, eventIds: [] };
  }
  const markerKey = `digest_weekly:${digest.weekStart}`;
  if (!force) {
    const existing = await opts.store.getIdempotency(markerKey);
    if (existing) return { skipped: true, reason: "already_sent", digest, deliveries: 0, eventIds: [] };
  }
  const webhooks = new WebhookService({
    store: opts.store,
    registry: opts.registry ?? SOURCE_REGISTRY_SEED,
    env,
    now: () => now,
    fetchImpl: opts.fetchImpl,
    resolveHost: opts.resolveHost,
  });
  const delivered = await webhooks.emitWeeklyDigest(digest);
  await opts.store.setIdempotency({
    key: markerKey,
    scope: "digest_weekly",
    requestHash: digest.weekStart,
    responseStatus: 200,
    responseBody: { weekStart: digest.weekStart, summary: digest.summary, eventIds: delivered.eventIds },
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 8 * 86_400_000).toISOString(),
  });
  await opts.store.addAuditEvent({
    ts: now.toISOString(),
    actor: "system",
    actorProfile: null,
    action: "digest.weekly_sent",
    targetType: "digest",
    targetId: digest.weekStart,
    meta: { weekStart: digest.weekStart, empty: digest.empty, deliveries: delivered.deliveries.length, eventIds: delivered.eventIds, scheduled: true },
  });
  return { skipped: false, digest, deliveries: delivered.deliveries.length, eventIds: delivered.eventIds };
}
