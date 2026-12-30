/** Trying new ranking weights on readers, in random time slots, with an automatic stop (PRJ-6209). */
import { RANKING_EXPERIMENT_VERSION, armAt, experimentResult, sha256Hex, type ExperimentArm, type FairnessReadout } from "@biaslens/core";
import type { RankingExperimentPlan } from "@biaslens/shared";
import type { Store } from "./store";

export const RANKING_EXPERIMENT_KEY = "ranking_experiment";
/** Other copies of the Worker may show the trial order for this long after it is stopped. */
export const EXPERIMENT_CACHE_MS = 60_000;
const PAST_KEPT = 20;

export interface SlotReadout extends FairnessReadout {
  slot: number;
  /** What readers were given. */
  arm: ExperimentArm;
  at: string;
}

export interface RankingExperiment {
  plan: RankingExperimentPlan;
  /** Fingerprint of the plan. Fixed when registered, so the goal cannot be changed once results are in. */
  planHash: string;
  stage: "registered" | "running" | "stopped";
  registeredAt: string;
  registeredBy: string;
  startedAt: string | null;
  endsAt: string | null;
  fairnessReview: string | null;
  stoppedAt: string | null;
  stoppedWhy: string | null;
  readouts: SlotReadout[];
}

export interface ExperimentState {
  now: RankingExperiment | null;
  past: Record<string, unknown>[];
}

const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;

export function registerPlan(plan: RankingExperimentPlan, by: string, at: string): RankingExperiment {
  return { plan, planHash: sha256Hex(JSON.stringify([RANKING_EXPERIMENT_VERSION, at, sorted(plan)])), stage: "registered", registeredAt: at, registeredBy: by, startedAt: null, endsAt: null, fairnessReview: null, stoppedAt: null, stoppedWhy: null, readouts: [] };
}

export async function loadExperiment(store: Pick<Store, "getRuntimeSetting">): Promise<ExperimentState> {
  const saved = (await store.getRuntimeSetting(RANKING_EXPERIMENT_KEY)) as Partial<ExperimentState> | undefined;
  return { now: saved?.now ?? null, past: saved?.past ?? [] };
}

export interface ActiveExperiment {
  planHash: string;
  name: string;
  preset: RankingExperimentPlan["preset"];
  slot: number;
  arm: ExperimentArm;
}

/** Null unless one is running and its time is not up. */
export function activeExperiment(e: RankingExperiment | null, now: Date): ActiveExperiment | null {
  if (e?.stage !== "running" || !e.startedAt || !e.endsAt || now.toISOString() >= e.endsAt) return null;
  return { planHash: e.planHash, name: e.plan.name, preset: e.plan.preset, ...armAt(e.planHash, e.startedAt, e.plan.slotHours, now) };
}

export function experimentView(e: RankingExperiment, now: Date) {
  const active = activeExperiment(e, now);
  const { readouts, ...rest } = e;
  const last = readouts.at(-1);
  return {
    ...rest,
    stage: e.stage === "running" && !active ? "finished" : e.stage,
    showing: active?.arm ?? "current",
    result: experimentResult(readouts, e.plan.minimumSampleSize ?? 30),
    lastReadout: last ?? null,
    slots: readouts.map((r) => ({ slot: r.slot, at: r.at, arm: r.arm, outlets: { current: r.current.effectiveOutlets, trial: r.trial.effectiveOutlets }, breaches: r.breaches })),
    notMeasured: ["cluster_comprehension", "correction_rate", "ctr"],
  };
}

/** Ended trials keep their plan and result, without every slot. */
export function archive(state: ExperimentState, now: Date): Record<string, unknown>[] {
  if (!state.now) return state.past;
  const { slots: _slots, ...summary } = experimentView(state.now, now);
  return [summary, ...state.past].slice(0, PAST_KEPT);
}
