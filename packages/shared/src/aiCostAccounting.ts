/**
 * Per-article and per-cluster AI cost accounting with daily budgets, alerts,
 * cache savings, cost-per-ranked-story and provider usage reconciliation (PRJ-5712).
 * Policy: v1 default $0 paid AI spend; any spend requires explicit approval/cap.
 */
import { estimateCostUsd, priceForModel } from "./agentCost";
import { resolveAiSpendPolicy } from "./spend";

export const AI_COST_ACCOUNTING_VERSION = "ai-cost-accounting-v1";
export const AI_COST_RECONCILE_TOLERANCE_RATIO = 0.05;
export const AI_COST_RECONCILE_TOLERANCE_USD = 0.01;

export interface AiCostEvent {
  version: string;
  eventId: string;
  day: string; // UTC YYYY-MM-DD
  occurredAt: string;
  task: string;
  provider: string;
  model: string;
  storyId: string | null;
  clusterId: string | null;
  inputTokens: number;
  outputTokens: number;
  calls: number;
  cacheHit: boolean;
  usd: number;
  savedUsd: number;
  registryEntryId: string | null;
  promptVersion: string | null;
  meta?: Record<string, unknown>;
}

export interface AiCostPolicy {
  version: string;
  paidAiAllowed: boolean;
  dailyBudgetUsd: number;
  warningRatio: number;
  degradeMode: "deterministic_core_ranking";
  budgetReason: string;
}

export function resolveAiCostPolicy(env: Record<string, string | undefined> = {}): AiCostPolicy {
  const spend = resolveAiSpendPolicy(env);
  const warnRaw = Number(env.AI_COST_WARNING_RATIO ?? 0.8);
  const warningRatio = Number.isFinite(warnRaw) ? Math.max(0.1, Math.min(0.99, warnRaw)) : 0.8;
  return {
    version: AI_COST_ACCOUNTING_VERSION,
    paidAiAllowed: spend.paidAiAllowed,
    dailyBudgetUsd: spend.paidAiAllowed ? spend.capUsdPerDay : 0,
    warningRatio,
    degradeMode: "deterministic_core_ranking",
    budgetReason: spend.reason,
  };
}

export interface AiCostEventInput {
  eventId?: string;
  occurredAt?: string;
  task: string;
  provider?: string;
  model: string;
  storyId?: string | null;
  clusterId?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  calls?: number;
  cacheHit?: boolean;
  savedUsd?: number;
  usd?: number;
  registryEntryId?: string | null;
  promptVersion?: string | null;
  meta?: Record<string, unknown>;
}

/** Build a normalized cost event. Cache hits cost $0 and record theoretical model cost as savedUsd. */
export function createAiCostEvent(input: AiCostEventInput, now: Date = new Date()): AiCostEvent {
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : now;
  if (!Number.isFinite(occurredAt.getTime())) throw new Error("Invalid occurredAt timestamp");
  const atIso = occurredAt.toISOString();
  const model = String(input.model ?? "").trim();
  if (!model) throw new Error("model is required");
  const task = String(input.task ?? "").trim();
  if (!task) throw new Error("task is required");
  const inputTokens = Math.max(0, Math.floor(Number(input.inputTokens ?? 0) || 0));
  const outputTokens = Math.max(0, Math.floor(Number(input.outputTokens ?? 0) || 0));
  const calls = Math.max(1, Math.floor(Number(input.calls ?? 1) || 1));
  const pricing = priceForModel(model);
  const provider = String(input.provider ?? pricing.provider);
  const theoretical = estimateCostUsd({ model, inputTokens, outputTokens });
  const cacheHit = input.cacheHit === true;
  const usd = cacheHit ? 0 : maxRound(input.usd !== undefined && Number.isFinite(Number(input.usd)) ? Number(input.usd) : theoretical);
  const savedUsd = cacheHit ? maxRound(input.savedUsd !== undefined && Number.isFinite(Number(input.savedUsd)) ? Number(input.savedUsd) : theoretical) : 0;
  const material = `${task}|${provider}|${model}|${input.storyId ?? ""}|${input.clusterId ?? ""}|${atIso}|${cacheHit}|${usd}|${savedUsd}|${inputTokens}|${outputTokens}`;
  return {
    version: AI_COST_ACCOUNTING_VERSION,
    eventId: input.eventId?.trim() || `aic_${hash16(material)}`,
    day: atIso.slice(0, 10),
    occurredAt: atIso,
    task,
    provider,
    model,
    storyId: input.storyId?.trim() || null,
    clusterId: input.clusterId?.trim() || null,
    inputTokens,
    outputTokens,
    calls,
    cacheHit,
    usd,
    savedUsd,
    registryEntryId: input.registryEntryId?.trim() || null,
    promptVersion: input.promptVersion?.trim() || null,
    ...(input.meta ? { meta: input.meta } : {}),
  };
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}
function maxRound(n: number): number {
  return round6(Math.max(0, n));
}
function hash16(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export interface AiCostAggregate {
  key: string;
  calls: number;
  cacheHits: number;
  inputTokens: number;
  outputTokens: number;
  usd: number;
  savedUsd: number;
  rankedStories: number;
  costPerRankedStoryUsd: number | null;
}

export interface AiCostAlert {
  code: "ai_budget_warning" | "ai_budget_breached" | "ai_cache_savings" | "provider_usage_variance";
  severity: "info" | "warning" | "critical";
  message: string;
  value: number;
  threshold: number;
}

export interface AiCostDashboard {
  version: string;
  generatedAt: string;
  day: string;
  policy: AiCostPolicy;
  totals: { events: number; calls: number; cacheHits: number; inputTokens: number; outputTokens: number; usd: number; savedUsd: number; rankedStories: number; costPerRankedStoryUsd: number | null; cacheHitRate: number };
  byTask: AiCostAggregate[];
  byProvider: AiCostAggregate[];
  byStory: AiCostAggregate[];
  byCluster: AiCostAggregate[];
  alerts: AiCostAlert[];
  status: "ok" | "warning" | "breached";
  degraded: boolean;
  degradeMode: "deterministic_core_ranking" | null;
  degradedFlags: string[];
  provenance: { version: string; rule: string; inputs: { eventCount: number; day: string; rankedStoryIds?: string[] } };
  notes: string[];
}

function aggregate(events: AiCostEvent[], keyOf: (e: AiCostEvent) => string | null): AiCostAggregate[] {
  const map = new Map<string, { calls: number; cacheHits: number; inputTokens: number; outputTokens: number; usd: number; savedUsd: number; stories: Set<string> }>();
  for (const e of events) {
    const key = keyOf(e);
    if (!key) continue;
    const cur = map.get(key) ?? { calls: 0, cacheHits: 0, inputTokens: 0, outputTokens: 0, usd: 0, savedUsd: 0, stories: new Set<string>() };
    cur.calls += e.calls;
    cur.cacheHits += e.cacheHit ? 1 : 0;
    cur.inputTokens += e.inputTokens;
    cur.outputTokens += e.outputTokens;
    cur.usd += e.usd;
    cur.savedUsd += e.savedUsd;
    if (e.storyId) cur.stories.add(e.storyId);
    map.set(key, cur);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, v]) => {
      const rankedStories = v.stories.size;
      return {
        key,
        calls: v.calls,
        cacheHits: v.cacheHits,
        inputTokens: v.inputTokens,
        outputTokens: v.outputTokens,
        usd: round6(v.usd),
        savedUsd: round6(v.savedUsd),
        rankedStories,
        costPerRankedStoryUsd: rankedStories > 0 ? round6(v.usd / rankedStories) : null,
      };
    });
}

/** Build daily cost dashboard with per-task/provider/story/cluster accounting, alerts and degradation on breach. */
export function buildAiCostDashboard(input: {
  events: AiCostEvent[];
  now?: Date;
  day?: string;
  env?: Record<string, string | undefined>;
  rankedStoryIds?: string[];
  providerUsageUsd?: Record<string, number>;
}): AiCostDashboard {
  const now = input.now ?? new Date();
  const day = input.day ?? now.toISOString().slice(0, 10);
  const policy = resolveAiCostPolicy(input.env ?? {});
  const byId = new Map<string, AiCostEvent>();
  for (const e of input.events) if (e.day === day && !byId.has(e.eventId)) byId.set(e.eventId, e);
  const events = [...byId.values()].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.eventId.localeCompare(b.eventId));
  const usd = round6(events.reduce((s, e) => s + e.usd, 0));
  const savedUsd = round6(events.reduce((s, e) => s + e.savedUsd, 0));
  const calls = events.reduce((s, e) => s + e.calls, 0);
  const cacheHits = events.filter((e) => e.cacheHit).length;
  const rankedSet = new Set<string>(input.rankedStoryIds?.length ? input.rankedStoryIds : events.map((e) => e.storyId).filter((x): x is string => Boolean(x)));
  const rankedStories = rankedSet.size;
  const alerts: AiCostAlert[] = [];
  let status: AiCostDashboard["status"] = "ok";
  if (policy.dailyBudgetUsd > 0 && usd >= policy.dailyBudgetUsd) {
    status = "breached";
    alerts.push({ code: "ai_budget_breached", severity: "critical", message: `AI spend $${usd} reached/exceeded daily budget $${policy.dailyBudgetUsd}; switching to ${policy.degradeMode}.`, value: usd, threshold: policy.dailyBudgetUsd });
  } else if (policy.dailyBudgetUsd > 0 && usd >= policy.dailyBudgetUsd * policy.warningRatio) {
    status = "warning";
    alerts.push({ code: "ai_budget_warning", severity: "warning", message: `AI spend $${usd} is ${Math.round((usd / policy.dailyBudgetUsd) * 100)}% of daily budget $${policy.dailyBudgetUsd}.`, value: usd, threshold: round6(policy.dailyBudgetUsd * policy.warningRatio) });
  } else if (!policy.paidAiAllowed && usd > 0) {
    status = "breached";
    alerts.push({ code: "ai_budget_breached", severity: "critical", message: `Paid AI spend $${usd} recorded while $0 spend policy is active; switching to ${policy.degradeMode}.`, value: usd, threshold: 0 });
  }
  if (savedUsd > 0) alerts.push({ code: "ai_cache_savings", severity: "info", message: `Cache hits saved $${savedUsd} across ${cacheHits} hit(s).`, value: savedUsd, threshold: 0 });
  const byProvider = aggregate(events, (e) => e.provider);
  if (input.providerUsageUsd) {
    const rec = reconcileProviderUsage(events, input.providerUsageUsd);
    if (!rec.reconciled) {
      alerts.push({ code: "provider_usage_variance", severity: "warning", message: `Provider usage variance $${rec.varianceUsd} (${rec.variancePct}%) exceeds tolerance.`, value: Math.abs(rec.varianceUsd), threshold: rec.toleranceUsd });
      if (status === "ok") status = "warning";
    }
  }
  const degraded = status === "breached";
  const totalCostPerStory = rankedStories > 0 ? round6(usd / rankedStories) : null;
  return {
    version: AI_COST_ACCOUNTING_VERSION,
    generatedAt: now.toISOString(),
    day,
    policy,
    totals: { events: events.length, calls, cacheHits, inputTokens: events.reduce((s, e) => s + e.inputTokens, 0), outputTokens: events.reduce((s, e) => s + e.outputTokens, 0), usd, savedUsd, rankedStories, costPerRankedStoryUsd: totalCostPerStory, cacheHitRate: events.length ? Math.round((cacheHits / events.length) * 10000) / 10000 : 0 },
    byTask: aggregate(events, (e) => e.task),
    byProvider,
    byStory: aggregate(events, (e) => e.storyId),
    byCluster: aggregate(events, (e) => e.clusterId),
    alerts,
    status,
    degraded,
    degradeMode: degraded ? policy.degradeMode : null,
    degradedFlags: degraded ? [`ai_budget_breached:${day}`, `degrade:${policy.degradeMode}`] : status === "warning" ? [`ai_budget_warning:${day}`] : [],
    provenance: { version: AI_COST_ACCOUNTING_VERSION, rule: "dedupe by eventId; daily UTC window; estimateCostUsd pricing for cache saved; aggregate per task/provider/story/cluster; no blended ranking score", inputs: { eventCount: events.length, day, ...(input.rankedStoryIds?.length ? { rankedStoryIds: input.rankedStoryIds } : {}) } },
    notes: [
      "Cache hits cost $0 and record theoretical model cost as savedUsd.",
      "Budget breach degrades to deterministic headline-only ranking rather than allowing silent overspend.",
      "v1 default policy is $0 paid AI spend unless explicitly approved with a positive cap.",
    ],
  };
}

export interface ProviderReconciliation {
  version: string;
  reconciled: boolean;
  ledgerUsd: number;
  providerUsd: number;
  varianceUsd: number;
  variancePct: number;
  toleranceUsd: number;
  toleranceRatio: number;
  perProvider: { provider: string; ledgerUsd: number; providerUsd: number; varianceUsd: number; variancePct: number; reconciled: boolean }[];
}

/** Reconcile ledger totals with provider-reported usage within absolute+relative tolerance. */
export function reconcileProviderUsage(events: AiCostEvent[], providerUsageUsd: Record<string, number>, opts: { toleranceRatio?: number; toleranceUsd?: number } = {}): ProviderReconciliation {
  const toleranceRatio = opts.toleranceRatio ?? AI_COST_RECONCILE_TOLERANCE_RATIO;
  const toleranceUsd = opts.toleranceUsd ?? AI_COST_RECONCILE_TOLERANCE_USD;
  const providers = [...new Set([...events.map((e) => e.provider), ...Object.keys(providerUsageUsd)])].sort();
  const perProvider = providers.map((provider) => {
    const ledgerUsd = round6(events.filter((e) => e.provider === provider).reduce((s, e) => s + e.usd, 0));
    const providerUsd = round6(Math.max(0, Number(providerUsageUsd[provider] ?? 0) || 0));
    const varianceUsd = round6(Math.abs(ledgerUsd - providerUsd));
    const base = Math.max(ledgerUsd, providerUsd);
    const variancePct = base > 0 ? Math.round((varianceUsd / base) * 10000) / 100 : 0;
    const tol = Math.max(toleranceUsd, base * toleranceRatio);
    return { provider, ledgerUsd, providerUsd, varianceUsd, variancePct, reconciled: varianceUsd <= tol + 1e-9 };
  });
  const ledgerUsd = round6(events.reduce((s, e) => s + e.usd, 0));
  const providerUsd = round6(Object.values(providerUsageUsd).reduce((s, v) => s + (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0), 0));
  const varianceUsd = round6(Math.abs(ledgerUsd - providerUsd));
  const base = Math.max(ledgerUsd, providerUsd);
  const variancePct = base > 0 ? Math.round((varianceUsd / base) * 10000) / 100 : 0;
  return {
    version: AI_COST_ACCOUNTING_VERSION,
    reconciled: perProvider.every((p) => p.reconciled),
    ledgerUsd,
    providerUsd,
    varianceUsd,
    variancePct,
    toleranceUsd,
    toleranceRatio,
    perProvider,
  };
}
