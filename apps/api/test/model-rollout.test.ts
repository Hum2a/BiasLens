import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";
import { TOPIC_CLASSIFIER_VERSION, classifyTopicInput, type TopicClassification, type TopicInput } from "@biaslens/core";
import { SafeFetcher } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { makeApiKeyRecord } from "../src/auth";
import { runIngestion } from "../src/ingest";
import { DEFAULT_ROLLOUT, MODEL_ROLLOUT_KEY, loadRollout, promotionBlock, tryCandidate, type RolloutCandidate, type RolloutReport, type RolloutState } from "../src/model-rollout";
import { MemoryStore } from "../src/store";

const NOW = new Date("2026-12-28T12:30:00Z");
const feed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const registry = { ...SOURCE_REGISTRY_SEED, feeds: [feed] } as SourceRegistry;
const titles = Array.from({ length: 60 }, (_, i) => `Parliament votes on housing bill number ${i + 1}`);
const rss = (list: string[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${list.map((t, i) => `<item><title>${t}</title><link>https://www.bbc.co.uk/news/articles/t${i}</link><pubDate>Mon, 28 Dec 2026 11:00:00 GMT</pubDate></item>`).join("")}</channel></rss>`;
const label = (topic: string): TopicClassification => ({ version: "trial", taxonomyVersion: "t", labels: [{ topic, score: 1, confidence: 0.9, matchedTerms: [], subtopics: [] }], multiLabel: false });
const candidate = (run: RolloutCandidate["run"], extra: Partial<RolloutCandidate> = {}): RolloutCandidate => ({ id: "trial", version: "trial", description: "test", usdPerStory: 0, run, ...extra });
/** The current answer, marked so a test can see who gave it. */
const same = (i: TopicInput): TopicClassification => ({ ...classifyTopicInput(i), version: "trial" });

const report = (extra: Partial<RolloutReport> = {}): RolloutReport => ({ runId: "r", at: NOW.toISOString(), stage: "shadow", candidate: "trial", current: TOPIC_CLASSIFIER_VERSION, compared: 150, mainChanged: 0, noTopic: { current: 0, candidate: 0 }, errors: 0, ms: 0, usd: 0, moves: [], examples: [], applied: 0, problem: null, ...extra });

async function ingest(state: Partial<RolloutState> | null, c: RolloutCandidate, store = new MemoryStore(), at = NOW) {
  if (state) await store.saveRuntimeSetting(MODEL_ROLLOUT_KEY, { ...DEFAULT_ROLLOUT, candidate: "trial", ...state });
  const fetcher = new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: 0,
    fetchImpl: async (url: string) => (url.endsWith("/robots.txt") ? new Response("User-agent: *\nAllow: /\n", { status: 200, headers: { "content-type": "text/plain" } }) : new Response(rss(titles), { status: 200, headers: { "content-type": "application/rss+xml" } })),
  });
  const summary = await runIngestion({ store, registry, env: {}, now: () => at, fetcher, forceAll: true, topicCandidates: [c] });
  const stories = await store.listStories();
  return { store, summary, stories, byTrial: stories.filter((s) => s.topicLabels?.version === "trial").length, state: await loadRollout(store) };
}

describe("trying a model version on live stories (PRJ-5715)", () => {
  it("shadow compares and publishes nothing from the candidate", async () => {
    const r = await ingest({ stage: "shadow", percent: 100 }, candidate(() => label("sport")));
    expect(r.stories).toHaveLength(60);
    expect(r.byTrial).toBe(0);
    expect(r.state.reports).toHaveLength(1);
    expect(r.state.reports[0]).toMatchObject({ stage: "shadow", compared: 60, mainChanged: 60, applied: 0, usd: 0, moves: [{ from: "politics", to: "sport", stories: 60 }] });
    expect(r.state.reports[0]!.examples).toHaveLength(5);
  });

  it("canary uses it for its share of stories only, and the same ones each time", async () => {
    const a = await ingest({ stage: "canary", percent: 30 }, candidate(same));
    const b = await ingest({ stage: "canary", percent: 30 }, candidate(same));
    expect(a.byTrial).toBeGreaterThan(5);
    expect(a.byTrial).toBeLessThan(35);
    expect(a.state.reports[0]!.applied).toBe(a.byTrial);
    const ids = (x: typeof a) => x.stories.filter((s) => s.topicLabels?.version === "trial").map((s) => s.canonicalUrl).sort();
    expect(ids(b)).toEqual(ids(a));
  });

  it.each([
    ["it fails", () => { throw new Error("down"); }, "60 of 60 stories failed"],
    ["it finds no topic", () => label("general"), "60 of 60 stories got no topic, against 0 now"],
    ["it changes far more than in shadow", () => label("sport"), "100% of main topics changed, against 0% in shadow"],
  ])("practice failure: when %s, the version is dropped in the same update and no story is lost", async (_n, run, why) => {
    const r = await ingest({ stage: "canary", percent: 100, reports: [report()] }, candidate(run as RolloutCandidate["run"]));
    expect(r.stories).toHaveLength(60);
    expect(r.byTrial).toBe(0);
    expect(r.stories.every((s) => s.topics[0] === "politics")).toBe(true);
    expect(r.summary.modelStopped).toBe(why);
    expect(r.state).toMatchObject({ stage: "off", by: "automatic", reason: why });
    const next = await ingest(null, candidate(same), r.store, new Date(NOW.getTime() + 3600_000));
    expect(next.state.reports).toHaveLength(2);
    expect(next.summary.modelStopped).toBeUndefined();
  });

  it("a slow model cannot hold up the update", async () => {
    const store = new MemoryStore();
    await store.saveRuntimeSetting(MODEL_ROLLOUT_KEY, { ...DEFAULT_ROLLOUT, candidate: "trial", stage: "shadow", percent: 100 });
    let t = 0;
    let calls = 0;
    const items = titles.map((title, i) => ({ item: { title, url: `https://www.bbc.co.uk/news/articles/t${i}` }, feed })) as never;
    const r = await tryCandidate({ store, items, knownUrls: new Set(), runId: "r", now: NOW, clock: () => t, candidates: [candidate((i) => { calls++; t += 4000; return same(i); })] });
    expect(calls).toBe(3);
    expect(r.report).toMatchObject({ compared: 3, ms: 12_000 });
  });

  it("never runs a version that costs money, and a broken settings store does not stop the update", async () => {
    let calls = 0;
    const paid = await ingest({ stage: "full" }, candidate((i) => { calls++; return same(i); }, { usdPerStory: 0.001 }));
    expect([calls, paid.byTrial, paid.stories.length]).toEqual([0, 0, 60]);
    class Broken extends MemoryStore {
      override async getRuntimeSetting(): Promise<unknown> { throw new Error("no database"); }
    }
    const store = new Broken();
    const r = await tryCandidate({ store, items: [], knownUrls: new Set(), runId: "r", now: NOW });
    expect(r).toEqual({ report: null, stopped: null });
  });

  it("needs enough good shadow runs before canary, and canary runs before full", () => {
    const s = (reports: RolloutReport[]): RolloutState => ({ ...DEFAULT_ROLLOUT, candidate: "trial", reports });
    expect(promotionBlock(s([]), "canary")).toMatch(/So far: 0 over 0/);
    expect(promotionBlock(s([report({ compared: 500 })]), "canary")).toMatch(/over 1/);
    expect(promotionBlock(s([report(), report()]), "canary")).toBeNull();
    expect(promotionBlock(s([report(), report({ problem: "x" })]), "canary")).toMatch(/had a problem: x/);
    expect(promotionBlock(s([report({ current: "topics-v1" }), report({ current: "topics-v1" })]), "canary")).toMatch(/So far: 0/);
    expect(promotionBlock(s([report(), report()]), "full")).toMatch(/canary runs/);
  });

  it("only admins can see or change it, and changes are recorded", async () => {
    const store = new MemoryStore();
    const keys = { admin: ["bl_live", "admin", "rollout", "0001"].join("_"), reader: ["bl_live", "reader", "rollout", "0002"].join("_") };
    await store.saveApiKey((await makeApiKeyRecord({ agent: "ops", scopes: ["admin"], key: keys.admin })).record);
    await store.saveApiKey((await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: keys.reader })).record);
    const app = createApp({ store, registry, now: () => NOW, env: { RATE_LIMIT_DISABLED: "1" } } as never);
    const call = async (key: string | null, body?: unknown) => {
      const r = await app.request("/api/v1/admin/model-rollout", { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: (await r.json()) as any };
    };
    expect((await call(null)).status).toBe(401);
    expect((await call(keys.reader)).status).toBe(403);
    expect((await call(keys.reader, { stage: "off", reason: "not allowed" })).status).toBe(403);
    expect((await call(keys.admin)).body).toMatchObject({ stage: "shadow", current: TOPIC_CLASSIFIER_VERSION, candidate: "topics-v2" });
    expect((await call(keys.admin, { stage: "canary", reason: "too early" })).status).toBe(409);
    expect((await call(keys.admin, { stage: "off" })).status).toBe(400);
    expect((await call(keys.admin, { stage: "shadow", candidate: "nope", reason: "unknown one" })).status).toBe(400);
    expect((await call(keys.admin, { stage: "off", reason: "stop comparing" })).body).toMatchObject({ stage: "off", by: "ops" });
    expect((await store.listAuditEvents(10, { action: "model_rollout.changed" }))[0]).toMatchObject({ actor: "ops", meta: { from: "shadow", to: "off" } });
  });
});
