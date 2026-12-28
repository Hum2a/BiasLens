/**
 * AI spend policy + circuit breaker (PRJ-6100). Humza decision 2026-12-28: $0 paid AI/API spend in v1.
 * Default is hard-blocked; enabling paid AI requires explicit positive cap + APPROVED flag in env (approval recorded in ticket).
 */
export interface AiSpendPolicy {
  paidAiAllowed: boolean;
  capUsdPerDay: number;
  maxPerTaskUsd: number;
  reason: string;
}

export interface AiSpendDecision {
  allowed: boolean;
  reason: string;
  remainingUsd: number;
}

export function resolveAiSpendPolicy(env: Record<string, string | undefined> = {}): AiSpendPolicy {
  const approved = env.AI_SPEND_APPROVED === "true";
  const cap = Number(env.AI_SPEND_CAP_USD ?? "0");
  const perTask = Number(env.AI_SPEND_MAX_PER_TASK_USD ?? "0.05");
  if (!approved || !Number.isFinite(cap) || cap <= 0) {
    return { paidAiAllowed: false, capUsdPerDay: 0, maxPerTaskUsd: 0, reason: "Default $0 AI spend cap (Humza decision 2026-12-28); paid AI disabled" };
  }
  return {
    paidAiAllowed: true,
    capUsdPerDay: cap,
    maxPerTaskUsd: Number.isFinite(perTask) && perTask > 0 ? perTask : 0.05,
    reason: `Paid AI approved with cap $${cap}/day`,
  };
}

export class AiSpendCircuitBreaker {
  private spent = 0;
  private dayKey: string;
  private policy: AiSpendPolicy;
  private now: () => Date;

  constructor(policy: AiSpendPolicy, now: () => Date = () => new Date()) {
    this.policy = policy;
    this.now = now;
    this.dayKey = this.todayKey();
  }

  private todayKey(): string {
    return this.now().toISOString().slice(0, 10);
  }

  private rollDay() {
    const k = this.todayKey();
    if (k !== this.dayKey) {
      this.dayKey = k;
      this.spent = 0;
    }
  }

  check(estimatedUsd: number): AiSpendDecision {
    this.rollDay();
    if (!this.policy.paidAiAllowed) return { allowed: false, reason: this.policy.reason, remainingUsd: 0 };
    if (!Number.isFinite(estimatedUsd) || estimatedUsd < 0) return { allowed: false, reason: "Invalid cost estimate", remainingUsd: this.remaining() };
    if (estimatedUsd > this.policy.maxPerTaskUsd) return { allowed: false, reason: `Estimate $${estimatedUsd} exceeds per-task cap $${this.policy.maxPerTaskUsd}`, remainingUsd: this.remaining() };
    const remaining = this.remaining();
    if (estimatedUsd > remaining) return { allowed: false, reason: `Daily AI cap reached ($${this.policy.capUsdPerDay}/day)`, remainingUsd: remaining };
    return { allowed: true, reason: "Within approved cap", remainingUsd: remaining };
  }

  record(actualUsd: number): { tripped: boolean; spentUsd: number; remainingUsd: number } {
    this.rollDay();
    if (Number.isFinite(actualUsd) && actualUsd > 0) this.spent += actualUsd;
    return { tripped: !this.policy.paidAiAllowed || this.spent >= this.policy.capUsdPerDay, spentUsd: this.spent, remainingUsd: this.remaining() };
  }

  remaining(): number {
    this.rollDay();
    return Math.max(0, this.policy.capUsdPerDay - this.spent);
  }

  state(): { spentUsd: number; capUsdPerDay: number; tripped: boolean; paidAiAllowed: boolean; dayKey: string } {
    this.rollDay();
    return {
      spentUsd: this.spent,
      capUsdPerDay: this.policy.capUsdPerDay,
      tripped: !this.policy.paidAiAllowed || this.spent >= this.policy.capUsdPerDay,
      paidAiAllowed: this.policy.paidAiAllowed,
      dayKey: this.dayKey,
    };
  }
}

/** Deterministic v1 ranking/summaries do not call paid AI. */
export const AI_FEATURES_ENABLED_V1 = false;
