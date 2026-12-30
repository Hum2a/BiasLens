/**
 * Trying a new model or rule version on live stories before readers see it (PRJ-5715).
 *
 * shadow: runs beside the current version, only compared. canary: also used, for a share of new stories. full: used for
 * all of them. Work happens before the stories are built, so a version that misbehaves in a run is dropped in that same
 * run and none of its answers are published.
 */
import { TOPIC_CLASSIFIER_VERSION, TOPIC_PREVIOUS_VERSION, classifyTopicInput, topicInput, type PipelineItem, type TopicClassification, type TopicInput } from "@biaslens/core";
import { hashText64 } from "@biaslens/shared";
import type { Store } from "./store";

export const MODEL_ROLLOUT_VERSION = "model-rollout-v1";
export const MODEL_ROLLOUT_KEY = "model_rollout.topics";

export type RolloutStage = "off" | "shadow" | "canary" | "full";

export interface RolloutCandidate {
  id: string;
  version: string;
  description: string;
  /** Anything above 0 needs Humza's approval and is refused here. */
  usdPerStory: number;
  run(input: TopicInput): TopicClassification | Promise<TopicClassification>;
}

export const TOPIC_CANDIDATES: RolloutCandidate[] = [
  { id: TOPIC_PREVIOUS_VERSION, version: TOPIC_PREVIOUS_VERSION, description: "The rules used before topics-v3, for comparison.", usdPerStory: 0, run: (i) => classifyTopicInput(i, true) },
];

export interface RolloutReport {
  runId: string;
  at: string;
  stage: RolloutStage;
  candidate: string;
  current: string;
  /** Stories both versions answered. */
  compared: number;
  mainChanged: number;
  noTopic: { current: number; candidate: number };
  errors: number;
  /** Candidate time only. Cloudflare's clock stands still while code runs, so rules show 0 there and only calls to a model are timed. */
  ms: number;
  usd: number;
  /** Most common changes of main topic, such as "general > crime". */
  moves: { from: string; to: string; stories: number }[];
  examples: { title: string; url: string; from: string; to: string }[];
  /** Stories published with the candidate's answer. */
  applied: number;
  /** Why it was stopped, or null. */
  problem: string | null;
}

export interface RolloutState {
  stage: RolloutStage;
  candidate: string;
  /** Share of new stories, 1 to 100. */
  percent: number;
  since: string | null;
  by: string;
  reason: string;
  reports: RolloutReport[];
}

/** With nothing saved, the previous rules run in shadow, so there is always a live comparison. */
export const DEFAULT_ROLLOUT: RolloutState = { stage: "shadow", candidate: TOPIC_PREVIOUS_VERSION, percent: 50, since: null, by: "default", reason: "Keep the previous rules for comparison", reports: [] };

export const ROLLOUT_LIMITS = {
  reportsKept: 30,
  /** Stories tried in one run. */
  maxStories: 300,
  /** Time for one run, so a slow model cannot hold up the update. */
  maxMs: 10_000,
  /** Shares are not judged on fewer stories than this. */
  minToJudge: 20,
  maxErrorShare: 0.05,
  /** More stories without a topic than the current version, as a share. */
  maxNoTopicRise: 0.1,
  /** A canary may not change more main topics than the shadow run did, plus this. */
  maxChangeOverShadow: 0.15,
  toCanary: { compared: 200, runs: 2 },
  toFull: { compared: 100, runs: 2 },
} as const;

export async function loadRollout(store: Pick<Store, "getRuntimeSetting">): Promise<RolloutState> {
  const saved = (await store.getRuntimeSetting(MODEL_ROLLOUT_KEY)) as Partial<RolloutState> | undefined;
  return { ...DEFAULT_ROLLOUT, ...(saved ?? {}), reports: saved?.reports ?? [] };
}

/** Reports that still count: same candidate against the version that is live now. */
const comparable = (s: RolloutState, stage: RolloutStage) => s.reports.filter((r) => r.stage === stage && r.candidate === s.candidate && r.current === TOPIC_CLASSIFIER_VERSION && r.compared > 0);

/** Why this candidate may not move to the next stage yet, or null if it may. */
export function promotionBlock(s: RolloutState, to: "canary" | "full"): string | null {
  const from = to === "canary" ? "shadow" : "canary";
  const need = to === "canary" ? ROLLOUT_LIMITS.toCanary : ROLLOUT_LIMITS.toFull;
  const reports = comparable(s, from);
  const compared = reports.reduce((n, r) => n + r.compared, 0);
  if (reports.length < need.runs || compared < need.compared) return `Needs ${need.compared} stories over ${need.runs} ${from} runs. So far: ${compared} over ${reports.length}`;
  const last = reports.at(-1)!;
  return last.problem ? `The last ${from} run had a problem: ${last.problem}` : null;
}

function problemIn(r: RolloutReport, state: RolloutState): string | null {
  const tried = r.compared + r.errors;
  if (r.errors && (tried < ROLLOUT_LIMITS.minToJudge ? r.errors * 2 >= tried : r.errors / tried > ROLLOUT_LIMITS.maxErrorShare)) return `${r.errors} of ${tried} stories failed`;
  if (r.compared < ROLLOUT_LIMITS.minToJudge) return null;
  const rise = (r.noTopic.candidate - r.noTopic.current) / r.compared;
  // The previous rules are known to leave more stories without a topic. In shadow that is worth reporting, not stopping.
  if (rise > ROLLOUT_LIMITS.maxNoTopicRise) return `${r.noTopic.candidate} of ${r.compared} stories got no topic, against ${r.noTopic.current} now`;
  const shadow = comparable(state, "shadow");
  if (r.stage !== "shadow" && shadow.length) {
    const before = shadow.reduce((n, x) => n + x.mainChanged, 0) / shadow.reduce((n, x) => n + x.compared, 0);
    if (r.mainChanged / r.compared > before + ROLLOUT_LIMITS.maxChangeOverShadow) return `${Math.round((r.mainChanged / r.compared) * 100)}% of main topics changed, against ${Math.round(before * 100)}% in shadow`;
  }
  return null;
}

/** 0 to 99, always the same for one story and candidate, so an edited story stays on the same side. */
const bucket = (candidate: string, url: string) => parseInt(hashText64(`${candidate}|${url}`).slice(0, 8), 16) % 100;

export interface RolloutRun {
  topicsFor?: (input: TopicInput) => TopicClassification | undefined;
  report: RolloutReport | null;
  /** Set when the candidate was in use and has just been stopped. */
  stopped: string | null;
}

/** Never throws: if anything here fails, the update goes on with the current version. */
export async function tryCandidate(opts: { store: Pick<Store, "getRuntimeSetting" | "saveRuntimeSetting">; items: PipelineItem[]; knownUrls: ReadonlySet<string>; runId: string; now: Date; candidates?: RolloutCandidate[]; clock?: () => number }): Promise<RolloutRun> {
  const none: RolloutRun = { report: null, stopped: null };
  try {
    const state = await loadRollout(opts.store);
    const candidate = (opts.candidates ?? TOPIC_CANDIDATES).find((c) => c.id === state.candidate);
    if (state.stage === "off" || !candidate || candidate.usdPerStory > 0) return none;
    const share = state.stage === "full" ? 100 : state.percent;
    const inputs = new Map<string, TopicInput>();
    for (const it of opts.items) {
      const input = topicInput(it);
      // A story already stored was compared when it arrived. In use, it keeps the version it has unless the outlet edits it.
      if (input && (state.stage !== "shadow" || !opts.knownUrls.has(input.url)) && bucket(candidate.id, input.url) < share) inputs.set(input.url, input);
    }
    const clock = opts.clock ?? Date.now;
    const start = clock();
    const answers = new Map<string, TopicClassification>();
    const moves = new Map<string, number>();
    const r: RolloutReport = { runId: opts.runId, at: opts.now.toISOString(), stage: state.stage, candidate: candidate.id, current: TOPIC_CLASSIFIER_VERSION, compared: 0, mainChanged: 0, noTopic: { current: 0, candidate: 0 }, errors: 0, ms: 0, usd: 0, moves: [], examples: [], applied: 0, problem: null };
    for (const input of [...inputs.values()].slice(0, ROLLOUT_LIMITS.maxStories)) {
      const left = ROLLOUT_LIMITS.maxMs - (clock() - start);
      if (left <= 0) break;
      let answer: TopicClassification;
      try {
        answer = await withTimeout(candidate.run(input), left);
        if (!answer?.labels?.[0]?.topic) throw new Error("no answer");
      } catch {
        r.errors++;
        continue;
      }
      answers.set(input.url, answer);
      const from = classifyTopicInput(input).labels[0]!.topic;
      const to = answer.labels[0]!.topic;
      r.compared++;
      if (from === "general") r.noTopic.current++;
      if (to === "general") r.noTopic.candidate++;
      if (from === to) continue;
      r.mainChanged++;
      const move = `${from}|${to}`;
      moves.set(move, (moves.get(move) ?? 0) + 1);
      if (r.examples.length < 5) r.examples.push({ title: input.title.slice(0, 160), url: input.url, from, to });
    }
    if (!r.compared && !r.errors) return none;
    r.ms = Math.round(clock() - start);
    r.moves = [...moves].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([m, stories]) => ({ from: m.split("|")[0]!, to: m.split("|")[1]!, stories }));
    r.problem = problemIn(r, state);
    const inUse = state.stage === "canary" || state.stage === "full";
    const stopped = inUse && r.problem ? r.problem : null;
    if (inUse && !stopped) r.applied = answers.size;
    // Read again, so a change an admin made during the run is not undone.
    const now = await loadRollout(opts.store);
    const same = now.stage === state.stage && now.candidate === state.candidate;
    const reports = [...now.reports, r].slice(-ROLLOUT_LIMITS.reportsKept);
    const next: RolloutState = stopped && same ? { ...now, stage: "off", since: r.at, by: "automatic", reason: stopped, reports } : { ...now, reports };
    await opts.store.saveRuntimeSetting(MODEL_ROLLOUT_KEY, next, "ingestion", r.at);
    return { report: r, stopped, ...(inUse && !stopped && same ? { topicsFor: (i: TopicInput) => answers.get(i.url) } : {}) };
  } catch (err) {
    console.error(JSON.stringify({ event: "model_rollout_error", errorName: (err as Error)?.name ?? "Error" }));
    return none;
  }
}

async function withTimeout<T>(work: T | Promise<T>, ms: number): Promise<T> {
  if (!(work instanceof Promise)) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}
