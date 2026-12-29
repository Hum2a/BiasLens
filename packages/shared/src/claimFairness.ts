/**
 * Optional claim fairness weighting: round-robin / anti-starvation for competing agents
 * (PRJ-5877). Deterministic, config-toggleable; disabled by default for backwards compatibility.
 */

export const CLAIM_FAIRNESS_VERSION = "claim-fairness-v1";

export interface ClaimFairnessPolicy {
  version: string;
  enabled: boolean;
  windowHours: number;
  tolerance: number; // max relative spread (max-min)/avg allowed in simulation
  penaltyWeight: number; // score adjustment applied to over-represented agents
  roundRobin: boolean;
}

export function resolveClaimFairnessPolicy(env: Record<string, string | undefined> = {}): ClaimFairnessPolicy {
  const num = (key: string, fallback: number, min: number, max: number) => {
    const raw = env[key];
    if (raw === undefined || raw === "") return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    version: CLAIM_FAIRNESS_VERSION,
    enabled: env.CLAIM_FAIRNESS_ENABLED === "true",
    windowHours: Math.floor(num("CLAIM_FAIRNESS_WINDOW_HOURS", 24, 1, 168)),
    tolerance: num("CLAIM_FAIRNESS_TOLERANCE", 0.25, 0.01, 1),
    penaltyWeight: num("CLAIM_FAIRNESS_PENALTY_WEIGHT", 15, 0, 50),
    roundRobin: env.CLAIM_FAIRNESS_ROUND_ROBIN !== "false",
  };
}

export interface ClaimFairnessHistoryItem {
  agent: string;
  at: string;
  storyId?: string | null;
  clusterId?: string | null;
}

export interface ClaimFairnessAssessment {
  version: string;
  enabled: boolean;
  agent: string;
  windowHours: number;
  totalWindowPicks: number;
  picksByAgent: Record<string, number>;
  desiredPicks: number;
  deltaFromDesired: number;
  overrepresented: boolean;
  fairnessKey: number;
  scoreAdjustment: number;
  nextPreferredAgent: string | null;
  reasons: string[];
  policy: ClaimFairnessPolicy;
}

/** Assess one agent's recent pick share and fairness score adjustment (0 adjustment when disabled). */
export function assessClaimFairness(input: {
  agent: string;
  candidates: string[];
  history: ClaimFairnessHistoryItem[];
  now?: Date;
  policy?: ClaimFairnessPolicy;
}): ClaimFairnessAssessment {
  const now = input.now ?? new Date();
  const policy = input.policy ?? resolveClaimFairnessPolicy();
  const cutoff = now.getTime() - policy.windowHours * 3600_000;
  const recent = input.history.filter((h) => {
    const t = Date.parse(h.at);
    return Number.isFinite(t) && t >= cutoff && t <= now.getTime();
  });
  const picksByAgent: Record<string, number> = {};
  for (const c of input.candidates) picksByAgent[c] = 0;
  for (const h of recent) picksByAgent[h.agent] = (picksByAgent[h.agent] ?? 0) + 1;
  const total = recent.length;
  const agents = [...new Set([...input.candidates, ...Object.keys(picksByAgent), input.agent].filter(Boolean))];
  const agentCount = Math.max(1, agents.length);
  const desired = total / agentCount;
  const mine = picksByAgent[input.agent] ?? 0;
  const delta = Math.round((mine - desired) * 100) / 100;
  const overrepresented = mine > desired && total > 0;
  const ratioOver = desired > 0 ? Math.max(0, (mine - desired) / desired) : mine > 0 ? 1 : 0;
  const rawAdj = policy.enabled ? -Math.round(Math.min(1, ratioOver) * policy.penaltyWeight * 100) / 100 : 0;
  const scoreAdjustment = rawAdj === 0 ? 0 : rawAdj;
  const sorted = agents.slice().sort((a, b) => (picksByAgent[a] ?? 0) - (picksByAgent[b] ?? 0) || a.localeCompare(b));
  const nextPreferred = policy.enabled && policy.roundRobin ? (sorted.find((a) => a !== input.agent && (picksByAgent[a] ?? 0) < mine) ?? sorted[0] ?? null) : null;
  const reasons: string[] = [];
  if (!policy.enabled) reasons.push("fairness_disabled");
  else if (overrepresented) reasons.push(`agent_picked_${mine}_vs_desired_${Math.round(desired * 100) / 100}`);
  else reasons.push("within_fair_share");
  return {
    version: CLAIM_FAIRNESS_VERSION,
    enabled: policy.enabled,
    agent: input.agent,
    windowHours: policy.windowHours,
    totalWindowPicks: total,
    picksByAgent,
    desiredPicks: Math.round(desired * 100) / 100,
    deltaFromDesired: delta,
    overrepresented,
    fairnessKey: scoreAdjustment,
    scoreAdjustment,
    nextPreferredAgent: nextPreferred,
    reasons,
    policy,
  };
}

export interface ClaimFairnessSimulationResult {
  version: string;
  generatedAt: string;
  policy: ClaimFairnessPolicy;
  agents: string[];
  stories: string[];
  picks: { order: number; agent: string; storyId: string; at: string }[];
  picksByAgent: Record<string, number>;
  minPicks: number;
  maxPicks: number;
  spread: number;
  relativeSpread: number;
  tolerance: number;
  withinTolerance: boolean;
  fairnessApplied: boolean;
}

/** Simulate a day of picks across competing agents; fairness spreads top picks within tolerance. */
export function simulateClaimFairnessDay(input: {
  agents: string[];
  storyIds: string[];
  totalPicks: number;
  now?: Date;
  policy?: ClaimFairnessPolicy;
}): ClaimFairnessSimulationResult {
  const now = input.now ?? new Date();
  const policy = input.policy ?? resolveClaimFairnessPolicy();
  const agents = [...new Set(input.agents)].sort();
  if (!agents.length || !input.storyIds.length) throw new Error("agents and storyIds are required");
  const picks: ClaimFairnessSimulationResult["picks"] = [];
  const picksByAgent: Record<string, number> = Object.fromEntries(agents.map((a) => [a, 0]));
  const lastPickAt = new Map<string, number>();
  const history: ClaimFairnessHistoryItem[] = [];
  let storyCursor = 0;
  for (let i = 0; i < input.totalPicks; i++) {
    const at = new Date(now.getTime() + i * 5 * 60_000);
    let chosen: string;
    if (policy.enabled) {
      // Contestants request a pick in order; fairness favours the agent with fewest picks (round-robin).
      const scores = agents.map((a) => {
        const count = picksByAgent[a] + (policy.roundRobin ? 0 : assessClaimFairness({ agent: a, candidates: agents, history, now: at, policy }).scoreAdjustment);
        const last = lastPickAt.get(a) ?? -Infinity;
        return { agent: a, count, last };
      });
      scores.sort((x, y) => x.count - y.count || (x.last - y.last) || x.agent.localeCompare(y.agent));
      chosen = scores[0].agent;
    } else {
      // Without fairness the same first agent wins every request (fastest agent starvation scenario).
      chosen = agents[0];
    }
    const storyId = input.storyIds[storyCursor % input.storyIds.length];
    storyCursor++;
    picksByAgent[chosen]++;
    lastPickAt.set(chosen, at.getTime());
    history.push({ agent: chosen, at: at.toISOString(), storyId });
    picks.push({ order: i + 1, agent: chosen, storyId, at: at.toISOString() });
  }
  const counts = Object.values(picksByAgent);
  const minPicks = Math.min(...counts);
  const maxPicks = Math.max(...counts);
  const avg = counts.reduce((s, n) => s + n, 0) / counts.length;
  const relativeSpread = avg > 0 ? Math.round(((maxPicks - minPicks) / avg) * 10000) / 10000 : 0;
  return {
    version: CLAIM_FAIRNESS_VERSION,
    generatedAt: now.toISOString(),
    policy,
    agents,
    stories: input.storyIds.slice(0, Math.max(1, input.totalPicks)),
    picks,
    picksByAgent,
    minPicks,
    maxPicks,
    spread: maxPicks - minPicks,
    relativeSpread,
    tolerance: policy.tolerance,
    withinTolerance: !policy.enabled || relativeSpread <= policy.tolerance,
    fairnessApplied: policy.enabled,
  };
}
