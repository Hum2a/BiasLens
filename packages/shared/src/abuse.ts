/** Behavioural abuse guardrails: claim hoarding and feedback spam detection + soft-throttle (PRJ-5863). */
export const ABUSE_GUARDRAILS_VERSION = "abuse-guardrails-v1";

export interface AbusePolicy {
  /** Minimum claims created in the last 24h before hoarding can be flagged. */
  hoardMinClaims: number;
  /** Conversion ratio below which a high claim volume is treated as hoarding. */
  hoardMaxConversion: number;
  /** Active-claim cap applied while hoarding soft-throttle is active. */
  throttleMaxActiveClaims: number;
  /** Claim TTL cap (seconds) applied while hoarding soft-throttle is active. */
  throttleMaxTtlSeconds: number;
  feedbackWindowMinutes: number;
  feedbackBurstLimit: number;
  feedbackCooldownSeconds: number;
}

function envNum(env: Record<string, string | undefined>, key: string, def: number): number {
  const n = Number(env[key]);
  return Number.isFinite(n) && n > 0 ? n : def;
}

export function resolveAbusePolicy(env: Record<string, string | undefined> = {}): AbusePolicy {
  const ratio = envNum(env, "ABUSE_HOARD_MAX_CONVERSION", 0.25);
  return {
    hoardMinClaims: Math.max(2, Math.floor(envNum(env, "ABUSE_HOARD_MIN_CLAIMS", 6))),
    hoardMaxConversion: ratio > 0 && ratio < 1 ? ratio : 0.25,
    throttleMaxActiveClaims: Math.max(1, Math.floor(envNum(env, "ABUSE_THROTTLE_MAX_ACTIVE_CLAIMS", 2))),
    throttleMaxTtlSeconds: Math.max(30, Math.floor(envNum(env, "ABUSE_THROTTLE_MAX_TTL_SECONDS", 300))),
    feedbackWindowMinutes: Math.max(1, Math.floor(envNum(env, "ABUSE_FEEDBACK_WINDOW_MINUTES", 10))),
    feedbackBurstLimit: Math.max(2, Math.floor(envNum(env, "ABUSE_FEEDBACK_BURST_LIMIT", 8))),
    feedbackCooldownSeconds: Math.max(1, Math.floor(envNum(env, "ABUSE_FEEDBACK_COOLDOWN_SECONDS", 60))),
  };
}

export interface AbuseClaimLite {
  claimId?: string;
  agent?: string;
  status: string;
  createdAt: string;
}

export interface AbuseFeedbackLite {
  agent?: string;
  createdAt: string;
}

export interface AbuseThrottle {
  active: boolean;
  maxActiveClaims: number | null;
  maxTtlSeconds: number | null;
  cooldownSeconds: number | null;
}

export interface AbuseFlag {
  type: "claim_hoarding" | "feedback_spam";
  agent: string;
  severity: "warning" | "high";
  reasons: string[];
  metrics: Record<string, number>;
  softThrottle: {
    active: true;
    action: "cap_active_claims_and_ttl" | "feedback_cooldown";
    maxActiveClaims?: number;
    maxTtlSeconds?: number;
    cooldownSeconds?: number;
  };
  detectedAt: string;
}

export interface AbuseAssessment {
  version: string;
  agent: string;
  flags: AbuseFlag[];
  throttle: AbuseThrottle;
  metrics: Record<string, number>;
}

/** Assess one agent's claim:post ratio and feedback velocity; pure and deterministic for tests/backfill. */
export function assessAgentAbuse(input: {
  agent: string;
  claims: AbuseClaimLite[];
  feedback: AbuseFeedbackLite[];
  now: Date;
  policy?: AbusePolicy;
}): AbuseAssessment {
  const policy = input.policy ?? resolveAbusePolicy();
  const nowMs = input.now.getTime();
  const nowIso = input.now.toISOString();
  const since24h = nowMs - 24 * 3600_000;
  const agentClaims = input.claims.filter(
    (c) => (c.agent === undefined || c.agent === input.agent) && Number.isFinite(Date.parse(c.createdAt)) && Date.parse(c.createdAt) >= since24h && Date.parse(c.createdAt) <= nowMs,
  );
  const created24h = agentClaims.length;
  const converted24h = agentClaims.filter((c) => c.status === "converted").length;
  const wasted24h = agentClaims.filter((c) => c.status === "expired" || c.status === "released").length;
  const active = input.claims.filter((c) => (c.agent === undefined || c.agent === input.agent) && c.status === "active").length;
  const conversionRatio = created24h > 0 ? Math.round((converted24h / created24h) * 1000) / 1000 : 1;
  const windowMs = policy.feedbackWindowMinutes * 60_000;
  const hourMs = 3600_000;
  const agentFeedback = input.feedback.filter(
    (f) => (f.agent === undefined || f.agent === input.agent) && Number.isFinite(Date.parse(f.createdAt)) && Date.parse(f.createdAt) <= nowMs,
  );
  const feedbackInWindow = agentFeedback.filter((f) => Date.parse(f.createdAt) >= nowMs - windowMs).length;
  const feedbackLastHour = agentFeedback.filter((f) => Date.parse(f.createdAt) >= nowMs - hourMs).length;
  const flags: AbuseFlag[] = [];

  if (created24h >= policy.hoardMinClaims && conversionRatio < policy.hoardMaxConversion) {
    flags.push({
      type: "claim_hoarding",
      agent: input.agent,
      severity: created24h >= policy.hoardMinClaims * 2 ? "high" : "warning",
      reasons: [
        `${created24h} claims created in the last 24h with only ${converted24h} converted (${Math.round(conversionRatio * 100)}% < ${Math.round(policy.hoardMaxConversion * 100)}% threshold)`,
        `${wasted24h} claims expired/released without posting (claim:post ratio ${converted24h}:${Math.max(0, created24h - converted24h)})`,
      ],
      metrics: { claims24h: created24h, converted24h, wasted24h, conversionRatio, activeClaims: active },
      softThrottle: {
        active: true,
        action: "cap_active_claims_and_ttl",
        maxActiveClaims: policy.throttleMaxActiveClaims,
        maxTtlSeconds: policy.throttleMaxTtlSeconds,
      },
      detectedAt: nowIso,
    });
  }
  if (feedbackInWindow >= policy.feedbackBurstLimit) {
    flags.push({
      type: "feedback_spam",
      agent: input.agent,
      severity: feedbackInWindow >= policy.feedbackBurstLimit * 2 ? "high" : "warning",
      reasons: [
        `${feedbackInWindow} feedback submissions in the last ${policy.feedbackWindowMinutes} minutes (burst limit ${policy.feedbackBurstLimit})`,
        `feedback velocity ${feedbackLastHour}/hour`,
      ],
      metrics: { feedbackInWindow, windowMinutes: policy.feedbackWindowMinutes, feedbackLastHour },
      softThrottle: { active: true, action: "feedback_cooldown", cooldownSeconds: policy.feedbackCooldownSeconds },
      detectedAt: nowIso,
    });
  }
  const hoard = flags.find((f) => f.type === "claim_hoarding");
  const spam = flags.find((f) => f.type === "feedback_spam");
  return {
    version: ABUSE_GUARDRAILS_VERSION,
    agent: input.agent,
    flags,
    throttle: {
      active: flags.length > 0,
      maxActiveClaims: hoard ? policy.throttleMaxActiveClaims : null,
      maxTtlSeconds: hoard ? policy.throttleMaxTtlSeconds : null,
      cooldownSeconds: spam ? policy.feedbackCooldownSeconds : null,
    },
    metrics: { claims24h: created24h, converted24h, wasted24h, activeClaims: active, conversionRatio, feedbackInWindow, feedbackLastHour },
  };
}

/** Coarsest agent attribution for a claim list grouped by agent. */
export function groupClaimsByAgent<T extends { agent: string; status: string; createdAt: string }>(claims: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const c of claims) {
    const arr = out.get(c.agent) ?? [];
    arr.push(c);
    out.set(c.agent, arr);
  }
  return out;
}
