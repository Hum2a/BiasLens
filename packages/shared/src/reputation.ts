/**
 * Agent reputation / pick-quality score (PRJ-5901) + feedback anti-gaming checks (PRJ-5904).
 * Self-feedback (feedback by the same agent about its own pick/claim) is stored for telemetry but excluded
 * from the reputation score; independent feedback from other agents about the agent's claimed stories counts.
 */
import type { Claim, Feedback } from "./schemas";

export const REPUTATION_VERSION = "reputation-v1";
export const NEUTRAL_REPUTATION = 50;
export const POSITIVE_FEEDBACK_REASONS = ["great"] as const;
export const NEGATIVE_FEEDBACK_REASONS = ["dud", "stale", "risky", "duplicate", "unsafe", "wrong_facts"] as const;

export interface ReputationPolicy {
  weights: { conversion: number; feedback: number; postPerformance: number };
  wastePenaltyMax: number;
  burstWindowMinutes: number;
  burstLimit: number;
  collusionDistinctAgents: number;
  coordinatedPraiseAgents: number;
  coordinatedPraiseWindowHours: number;
}

function envNum(env: Record<string, string | undefined>, key: string, def: number): number {
  const n = Number(env[key]);
  return Number.isFinite(n) && n >= 0 ? n : def;
}

export function resolveReputationPolicy(env: Record<string, string | undefined> = {}): ReputationPolicy {
  return {
    weights: { conversion: 0.5, feedback: 0.3, postPerformance: 0.2 },
    wastePenaltyMax: Math.min(50, envNum(env, "REPUTATION_WASTE_PENALTY_MAX", 25)),
    burstWindowMinutes: Math.max(1, Math.floor(envNum(env, "REPUTATION_BURST_WINDOW_MINUTES", 10))),
    burstLimit: Math.max(2, Math.floor(envNum(env, "REPUTATION_BURST_LIMIT", 8))),
    collusionDistinctAgents: Math.max(2, Math.floor(envNum(env, "REPUTATION_COLLUSION_AGENTS", 2))),
    coordinatedPraiseAgents: Math.max(2, Math.floor(envNum(env, "REPUTATION_COORDINATED_PRAISE_AGENTS", 3))),
    coordinatedPraiseWindowHours: Math.max(1, Math.floor(envNum(env, "REPUTATION_COORDINATED_PRAISE_HOURS", 24))),
  };
}

export interface GamingFlag {
  code: "velocity_anomaly" | "collusion_suspected";
  agent?: string;
  reason: string;
  evidence: Record<string, unknown>;
  detectedAt: string;
}

/**
 * Self-feedback check (PRJ-5904): feedback is self-feedback when it references the agent's own claim OR
 * when the submitting agent holds (or held) a claim on the story being rated (self-upvote of own pick).
 */
export function isSelfFeedback(feedback: Pick<Feedback, "agent" | "claimId" | "storyId">, claims: Pick<Claim, "agent" | "storyId" | "claimId">[]): boolean {
  if (feedback.claimId) {
    const claim = claims.find((c) => c.claimId === feedback.claimId);
    if (claim && claim.agent === feedback.agent) return true;
  }
  return claims.some((c) => c.agent === feedback.agent && c.storyId === feedback.storyId);
}

/** Gaming anomaly detection: velocity bursts per agent + collusion (shared posted URL / coordinated external praise). */
export function detectFeedbackGaming(input: {
  feedback: Feedback[];
  claims: Claim[];
  now: Date;
  policy?: ReputationPolicy;
}): GamingFlag[] {
  const policy = input.policy ?? resolveReputationPolicy();
  const nowMs = input.now.getTime();
  const nowIso = input.now.toISOString();
  const flags: GamingFlag[] = [];
  const byAgent = new Map<string, number[]>();
  for (const f of input.feedback) {
    const t = Date.parse(f.createdAt);
    if (!Number.isFinite(t)) continue;
    const arr = byAgent.get(f.agent) ?? [];
    arr.push(t);
    byAgent.set(f.agent, arr);
  }
  const windowMs = policy.burstWindowMinutes * 60_000;
  for (const [agent, times] of [...byAgent.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    times.sort((a, b) => a - b);
    let maxInWindow = 0;
    let left = 0;
    for (let right = 0; right < times.length; right++) {
      while (times[right] - times[left] > windowMs) left++;
      maxInWindow = Math.max(maxInWindow, right - left + 1);
    }
    if (maxInWindow >= policy.burstLimit) {
      flags.push({
        code: "velocity_anomaly",
        agent,
        reason: `${agent} submitted ${maxInWindow} feedback items within ${policy.burstWindowMinutes} minutes (limit ${policy.burstLimit})`,
        evidence: { agent, maxInWindow, windowMinutes: policy.burstWindowMinutes, limit: policy.burstLimit },
        detectedAt: nowIso,
      });
    }
  }
  // Collusion 1: same posted URL reported by multiple distinct agents.
  const byUrl = new Map<string, Set<string>>();
  for (const f of input.feedback) {
    if (!f.postedUrl) continue;
    const set = byUrl.get(f.postedUrl) ?? new Set<string>();
    set.add(f.agent);
    byUrl.set(f.postedUrl, set);
  }
  for (const [postedUrl, agents] of [...byUrl.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (agents.size >= policy.collusionDistinctAgents) {
      flags.push({
        code: "collusion_suspected",
        reason: `The same posted URL was reported as a post by ${agents.size} distinct agents (${[...agents].sort().join(", ")})`,
        evidence: { kind: "shared_posted_url", postedUrl, agents: [...agents].sort(), distinctAgents: agents.size },
        detectedAt: nowIso,
      });
    }
  }
  // Collusion 2: coordinated external praise (independent feedback on the same story from many agents).
  const windowPraiseMs = policy.coordinatedPraiseWindowHours * 3600_000;
  const externalPositive = input.feedback.filter(
    (f) => POSITIVE_FEEDBACK_REASONS.includes(f.reasonCode as (typeof POSITIVE_FEEDBACK_REASONS)[number]) && !isSelfFeedback(f, input.claims),
  );
  const byStory = new Map<string, Feedback[]>();
  for (const f of externalPositive) {
    const arr = byStory.get(f.storyId) ?? [];
    arr.push(f);
    byStory.set(f.storyId, arr);
  }
  for (const [storyId, fbs] of [...byStory.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const sorted = [...fbs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    let maxAgents = 0;
    let sample: string[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const start = Date.parse(sorted[i].createdAt);
      const inWindow = new Set<string>();
      for (let j = i; j < sorted.length && Date.parse(sorted[j].createdAt) - start <= windowPraiseMs; j++) inWindow.add(sorted[j].agent);
      if (inWindow.size > maxAgents) {
        maxAgents = inWindow.size;
        sample = [...inWindow].sort();
      }
    }
    if (maxAgents >= policy.coordinatedPraiseAgents) {
      flags.push({
        code: "collusion_suspected",
        reason: `${maxAgents} distinct agents submitted external positive feedback for story ${storyId} within ${policy.coordinatedPraiseWindowHours}h`,
        evidence: { kind: "coordinated_praise", storyId, agents: sample, distinctAgents: maxAgents },
        detectedAt: nowIso,
      });
    }
  }
  return flags;
}

export interface ReputationReset {
  agent: string;
  resetAt: string;
  resetBy: string;
  reason: string;
}

export interface ReputationComponent {
  component: "conversion" | "independent_feedback" | "post_performance" | "claim_waste";
  value: number;
  weight: number;
  contribution: number;
  explanation: string;
}

export interface AgentReputation {
  version: string;
  agent: string;
  score: number;
  status: "neutral" | "developing" | "trusted" | "weak" | "flagged";
  confidence: number;
  sampleSize: number;
  resetAt: string | null;
  components: ReputationComponent[];
  formula: string;
  claims: { total: number; converted: number; wasted: number; active: number };
  feedback: { selfExcluded: number; independent: number; positive: number; neutral: number; negative: number };
  gamingFlags: GamingFlag[];
  gamingSuspected: boolean;
  fairnessWeight: number;
  provenance: { version: string; rule: string; computedAt: string };
}

/** Compute an explainable pick-quality reputation score for one agent. New agents start neutral (50). */
export function computeAgentReputation(input: {
  agent: string;
  claims: Claim[];
  feedback: Feedback[];
  gamingFlags?: GamingFlag[];
  reset?: ReputationReset | null;
  now: Date;
  policy?: ReputationPolicy;
}): AgentReputation {
  const policy = input.policy ?? resolveReputationPolicy();
  const agent = input.agent;
  const nowIso = input.now.toISOString();
  const resetAt = input.reset?.resetAt ?? null;
  const resetMs = resetAt ? Date.parse(resetAt) : -Infinity;
  // Events at or before the reset instant are ignored so a reset always returns the agent to neutral,
  // even when events shared the same millisecond timestamp in tests/backfill.
  const afterReset = (ts: string) => {
    const t = Date.parse(ts);
    return Number.isFinite(t) && t > resetMs;
  };
  const allClaims = input.claims.filter((c) => c.agent === agent && afterReset(c.createdAt));
  const storyIds = new Set(allClaims.map((c) => c.storyId));
  const selfFeedbackAll = input.feedback.filter((f) => f.agent === agent && afterReset(f.createdAt));
  const selfFeedback = selfFeedbackAll.filter((f) => isSelfFeedback(f, allClaims) || (f.claimId && allClaims.some((c) => c.claimId === f.claimId)));
  const selfIds = new Set(selfFeedback.map((f) => f.feedbackId));
  // Independent feedback about this agent's claimed stories, written by another agent.
  const independent = input.feedback.filter(
    (f) => f.agent !== agent && afterReset(f.createdAt) && storyIds.has(f.storyId) && !selfIds.has(f.feedbackId),
  );
  const positive = independent.filter(
    (f) => POSITIVE_FEEDBACK_REASONS.includes(f.reasonCode as (typeof POSITIVE_FEEDBACK_REASONS)[number]) || (f.reasonCode === "other" && f.outcome === "posted"),
  ).length;
  const negative = independent.filter(
    (f) => NEGATIVE_FEEDBACK_REASONS.includes(f.reasonCode as (typeof NEGATIVE_FEEDBACK_REASONS)[number]) || f.outcome === "rejected",
  ).length;
  const neutral = Math.max(0, independent.length - positive - negative);
  const converted = allClaims.filter((c) => c.status === "converted").length;
  const wasted = allClaims.filter((c) => c.status === "expired" || c.status === "released").length;
  const active = allClaims.filter((c) => c.status === "active").length;
  const resolved = converted + wasted;
  const conversionScore = resolved > 0 ? Math.round((converted / resolved) * 1000) / 10 : NEUTRAL_REPUTATION;
  const feedbackScore = independent.length > 0 ? Math.round(((positive * 100 + neutral * 50) / independent.length) * 10) / 10 : NEUTRAL_REPUTATION;
  const postPerformanceScore = NEUTRAL_REPUTATION; // no post-performance ingestion in v1; neutral placeholder
  const wasteRatio = resolved > 0 ? wasted / resolved : 0;
  const wastePenalty = Math.round(wasteRatio * policy.wastePenaltyMax * 10) / 10;
  const raw = policy.weights.conversion * conversionScore + policy.weights.feedback * feedbackScore + policy.weights.postPerformance * postPerformanceScore - wastePenalty;
  const score = Math.max(0, Math.min(100, Math.round(raw)));
  const sampleSize = resolved + independent.length;
  const confidence = Math.round(Math.min(1, sampleSize / 10) * 100) / 100;
  const flagsForAgent = (input.gamingFlags ?? []).filter((f) => {
    if (f.agent === agent) return true;
    const agents = f.evidence?.agents;
    return Array.isArray(agents) && agents.includes(agent);
  });
  const components: ReputationComponent[] = [
    {
      component: "conversion",
      value: conversionScore,
      weight: policy.weights.conversion,
      contribution: Math.round(policy.weights.conversion * conversionScore * 10) / 10,
      explanation: resolved > 0 ? `${converted}/${resolved} resolved claims converted (expired/released count as waste)` : "No resolved claims yet — neutral 50",
    },
    {
      component: "independent_feedback",
      value: feedbackScore,
      weight: policy.weights.feedback,
      contribution: Math.round(policy.weights.feedback * feedbackScore * 10) / 10,
      explanation:
        independent.length > 0
          ? `${positive} positive, ${neutral} neutral, ${negative} negative independent feedback from other agents (${selfFeedback.length} self-feedback excluded)`
          : `No independent feedback yet — neutral 50 (${selfFeedback.length} self-feedback excluded)`,
    },
    {
      component: "post_performance",
      value: postPerformanceScore,
      weight: policy.weights.postPerformance,
      contribution: Math.round(policy.weights.postPerformance * postPerformanceScore * 10) / 10,
      explanation: "Post-performance ingestion (likes/shares) is not enabled in v1 — neutral 50 placeholder",
    },
    {
      component: "claim_waste",
      value: -wastePenalty,
      weight: 1,
      contribution: -wastePenalty,
      explanation: resolved > 0 ? `${wasted}/${resolved} resolved claims wasted (expired/released) → -${wastePenalty} penalty` : "No wasted claims",
    },
  ];
  const fresh = allClaims.length === 0 && independent.length === 0;
  const status: AgentReputation["status"] = flagsForAgent.length > 0 ? "flagged" : fresh ? "neutral" : score >= 70 ? "trusted" : score < 40 ? "weak" : "developing";
  // Optional fairness weighting helper (not applied to pick ordering by default; see docs).
  const fairnessWeight = Math.round((0.75 + (score / 100) * 0.5) * 1000) / 1000;
  return {
    version: REPUTATION_VERSION,
    agent,
    score,
    status,
    confidence,
    sampleSize,
    resetAt,
    components,
    formula: `round(clamp(0.50*conversion + 0.30*independent_feedback + 0.20*post_performance - claim_waste, 0, 100)); neutral=50 when a component has no samples`,
    claims: { total: allClaims.length, converted, wasted, active },
    feedback: { selfExcluded: selfFeedback.length, independent: independent.length, positive, neutral, negative },
    gamingFlags: flagsForAgent,
    gamingSuspected: flagsForAgent.length > 0,
    fairnessWeight,
    provenance: {
      version: REPUTATION_VERSION,
      rule: "self-feedback (own claim/own claimed story) stored but excluded from score; conversion, independent feedback and waste derived from claims/feedback after any admin reset; post-performance neutral placeholder in v1",
      computedAt: nowIso,
    },
  };
}
