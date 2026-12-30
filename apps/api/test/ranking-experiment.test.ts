import { describe, expect, it } from "vitest";
import { armAt, compareExposure, experimentResult, runPipeline, type ExposureShares } from "@biaslens/core";
import { PRESETS, RankingExperimentPlanSchema, SOURCE_REGISTRY_SEED, defaultExperimentTemplate } from "@biaslens/shared";
import { createApp } from "../src/app";
import { makeApiKeyRecord } from "../src/auth";
import { EXPERIMENT_CACHE_MS } from "../src/ranking-experiment";
import type { RankingSnapshot } from "../src/ranking-snapshot";
import { MemoryStore, type RankingStore } from "../src/store";

const NOW = "2026-12-28T12:00:00.000Z";
const { minimumSampleSize: _m, ...template } = defaultExperimentTemplate();
const plan = (over: Record<string, unknown> = {}) => ({ ...template, name: "more-variety", hypothesis: "A little more weight on variety widens the spread of outlets.", primaryMetric: "source_diversity", preset: "breaking", weights: { ...PRESETS.breaking.weights, diversity: 0.1 }, slotHours: 8, ...over });

/** Made-up words that are never repeated, so no two headlines look like the same event. */
const word = (n: number) => Array.from({ length: 4 }, (_, i) => "bdfgklmnprstvz"[(n * 5 + i * 3 + Math.floor(n / 14 ** i)) % 14] + "aeiou"[Math.floor(n / 5 ** i) % 5]).join("");

/** Forty unrelated stories from eight outlets, newest first. `newest` puts one outlet at the top of a freshness order. */
async function setup(newest?: string) {
  let now = new Date(NOW);
  const outlets = ["bbc-news", "guardian", "independent", "evening-standard", "al-jazeera", "the-hindu", "indian-express", "npr"].map((id) => SOURCE_REGISTRY_SEED.feeds.find((f) => f.sourceId === id)).filter((f) => f !== undefined);
  const items = Array.from({ length: 40 }, (_, i) => {
    const feed = newest && i < 14 ? outlets.find((f) => f.sourceId === newest)! : outlets[i % outlets.length];
    return { feed, publisher: SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === feed.sourceId), item: { url: `https://example.com/${i}`, title: [0, 1, 2, 3, 4].map((k) => word(i * 5 + k)).join(" "), excerpt: "", publishedAt: new Date(now.getTime() - i * 20 * 60_000).toISOString(), categories: [] } };
  });
  const { stories, clusters } = runPipeline(items as never, { now, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
  const key = (n: string) => ["bl_live", n, "experiment", "test"].join("_");
  const admin = await makeApiKeyRecord({ agent: "admin", scopes: ["admin", "stories:read"], key: key("exp1") });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: key("exp2") });
  const store = new MemoryStore({ stories, clusters, apiKeys: [admin.record, reader.record] });
  const saved: RankingSnapshot[] = [];
  const rankings: RankingStore = {
    readVersion: async () => "v1",
    get: async (preset, stateKey, since) => saved.filter((s) => s.preset === preset && s.stateKey === stateKey && s.createdAt >= since).at(-1) ?? null,
    save: async (s) => void saved.push(...s),
    runs: async () => saved,
  };
  Object.assign(store, { rankings });
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => now, apiKeys: [admin.record, reader.record] });
  const call = async (method: string, path: string, body?: unknown, k: string | null = key("exp1")) => {
    const res = await app.request(path, { method, headers: { "content-type": "application/json", ...(k ? { authorization: `Bearer ${k}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json()) as any };
  };
  const trial = (body?: unknown, k?: string | null) => call(body ? "POST" : "GET", "/api/v1/admin/experiments/ranking", body, k);
  const rank = async (preset = "breaking") => (await call("POST", "/api/v1/rank", { preset, limit: 60 }, null)).json;
  return { store, trial, rank, readerKey: key("exp2"), later: (h: number) => { now = new Date(now.getTime() + h * 3600_000); } };
}
const review = "Read the shares for lean, topic and outlet. All are within limits.";

const shares = (over: Partial<ExposureShares> = {}): ExposureShares => ({ items: 60, lean: { left: 0.3, centre: 0.4, right: 0.2, unknown: 0.1 }, extremeLean: 0, topOutlet: { sourceId: "a", share: 0.2 }, effectiveOutlets: 8, topics: { politics: 0.5, sport: 0.5 }, risky: 0, ...over });

describe("fairness readout (PRJ-6209)", () => {
  const limits = defaultExperimentTemplate().guardrails;

  it("names every slice that moves too far, in either direction", () => {
    expect(compareExposure(shares(), shares(), limits).breaches).toEqual([]);
    const codes = (t: Partial<ExposureShares>) => compareExposure(shares(), shares(t), limits).breaches.map((b) => b.split(":")[0]);
    expect(codes({ lean: { left: 0.2, centre: 0.4, right: 0.3, unknown: 0.1 } })).toEqual(["lean_shift", "lean_shift"]);
    expect(codes({ extremeLean: 0.06 })).toEqual(["extreme_lean"]);
    expect(codes({ topics: { politics: 0.7, sport: 0.3 } })).toEqual(["topic_shift", "topic_shift"]);
    expect(codes({ risky: 0.03 })).toEqual(["risky_stories"]);
    expect(codes({ topOutlet: { sourceId: "a", share: 0.5 } })).toEqual(["one_outlet", "one_outlet_rise"]);
    expect(codes({ items: 5 })).toEqual(["too_few_stories"]);
  });

  it("gives both orders the same time, in an order chance decides", () => {
    const arms = Array.from({ length: 400 }, (_, i) => armAt("a".repeat(64), NOW, 8, new Date(Date.parse(NOW) + i * 8 * 3600_000)).arm);
    expect(arms.filter((a) => a === "trial")).toHaveLength(200);
    const trialFirst = arms.filter((a, i) => i % 2 === 0 && a === "trial").length;
    expect(trialFirst).toBeGreaterThan(75);
    expect(trialFirst).toBeLessThan(125);
  });

  it("calls a result only with enough slots and a clear split", () => {
    const r = (d: number) => ({ current: shares(), trial: shares({ effectiveOutlets: 8 + d }) });
    expect(experimentResult(Array(10).fill(r(1)), 30).verdict).toBe("too_early");
    expect(experimentResult(Array(30).fill(r(1)), 30)).toMatchObject({ verdict: "more_varied", better: 30, medianDifference: 1 });
    expect(experimentResult(Array(30).fill(r(-1)), 30).verdict).toBe("less_varied");
    expect(experimentResult([...Array(16).fill(r(1)), ...Array(14).fill(r(-1))], 30)).toMatchObject({ verdict: "no_clear_difference", pValue: 0.856 });
    expect(experimentResult(Array(30).fill(r(0)), 30)).toMatchObject({ verdict: "no_clear_difference", same: 30 });
  });

  it("refuses a plan without fairness limits, with loose ones, or aimed at clicks", () => {
    expect(RankingExperimentPlanSchema.safeParse(plan()).success).toBe(true);
    const { fairnessSlices, ...rest } = template.guardrails;
    expect(RankingExperimentPlanSchema.safeParse(plan({ guardrails: rest })).success).toBe(false);
    expect(RankingExperimentPlanSchema.safeParse(plan({ guardrails: { ...rest, fairnessSlices: { ...fairnessSlices, maxLeanShift: 0.5 } } })).success).toBe(false);
    expect(RankingExperimentPlanSchema.safeParse(plan({ primaryMetric: "ctr" })).success).toBe(false);
  });
});

describe("a ranking trial (PRJ-6209)", () => {
  it("runs a fixed plan in slots, records each slot once, says so to readers, and ends by itself", async () => {
    const { trial, rank, later, store } = await setup();
    const registered = await trial({ step: "register", plan: plan() });
    expect(registered.status).toBe(200);
    expect(registered.json.readout.breaches).toEqual([]);
    expect((await rank()).experiment).toBeUndefined();
    const { planHash } = registered.json.experiment;
    expect((await trial({ step: "start", planHash: "0".repeat(64), fairnessReview: review })).status).toBe(409);
    expect((await trial({ step: "start", planHash })).status).toBe(400);
    expect((await trial({ step: "start", planHash, fairnessReview: review })).json.experiment.stage).toBe("running");
    expect((await trial({ step: "register", plan: plan() })).status).toBe(409);

    const seen = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const r = await rank();
      seen.add(r.experiment.arm);
      expect(r.weights.diversity).toBe(r.experiment.arm === "trial" ? 0.1 : 0.05);
      expect((await rank()).rankingKey).toBe(r.rankingKey);
      expect((await rank("balanced")).experiment).toBeUndefined();
      later(8);
    }
    expect([...seen].sort()).toEqual(["current", "trial"]);
    const mid = (await trial()).json.experiment;
    expect(mid.slots).toHaveLength(4);
    expect(mid.result.verdict).toBe("too_early");
    expect(mid.planHash).toBe(planHash);

    later(14 * 24);
    expect((await rank()).experiment).toBeUndefined();
    expect((await trial()).json.experiment).toMatchObject({ stage: "finished", showing: "current" });
    expect((await trial({ step: "start", planHash, fairnessReview: review })).status).toBe(409);
    const next = await trial({ step: "register", plan: plan({ name: "second" }) });
    expect(next.json.past[0]).toMatchObject({ planHash, stage: "finished" });
    expect((await store.listAuditEvents(50)).filter((e) => e.action.startsWith("ranking_experiment.")).map((e) => e.action).sort()).toEqual(["ranking_experiment.registered", "ranking_experiment.registered", "ranking_experiment.started"]);
  });

  it("does not start a plan that breaks a limit", async () => {
    const { trial, rank } = await setup("bbc-news");
    const { json } = await trial({ step: "register", plan: plan({ preset: "wholesome", weights: { freshness: 1 } }) });
    expect(json.readout.breaches.length).toBeGreaterThan(0);
    const start = await trial({ step: "start", planHash: json.experiment.planHash, fairnessReview: review });
    expect(start.status).toBe(409);
    expect(start.json.code).toBe("EXPERIMENT_GUARDRAIL");
    expect((await rank("wholesome")).experiment).toBeUndefined();
  });

  it("stops itself before readers see an order that breaks a limit", async () => {
    const { trial, rank, store, later } = await setup();
    const { json } = await trial({ step: "register", plan: plan() });
    await trial({ step: "start", planHash: json.experiment.planHash, fairnessReview: review });
    const today = (await rank("breaking")).weights;
    // The news changes: now the same plan would put one outlet on top of everything.
    const state = (await store.getRuntimeSetting("ranking_experiment")) as any;
    state.now.plan.guardrails.sourceDiversity.maxTopOutletShare = 0;
    later(8);
    const after = await rank();
    expect(after.experiment).toBeUndefined();
    expect(after.weights).toEqual({ ...today, diversity: 0.05, freshness: 0.6, virality: 0.35 });
    const e = (await trial()).json.experiment;
    expect(e).toMatchObject({ stage: "stopped", showing: "current" });
    expect(e.stoppedWhy).toContain("one_outlet");
  });

  it("can be stopped by an admin at once, and by nobody else", async () => {
    const { trial, rank, readerKey } = await setup();
    const { json } = await trial({ step: "register", plan: plan() });
    await trial({ step: "start", planHash: json.experiment.planHash, fairnessReview: review });
    expect((await trial({ step: "stop", reason: "Changed our minds" }, readerKey)).status).toBe(403);
    expect((await trial(undefined, null)).status).toBe(401);
    expect((await trial({ step: "stop", reason: "Changed our minds" })).json.experiment.stage).toBe("stopped");
    expect((await rank()).experiment).toBeUndefined();
    expect(EXPERIMENT_CACHE_MS).toBeLessThanOrEqual(60_000);
  });

  it("falls back to the current order if the trial cannot be read", async () => {
    const { trial, rank, store } = await setup();
    const { json } = await trial({ step: "register", plan: plan() });
    await trial({ step: "start", planHash: json.experiment.planHash, fairnessReview: review });
    store.getRuntimeSetting = async () => { throw new Error("down"); };
    const r = await rank();
    expect(r.items.length).toBeGreaterThan(20);
    expect(r.experiment).toBeUndefined();
    expect(r.weights.diversity).toBe(0.05);
  });
});
