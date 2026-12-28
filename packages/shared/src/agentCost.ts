/**
 * Agent cost analytics, budgets, anomaly alerts, cheaper-model fallback and runaway-job kill switch (PRJ-6210).
 * Free/deterministic v1 agents report $0; budgets exist so any future paid-model use is bounded and observable.
 */
export const AGENT_COST_VERSION = "agent-cost-v1";

export type ModelTier = "premium" | "standard" | "cheap" | "free";

export interface ModelPricing {
  provider: string;
  model: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  tier: ModelTier;
}

/** Approximate list prices (USD per 1M tokens) for budget analytics only; zero-spend policy stays enforced separately. */
export const MODEL_PRICING: ModelPricing[] = [
  { provider: "openai", model: "gpt-4o", inputUsdPerMTok: 2.5, outputUsdPerMTok: 10, tier: "premium" },
  { provider: "openai", model: "gpt-4.1", inputUsdPerMTok: 2, outputUsdPerMTok: 8, tier: "premium" },
  { provider: "anthropic", model: "claude-opus-4", inputUsdPerMTok: 15, outputUsdPerMTok: 75, tier: "premium" },
  { provider: "anthropic", model: "claude-sonnet-4", inputUsdPerMTok: 3, outputUsdPerMTok: 15, tier: "standard" },
  { provider: "google", model: "gemini-2.5-pro", inputUsdPerMTok: 1.25, outputUsdPerMTok: 10, tier: "standard" },
  { provider: "openai", model: "gpt-4o-mini", inputUsdPerMTok: 0.15, outputUsdPerMTok: 0.6, tier: "cheap" },
  { provider: "anthropic", model: "claude-haiku", inputUsdPerMTok: 0.8, outputUsdPerMTok: 4, tier: "cheap" },
  { provider: "google", model: "gemini-2.5-flash", inputUsdPerMTok: 0.3, outputUsdPerMTok: 2.5, tier: "cheap" },
  { provider: "local", model: "llama-3.1-8b", inputUsdPerMTok: 0, outputUsdPerMTok: 0, tier: "free" },
  { provider: "biaslens", model: "deterministic", inputUsdPerMTok: 0, outputUsdPerMTok: 0, tier: "free" },
];

const FREE_MODEL_ALIASES = new Set(["deterministic", "none", "rules", "free", "rule-based", "template"]);

export function normalizeModelId(model: string | null | undefined): string {
  return String(model ?? "").trim().toLowerCase().replace(/^[a-z0-9_-]+\//, "");
}

export function priceForModel(model: string | null | undefined): ModelPricing {
  const id = normalizeModelId(model);
  if (!id || FREE_MODEL_ALIASES.has(id)) {
    return { provider: "biaslens", model: id || "deterministic", inputUsdPerMTok: 0, outputUsdPerMTok: 0, tier: "free" };
  }
  const exact = MODEL_PRICING.find((p) => p.model === id);
  if (exact) return exact;
  const prefix = MODEL_PRICING.find((p) => p.model !== "deterministic" && id.startsWith(p.model));
  if (prefix) return { ...prefix, model: id };
  // Conservative default for unknown token-priced models.
  return { provider: "unknown", model: id, inputUsdPerMTok: 1, outputUsdPerMTok: 3, tier: "standard" };
}

export function estimateCostUsd(input: { model?: string | null; inputTokens?: number; outputTokens?: number }): number {
  const p = priceForModel(input.model);
  const inTok = Math.max(0, Math.floor(Number(input.inputTokens ?? 0) || 0));
  const outTok = Math.max(0, Math.floor(Number(input.outputTokens ?? 0) || 0));
  const usd = (inTok * p.inputUsdPerMTok + outTok * p.outputUsdPerMTok) / 1_000_000;
  return Math.round(usd * 1_000_000) / 1_000_000;
}

const CHEAPER_MODEL: Record<string, string> = {
  "gpt-4o": "gpt-4o-mini",
  "gpt-4.1": "gpt-4o-mini",
  "claude-opus-4": "claude-haiku",
  "claude-sonnet-4": "claude-haiku",
  "gemini-2.5-pro": "gemini-2.5-flash",
  "gpt-4o-mini": "deterministic",
  "claude-haiku": "deterministic",
  "gemini-2.5-flash": "deterministic",
};

/** Cheaper-model fallback rule: one step down the price ladder, ending at the free deterministic tier. */
export function cheaperFallbackFor(model: string | null | undefined): { recommendedModel: string; tier: ModelTier; action: "switch_cheaper_model" | "deterministic_only" } {
  const p = priceForModel(model);
  if (p.tier === "free") return { recommendedModel: "deterministic", tier: "free", action: "deterministic_only" };
  if (p.tier === "cheap") return { recommendedModel: "deterministic", tier: "free", action: "switch_cheaper_model" };
  const rec = CHEAPER_MODEL[p.model] ?? "gpt-4o-mini";
  return { recommendedModel: rec, tier: priceForModel(rec).tier, action: "switch_cheaper_model" };
}

export interface AgentBudgetPolicy {
  dailyBudgetUsd: number;
  jobBudgetUsd: number;
  alertRatio: number;
  maxEventsPerJob: number;
  anomalyMultiplier: number;
  /** True while the $0 paid-AI policy is active (AI_SPEND_APPROVED !== "true"). */
  zeroSpendMode: boolean;
}

function envNum(env: Record<string, string | undefined>, key: string, def: number): number {
  const n = Number(env[key]);
  return Number.isFinite(n) && n >= 0 ? n : def;
}

export function resolveCostBudgetPolicy(env: Record<string, string | undefined> = {}): AgentBudgetPolicy {
  const dailyBudgetUsd = envNum(env, "AGENT_DAILY_BUDGET_USD", 1);
  const jobBudgetUsd = envNum(env, "AGENT_JOB_BUDGET_USD", 0.25);
  const alertRatioRaw = envNum(env, "AGENT_BUDGET_ALERT_RATIO", 0.8);
  const alertRatio = alertRatioRaw > 0 && alertRatioRaw <= 1 ? alertRatioRaw : 0.8;
  const maxEventsPerJob = Math.max(1, Math.floor(envNum(env, "AGENT_JOB_MAX_EVENTS", 20)));
  const anomalyMultiplier = Math.max(1, envNum(env, "AGENT_ANOMALY_MULTIPLIER", 4));
  const zeroSpendMode = env.AI_SPEND_APPROVED !== "true" || !(Number(env.AI_SPEND_CAP_USD) > 0);
  return { dailyBudgetUsd, jobBudgetUsd, alertRatio, maxEventsPerJob, anomalyMultiplier, zeroSpendMode };
}

export interface AgentCostEvent {
  eventId: string;
  ts: string;
  day: string;
  agent: string;
  jobId: string | null;
  runId: string | null;
  task: string | null;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  usd: number;
  meta?: Record<string, unknown>;
}

export interface AgentJobKillRecord {
  jobId: string;
  killedAt: string;
  reason: string;
  killedBy: string;
  active: boolean;
}

export interface CostAlert {
  code:
    | "budget_warning_80"
    | "budget_exceeded"
    | "job_budget_exceeded"
    | "anomalous_job"
    | "runaway_job_killed"
    | "zero_spend_violation";
  severity: "info" | "warning" | "critical";
  agent?: string;
  jobId?: string;
  message: string;
  valueUsd?: number;
  thresholdUsd?: number;
  at: string;
}

export interface FallbackRule {
  agent: string;
  active: boolean;
  trigger: "budget_warning" | "budget_exceeded" | "zero_spend_policy" | null;
  fromModel: string | null;
  recommendedModel: string | null;
  action: "none" | "switch_cheaper_model" | "pause_paid_ai" | "deterministic_only";
  reason: string;
}

export interface AgentCostSummary {
  agent: string;
  events: number;
  jobs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usd: number;
  budgetUsd: number;
  usageRatio: number;
  status: "ok" | "warning" | "exceeded";
  alertAt80: boolean;
  fallback: FallbackRule;
}

export interface AgentCostDashboard {
  version: string;
  day: string;
  generatedAt: string;
  policy: AgentBudgetPolicy;
  totals: { events: number; agents: number; jobs: number; inputTokens: number; outputTokens: number; totalTokens: number; usd: number; budgetUsd: number; usageRatio: number };
  byAgent: AgentCostSummary[];
  byJob: {
    jobId: string;
    agent: string;
    events: number;
    models: string[];
    usd: number;
    budgetUsd: number;
    overJobBudget: boolean;
    killed: boolean;
  }[];
  byModel: { model: string; tier: ModelTier; events: number; inputTokens: number; outputTokens: number; usd: number }[];
  alerts: CostAlert[];
  fallbackRules: FallbackRule[];
  killSwitch: { active: boolean; maxEventsPerJob: number; killedJobs: AgentJobKillRecord[] };
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

export function costDayKey(ts: string | Date): string {
  return (ts instanceof Date ? ts.toISOString() : new Date(ts).toISOString()).slice(0, 10);
}

/** Build the daily cost dashboard + alerts + fallback rules from stored events and job kill records. */
export function buildCostDashboard(input: {
  events: AgentCostEvent[];
  kills?: AgentJobKillRecord[];
  day: string;
  policy: AgentBudgetPolicy;
  nowIso: string;
}): AgentCostDashboard {
  const { policy, day, nowIso } = input;
  const kills = (input.kills ?? []).filter((k) => k.active);
  const killedIds = new Set(kills.map((k) => k.jobId));
  const dayEvents = input.events.filter((e) => e.day === day);
  const agents = [...new Set(dayEvents.map((e) => e.agent))].sort();
  const alerts: CostAlert[] = [];
  const byAgent: AgentCostSummary[] = [];

  for (const agent of agents) {
    const evs = dayEvents.filter((e) => e.agent === agent);
    const usd = round6(evs.reduce((a, e) => a + e.usd, 0));
    const inputTokens = evs.reduce((a, e) => a + e.inputTokens, 0);
    const outputTokens = evs.reduce((a, e) => a + e.outputTokens, 0);
    const budgetUsd = policy.dailyBudgetUsd;
    const usageRatio = budgetUsd > 0 ? Math.round((usd / budgetUsd) * 10_000) / 10_000 : usd > 0 ? Infinity : 0;
    const status: AgentCostSummary["status"] = budgetUsd > 0 && usd >= budgetUsd ? "exceeded" : budgetUsd > 0 && usd >= budgetUsd * policy.alertRatio ? "warning" : "ok";
    if (budgetUsd > 0 && usageRatio >= policy.alertRatio) {
      alerts.push({
        code: "budget_warning_80",
        severity: "warning",
        agent,
        message: `${agent} has used ${(Math.round(usageRatio * 1000) / 10).toFixed(1)}% of its $${budgetUsd} daily agent budget (alert at ${Math.round(policy.alertRatio * 100)}%)`,
        valueUsd: usd,
        thresholdUsd: round6(budgetUsd * policy.alertRatio),
        at: nowIso,
      });
    }
    if (budgetUsd > 0 && usd >= budgetUsd) {
      alerts.push({
        code: "budget_exceeded",
        severity: "critical",
        agent,
        message: `${agent} exceeded its $${budgetUsd} daily agent budget (spent $${usd})`,
        valueUsd: usd,
        thresholdUsd: budgetUsd,
        at: nowIso,
      });
    }
    if (policy.zeroSpendMode && usd > 0) {
      alerts.push({
        code: "zero_spend_violation",
        severity: "critical",
        agent,
        message: `${agent} recorded $${usd} paid-model spend while the $0 paid-AI policy is active`,
        valueUsd: usd,
        thresholdUsd: 0,
        at: nowIso,
      });
    }
    // Cheapest? Recommends fallback from the most expensive model this agent used today.
    const priciest = evs
      .map((e) => e.model)
      .sort((a, b) => {
        const pa = priceForModel(a);
        const pb = priceForModel(b);
        return pb.outputUsdPerMTok + pb.inputUsdPerMTok - (pa.outputUsdPerMTok + pa.inputUsdPerMTok);
      })[0];
    const fb = cheaperFallbackFor(priciest);
    let fallback: FallbackRule;
    if (policy.zeroSpendMode && usd > 0) {
      fallback = {
        agent,
        active: true,
        trigger: "zero_spend_policy",
        fromModel: priciest ?? null,
        recommendedModel: "deterministic",
        action: "deterministic_only",
        reason: "Zero-spend policy active: paid model spend must be disabled and deterministic path used",
      };
    } else if (budgetUsd > 0 && usd >= budgetUsd) {
      fallback = {
        agent,
        active: true,
        trigger: "budget_exceeded",
        fromModel: priciest ?? null,
        recommendedModel: "deterministic",
        action: "pause_paid_ai",
        reason: "Daily budget exceeded: pause paid AI and use deterministic outputs until next day/approval",
      };
    } else if (budgetUsd > 0 && usd >= budgetUsd * policy.alertRatio) {
      fallback = {
        agent,
        active: true,
        trigger: "budget_warning",
        fromModel: priciest ?? null,
        recommendedModel: fb.recommendedModel,
        action: fb.action,
        reason: `Budget at ${(Math.round(usageRatio * 1000) / 10).toFixed(1)}% (>= ${Math.round(policy.alertRatio * 100)}%): switch ${priciest ?? "model"} to cheaper ${fb.recommendedModel}`,
      };
    } else {
      fallback = {
        agent,
        active: false,
        trigger: null,
        fromModel: priciest ?? null,
        recommendedModel: fb.recommendedModel,
        action: "none",
        reason: "Within budget",
      };
    }
    byAgent.push({
      agent,
      events: evs.length,
      jobs: new Set(evs.map((e) => e.jobId).filter(Boolean)).size,
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      usd,
      budgetUsd,
      usageRatio: Number.isFinite(usageRatio) ? usageRatio : 999,
      status,
      alertAt80: budgetUsd > 0 && usageRatio >= policy.alertRatio,
      fallback,
    });
  }

  // Per-job aggregation: budget, anomaly vs prior jobs of the same agent, runaway kill state.
  const jobIds = [...new Set(dayEvents.map((e) => e.jobId).filter((x): x is string => Boolean(x)))].sort();
  const byJob: AgentCostDashboard["byJob"] = [];
  for (const jobId of jobIds) {
    const evs = dayEvents.filter((e) => e.jobId === jobId);
    const agent = evs[0].agent;
    const usd = round6(evs.reduce((a, e) => a + e.usd, 0));
    const overJobBudget = policy.jobBudgetUsd > 0 && usd > policy.jobBudgetUsd;
    if (overJobBudget) {
      alerts.push({
        code: "job_budget_exceeded",
        severity: "warning",
        agent,
        jobId,
        message: `Job ${jobId} (${agent}) spent $${usd}, above the $${policy.jobBudgetUsd} per-job budget`,
        valueUsd: usd,
        thresholdUsd: policy.jobBudgetUsd,
        at: nowIso,
      });
    }
    const priorJobTotals = byJob.filter((j) => j.agent === agent).map((j) => j.usd).filter((v) => v > 0);
    if (priorJobTotals.length >= 2) {
      const mean = priorJobTotals.reduce((a, b) => a + b, 0) / priorJobTotals.length;
      if (mean > 0 && usd > mean * policy.anomalyMultiplier) {
        alerts.push({
          code: "anomalous_job",
          severity: "warning",
          agent,
          jobId,
          message: `Job ${jobId} spent $${usd}, ${(usd / mean).toFixed(1)}x the prior average job cost (anomaly threshold ${policy.anomalyMultiplier}x)`,
          valueUsd: usd,
          thresholdUsd: round6(mean * policy.anomalyMultiplier),
          at: nowIso,
        });
      }
    }
    if (killedIds.has(jobId)) {
      alerts.push({
        code: "runaway_job_killed",
        severity: "critical",
        agent,
        jobId,
        message: `Job ${jobId} was killed by the runaway-job kill switch`,
        valueUsd: usd,
        at: nowIso,
      });
    }
    byJob.push({
      jobId,
      agent,
      events: evs.length,
      models: [...new Set(evs.map((e) => e.model))].sort(),
      usd,
      budgetUsd: policy.jobBudgetUsd,
      overJobBudget,
      killed: killedIds.has(jobId),
    });
  }

  const modelIds = [...new Set(dayEvents.map((e) => e.model))].sort();
  const byModel = modelIds.map((model) => {
    const evs = dayEvents.filter((e) => e.model === model);
    return {
      model,
      tier: priceForModel(model).tier,
      events: evs.length,
      inputTokens: evs.reduce((a, e) => a + e.inputTokens, 0),
      outputTokens: evs.reduce((a, e) => a + e.outputTokens, 0),
      usd: round6(evs.reduce((a, e) => a + e.usd, 0)),
    };
  });

  const totalUsd = round6(dayEvents.reduce((a, e) => a + e.usd, 0));
  const agentCount = Math.max(1, agents.length);
  const totalBudget = round6(policy.dailyBudgetUsd * agentCount);
  return {
    version: AGENT_COST_VERSION,
    day,
    generatedAt: nowIso,
    policy,
    totals: {
      events: dayEvents.length,
      agents: agents.length,
      jobs: jobIds.length,
      inputTokens: dayEvents.reduce((a, e) => a + e.inputTokens, 0),
      outputTokens: dayEvents.reduce((a, e) => a + e.outputTokens, 0),
      totalTokens: dayEvents.reduce((a, e) => a + e.inputTokens + e.outputTokens, 0),
      usd: totalUsd,
      budgetUsd: totalBudget,
      usageRatio: totalBudget > 0 ? Math.round((totalUsd / totalBudget) * 10_000) / 10_000 : totalUsd > 0 ? 999 : 0,
    },
    byAgent,
    byJob,
    byModel,
    alerts,
    fallbackRules: byAgent.map((a) => a.fallback),
    killSwitch: { active: kills.length > 0, maxEventsPerJob: policy.maxEventsPerJob, killedJobs: kills },
  };
}

export function budgetWarningAt80(usd: number, budgetUsd: number, ratio = 0.8): boolean {
  return budgetUsd > 0 && usd >= budgetUsd * ratio;
}
