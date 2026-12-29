/** LLM provider outage runbook helpers: deterministic fallback ranking and stale unlabelled AI content handling (PRJ-6214). */
export const LLM_FALLBACK_VERSION = "llm-outage-fallback-v1";
export const LLM_FALLBACK_MODE = "deterministic_core_ranking" as const;
export const STALE_AI_CONTENT_POLICY = "hide_unlabelled_stale_ai_content" as const;

export interface LlmFallbackPolicy {
  version: string;
  paidAiEnabledV1: boolean;
  defaultMode: typeof LLM_FALLBACK_MODE;
  agentDependencyAllowed: false;
  outageAlertMinutes: number;
  providerFallbackOrder: string[];
  staleContentPolicy: typeof STALE_AI_CONTENT_POLICY;
  recoveryRequiresFreshLabel: boolean;
}

export function resolveLlmFallbackPolicy(env: Record<string, string | undefined> = {}): LlmFallbackPolicy {
  const raw = Number(env.LLM_OUTAGE_ALERT_MINUTES ?? "");
  const outageAlertMinutes = Number.isFinite(raw) && raw >= 1 && raw <= 120 ? Math.floor(raw) : 10;
  return {
    version: LLM_FALLBACK_VERSION,
    paidAiEnabledV1: false, // v1 has no paid LLM dependency by policy ($0 spend, deterministic scoring)
    defaultMode: LLM_FALLBACK_MODE,
    agentDependencyAllowed: false,
    outageAlertMinutes,
    providerFallbackOrder: ["cache", "deterministic_core_ranking", "stale_while_revalidate"],
    staleContentPolicy: STALE_AI_CONTENT_POLICY,
    recoveryRequiresFreshLabel: true,
  };
}

export interface StaleAiItem {
  id: string;
  label?: string | null;
  generatedAt?: string | null;
  aiGenerated?: boolean;
}

export interface LlmOutageAssessment {
  version: string;
  mode: "normal" | "fallback";
  paidAiEnabledV1: false;
  providerOutage: boolean;
  fallbackRanking: typeof LLM_FALLBACK_MODE;
  servesCoreFeedWithoutAgents: true;
  staleContent: { action: typeof STALE_AI_CONTENT_POLICY; hiddenIds: string[]; keptLabelledIds: string[] };
  banners: { type: "ai_provider_outage" | "stale_ai_content_hidden"; severity: "info" | "warning"; message: string }[];
  actions: { serveCoreFeed: boolean; disableNonEssentialAi: boolean; requireFreshLabelOnRecovery: boolean; alertWithinMinutes: number };
  policy: LlmFallbackPolicy;
}

/** Assess provider outage mode; deterministic core feed always serves without agents, unlabelled stale AI items are hidden. */
export function assessLlmOutage(
  input: { providerOutage?: boolean; staleAiItems?: StaleAiItem[]; now?: Date } = {},
  env: Record<string, string | undefined> = {},
): LlmOutageAssessment {
  const policy = resolveLlmFallbackPolicy(env);
  const outage = Boolean(input.providerOutage);
  const stale = input.staleAiItems ?? [];
  const hiddenIds: string[] = [];
  const keptLabelledIds: string[] = [];
  for (const it of stale) {
    const labelled = Boolean(it.label && it.label.trim().length >= 3);
    // Any stale AI item without an explicit label is hidden rather than shown as unlabelled AI content.
    if (labelled) keptLabelledIds.push(it.id);
    else hiddenIds.push(it.id);
  }
  const banners: LlmOutageAssessment["banners"] = [];
  if (outage) {
    banners.push({
      type: "ai_provider_outage",
      severity: "warning",
      message: "AI provider outage: BiasLens is serving deterministic core ranking and cached headlines without agent tools.",
    });
  }
  if (hiddenIds.length > 0) {
    banners.push({
      type: "stale_ai_content_hidden",
      severity: "info",
      message: `${hiddenIds.length} stale unlabelled AI item(s) hidden; deterministic headlines remain available.`,
    });
  }
  return {
    version: LLM_FALLBACK_VERSION,
    mode: outage ? "fallback" : "normal",
    paidAiEnabledV1: false,
    providerOutage: outage,
    fallbackRanking: LLM_FALLBACK_MODE,
    servesCoreFeedWithoutAgents: true,
    staleContent: { action: STALE_AI_CONTENT_POLICY, hiddenIds, keptLabelledIds },
    banners,
    actions: {
      serveCoreFeed: true,
      disableNonEssentialAi: outage,
      requireFreshLabelOnRecovery: policy.recoveryRequiresFreshLabel,
      alertWithinMinutes: policy.outageAlertMinutes,
    },
    policy,
  };
}

export interface LlmOutageDrillResult {
  version: string;
  passed: boolean;
  outage: boolean;
  coreFeedItems: number;
  servedWithoutAgents: boolean;
  hiddenStaleAiIds: string[];
  unlabelledStaleVisible: boolean;
  checks: { coreFeedServed: boolean; noAgentDependency: boolean; staleUnlabelledHidden: boolean };
  caveat: string;
}

/** Drill: simulate provider outage and verify core feed serves without agents and no unlabelled stale AI content surfaces. */
export function runLlmOutageDrill(input: { coreHeadlines: string[]; staleAiItems: StaleAiItem[] }): LlmOutageDrillResult {
  const assessment = assessLlmOutage({ providerOutage: true, staleAiItems: input.staleAiItems });
  const coreFeedItems = input.coreHeadlines.filter((h) => typeof h === "string" && h.trim().length > 0).length;
  const hiddenSet = new Set(assessment.staleContent.hiddenIds);
  const unlabelledStaleVisible = input.staleAiItems.some((it) => !(it.label && it.label.trim().length >= 3) && !hiddenSet.has(it.id));
  const checks = {
    coreFeedServed: coreFeedItems > 0 && assessment.actions.serveCoreFeed,
    noAgentDependency: assessment.servesCoreFeedWithoutAgents && assessment.policy.agentDependencyAllowed === false,
    staleUnlabelledHidden: !unlabelledStaleVisible,
  };
  return {
    version: LLM_FALLBACK_VERSION,
    passed: checks.coreFeedServed && checks.noAgentDependency && checks.staleUnlabelledHidden,
    outage: assessment.providerOutage,
    coreFeedItems,
    servedWithoutAgents: assessment.servesCoreFeedWithoutAgents,
    hiddenStaleAiIds: assessment.staleContent.hiddenIds,
    unlabelledStaleVisible,
    checks,
    caveat: "v1 has no paid LLM dependency; deterministic scoring/ranking is always the primary path. Drill verifies fallback behaviour and stale AI label withholding.",
  };
}
