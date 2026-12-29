import type { Feed } from "@biaslens/shared";
import type { FeedSyncState } from "./scheduler";

export const ADAPTIVE_CADENCE_VERSION = "adaptive-cadence-v1";

export interface AdaptiveCadencePolicy {
  version: string;
  minMinutes: number;
  maxMinutes: number;
  /** At or above this estimated item velocity, poll faster (factor). */
  highItemsPerHour: number;
  /** At or below this estimated item velocity, poll slower (factor). */
  lowItemsPerHour: number;
  fastFactor: number;
  slowFactor: number;
  idleFactor: number;
}

export const DEFAULT_ADAPTIVE_CADENCE_POLICY: AdaptiveCadencePolicy = {
  version: ADAPTIVE_CADENCE_VERSION,
  minMinutes: 5,
  maxMinutes: 240,
  highItemsPerHour: 60,
  lowItemsPerHour: 6,
  fastFactor: 0.5,
  slowFactor: 2,
  idleFactor: 2,
};

export type CadenceBand = "high" | "normal" | "low" | "idle" | "unknown";

export interface AdaptiveCadenceDecision {
  version: string;
  baseCadenceMinutes: number;
  effectiveCadenceMinutes: number;
  itemsPerHour: number | null;
  band: CadenceBand;
  factor: number;
  reason: string;
  policy: AdaptiveCadencePolicy;
}

function numberEnv(env: Record<string, string | undefined> | undefined, key: string, fallback: number, min: number, max: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

/** Resolve adaptive-cadence policy with bounded env overrides (all optional). */
export function resolveAdaptiveCadencePolicy(env: Record<string, string | undefined> = {}): AdaptiveCadencePolicy {
  const minMinutes = numberEnv(env, "FEED_ADAPTIVE_MIN_MINUTES", DEFAULT_ADAPTIVE_CADENCE_POLICY.minMinutes, 1, 60);
  const maxMinutes = Math.max(minMinutes, numberEnv(env, "FEED_ADAPTIVE_MAX_MINUTES", DEFAULT_ADAPTIVE_CADENCE_POLICY.maxMinutes, 1, 1440));
  const highItemsPerHour = numberEnv(env, "FEED_ADAPTIVE_HIGH_ITEMS_PER_HOUR", DEFAULT_ADAPTIVE_CADENCE_POLICY.highItemsPerHour, 1, 100_000);
  const lowItemsPerHour = numberEnv(env, "FEED_ADAPTIVE_LOW_ITEMS_PER_HOUR", DEFAULT_ADAPTIVE_CADENCE_POLICY.lowItemsPerHour, 0, highItemsPerHour);
  const fastFactor = numberEnv(env, "FEED_ADAPTIVE_FAST_FACTOR", DEFAULT_ADAPTIVE_CADENCE_POLICY.fastFactor, 0.1, 1);
  const slowFactor = numberEnv(env, "FEED_ADAPTIVE_SLOW_FACTOR", DEFAULT_ADAPTIVE_CADENCE_POLICY.slowFactor, 1, 8);
  const idleFactor = numberEnv(env, "FEED_ADAPTIVE_IDLE_FACTOR", DEFAULT_ADAPTIVE_CADENCE_POLICY.idleFactor, 1, 8);
  return { version: ADAPTIVE_CADENCE_VERSION, minMinutes, maxMinutes, highItemsPerHour, lowItemsPerHour, fastFactor, slowFactor, idleFactor };
}

function clampMinutes(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function velocityFor(feed: Feed, state: Partial<FeedSyncState>): number | null {
  if (typeof state.itemsPerHour === "number" && Number.isFinite(state.itemsPerHour) && state.itemsPerHour >= 0) return state.itemsPerHour;
  if (typeof state.lastItems === "number" && Number.isFinite(state.lastItems) && state.lastItems >= 0 && state.lastSuccessAt) {
    // Estimate from the latest successful poll normalised to an hourly rate.
    return (state.lastItems * 60) / Math.max(1, feed.cadenceMinutes);
  }
  return null;
}

/**
 * Decide effective polling cadence from source velocity (PRJ-5507).
 * - high velocity (>= highItemsPerHour) -> faster (base * fastFactor)
 * - normal -> base
 * - low (<= lowItemsPerHour) -> slower (base * slowFactor)
 * - idle (zero items on a successful poll) -> base * idleFactor
 * - no velocity signal or failure backoff period -> base (unknown/backoff; scheduler adds exponential failure backoff)
 * Effective cadence is clamped to [minMinutes, maxMinutes].
 */
export function resolveAdaptiveCadence(feed: Pick<Feed, "cadenceMinutes">, state: Partial<FeedSyncState> = {}, policy: AdaptiveCadencePolicy = DEFAULT_ADAPTIVE_CADENCE_POLICY): AdaptiveCadenceDecision {
  const base = Math.max(1, Math.floor(feed.cadenceMinutes));
  const baseClamped = clampMinutes(base, policy.minMinutes, policy.maxMinutes);
  const velocity = velocityFor(feed as Feed, state);
  const roundedVelocity = velocity === null ? null : Math.round(velocity * 100) / 100;
  const common = { version: policy.version, baseCadenceMinutes: base, itemsPerHour: roundedVelocity, policy };
  if ((state.consecutiveFailures ?? 0) > 0) {
    return { ...common, effectiveCadenceMinutes: baseClamped, band: velocity === null ? "unknown" : "normal", factor: 1, reason: "failure_backoff_uses_base_cadence" };
  }
  if (roundedVelocity === null) {
    return { ...common, effectiveCadenceMinutes: baseClamped, band: "unknown", factor: 1, reason: "no_velocity_signal" };
  }
  if (roundedVelocity === 0) {
    const effective = clampMinutes(baseClamped * policy.idleFactor, policy.minMinutes, policy.maxMinutes);
    return { ...common, effectiveCadenceMinutes: effective, band: "idle", factor: policy.idleFactor, reason: "idle_source_slower" };
  }
  if (roundedVelocity >= policy.highItemsPerHour) {
    const effective = clampMinutes(baseClamped * policy.fastFactor, policy.minMinutes, policy.maxMinutes);
    return { ...common, effectiveCadenceMinutes: effective, band: "high", factor: policy.fastFactor, reason: "high_velocity_faster" };
  }
  if (roundedVelocity <= policy.lowItemsPerHour) {
    const effective = clampMinutes(baseClamped * policy.slowFactor, policy.minMinutes, policy.maxMinutes);
    return { ...common, effectiveCadenceMinutes: effective, band: "low", factor: policy.slowFactor, reason: "low_velocity_slower" };
  }
  return { ...common, effectiveCadenceMinutes: baseClamped, band: "normal", factor: 1, reason: "normal_velocity_unchanged" };
}
