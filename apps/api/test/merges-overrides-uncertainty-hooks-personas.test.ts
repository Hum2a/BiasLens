import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  IntervalSchema,
  OVERRIDE_TARGET_TYPES,
  SOURCE_REGISTRY_SEED,
  ScoreObjectSchema,
  StorySchema,
  UncertaintySchema,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import {
  applyOverrides,
  auditUkRelevanceSkew,
  classifyTopicsDetailed,
  computePersonas,
  identifyUkCalendarHooks,
  normalizeArticle,
  rankClusters,
  runPipeline,
  scoreStory,
} from "@biaslens/core";
import { parseFeedXml } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixtureJson = (p: string) => JSON.parse(readFileSync(path.join(root, "fixtures", p), "utf8"));
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;

function rawFixtures(): { item: FeedItem; feed: Feed; publisher: Publisher }[] {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return raw;
}
function fixturePipeline() {
  return runPipeline(rawFixtures(), { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

async function harness(store: MemoryStore, now: Date = NOW, env: Record<string, string> = {}) {
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read", "stories:claim"], key: "bl_live_admin_moup_secret_01" });
  const reader = await makeApiKeyRecord({ agent: "reader-moup", scopes: ["stories:read"], key: "bl_live_reader_moup_secret_02" });
  await store.saveApiKey(admin.record);
  await store.saveApiKey(reader.record);
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1", ...env }, now: () => now, apiKeys: [admin.record, reader.record] });
  const req = async (method: string, p: string, o: { key?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (o.key) headers.Authorization = `Bearer ${o.key}`;
    let body: string | undefined;
    if (o.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(o.body);
    }
    const res = await app.request(p, { method, headers, body });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  };
  return { req, keys: { admin: admin.plaintext!, reader: reader.plaintext! } };
}

function storyFor(title: string, confidence: number): { story: Story; storyId: string } {
  const s = normalizeArticle(
    {
      item: { title, url: `https://www.bbc.co.uk/news/${encodeURIComponent(title.slice(0, 20))}`, excerpt: "Report on the council budget.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: title, author: "Staff", categories: ["Politics"], language: "en" },
      feed: bbcFeed,
      publisher: bbcPub,
    },
    { now: NOW },
  )! as Story;
  const scores = scoreStory({ title: s.title, excerpt: s.excerpt, sourceId: s.sourceId, publishedAt: s.publishedAt, fetchedAt: s.fetchedAt, topics: s.topics, language: s.language }, NOW);
  scores.bias.confidence = confidence;
  scores.virality.confidence = confidence;
  scores.memeability.confidence = confidence;
  scores.freshness.confidence = confidence;
  scores.risk.confidence = confidence;
  s.scores = scores;
  return { story: s, storyId: s.id };
}

function clusterFor(id: string, story: Story, scores: StoryCluster["scores"]): StoryCluster {
  return {
    id,
    representativeHeadline: story.title,
    representativeArticleId: story.id,
    articleIds: [story.id],
    sourceIds: [story.sourceId],
    firstSeenAt: "2026-12-28T11:00:00.000Z",
    lastSeenAt: "2026-12-28T11:00:00.000Z",
    topics: story.topics,
    bias: { median: story.scores?.bias.score ?? 0, min: story.scores?.bias.score ?? 0, max: story.scores?.bias.score ?? 0, spread: 0, bySource: {} },
    scores,
    lifecycle: "settled",
    confidence: 0.8,
    summary: `Summary: ${story.title}`,
  };
}

describe("Confidence intervals and uncertainty propagation into ranking (PRJ-5733)", () => {
  it("publishes the contract doc and rejects malformed scores via schema validation", () => {
    const doc = readFileSync(path.join(root, "docs/architecture/UNCERTAINTY.md"), "utf8");
    expect(doc).toContain("uncertainty-v1");
    expect(doc).toContain("low <= point <= high");
    expect(doc).toContain("Worked examples");
    expect(doc).toContain("rankLow");
    expect(doc).toContain("rankHigh");
    expect(doc).toContain("margin");
    // Malformed intervals rejected
    expect(IntervalSchema.safeParse({ point: 80, low: 70, high: 75, confidence: 0.8, method: "x" }).success).toBe(false);
    expect(IntervalSchema.safeParse({ point: 60, low: 70, high: 80, confidence: 0.8, method: "x" }).success).toBe(false);
    expect(IntervalSchema.safeParse({ point: 75, low: 70, high: 80, confidence: 1.4, method: "x" }).success).toBe(false);
    expect(IntervalSchema.safeParse({ point: 75, low: 70, high: 80, confidence: 0.8 }).success).toBe(false);
    expect(IntervalSchema.safeParse({ point: 75, low: 70, high: 80, confidence: 0.8, method: "x" }).success).toBe(true);
    const validInterval = { point: 75, low: 70, high: 80, confidence: 0.8, method: "x" };
    expect(UncertaintySchema.safeParse({ version: "uncertainty-v1", bias: validInterval, virality: validInterval, memeability: validInterval, freshness: validInterval, risk: validInterval }).success).toBe(true);
    expect(UncertaintySchema.safeParse({ version: "uncertainty-v1", bias: { ...validInterval, high: 60 }, virality: validInterval, memeability: validInterval, freshness: validInterval, risk: validInterval }).success).toBe(false);
    // ScoreObjectSchema rejects malformed nested uncertainty
    const pipeline = fixturePipeline();
    const scores = pipeline.stories.find((s) => s.scores)!.scores!;
    expect(ScoreObjectSchema.safeParse(scores).success).toBe(true);
    const bad = { ...scores, uncertainty: { ...scores.uncertainty!, bias: { point: 200, low: -100, high: 100, confidence: 0.5, method: "bad" } } };
    expect(ScoreObjectSchema.safeParse(bad).success).toBe(false);
  });

  it("attaches intervals to every score, reproduces worked-example rankings and exposes uncertainty in ranking API/feed/brief", async () => {
    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      const u = s.scores!.uncertainty!;
      expect(u.version).toBe("uncertainty-v1");
      for (const key of ["bias", "virality", "memeability", "freshness", "risk"] as const) {
        const iv = u[key];
        expect(iv.low).toBeLessThanOrEqual(iv.point);
        expect(iv.point).toBeLessThanOrEqual(iv.high);
        expect(iv.confidence).toBeGreaterThanOrEqual(0);
        expect(iv.confidence).toBeLessThanOrEqual(1);
        const min = key === "bias" ? -100 : 0;
        expect(iv.low).toBeGreaterThanOrEqual(min);
        expect(iv.high).toBeLessThanOrEqual(100);
      }
    }
    // Worked example 1: high-confidence well-separated items -> exact ranks
    const hiA = storyFor("Alpha high confidence separation", 0.95);
    const hiB = storyFor("Beta high confidence separation", 0.95);
    const clA = clusterFor("cl_hi_a", hiA.story, { virality: 10, memeability: 10, freshness: 95, risk: 5, diversity: 10 });
    const clB = clusterFor("cl_hi_b", hiB.story, { virality: 10, memeability: 10, freshness: 10, risk: 5, diversity: 10 });
    const rankedHi = rankClusters({
      clusters: [clA, clB],
      storiesById: new Map([[hiA.story.id, hiA.story], [hiB.story.id, hiB.story]]),
      preset: "balanced",
      now: NOW,
      sourceNameBySource: { "bbc-news": "BBC News" },
      trustTierBySource: { "bbc-news": 1 },
    });
    expect(rankedHi.items[0].uncertainty!.rankLow).toBe(1);
    expect(rankedHi.items[0].uncertainty!.rankHigh).toBe(1);
    expect(rankedHi.items[1].uncertainty!.rankLow).toBe(2);
    expect(rankedHi.items[1].uncertainty!.rankHigh).toBe(2);
    expect(rankedHi.items[0].uncertainty!.composite.method).toContain("averageConfidence");
    // Worked example 2: low-confidence close items -> overlapping rank ranges while point order stays stable
    const loA = storyFor("Alpha low confidence close", 0.35);
    const loB = storyFor("Beta low confidence close", 0.35);
    const clLA = clusterFor("cl_lo_a", loA.story, { virality: 30, memeability: 30, freshness: 52, risk: 10, diversity: 30 });
    const clLB = clusterFor("cl_lo_b", loB.story, { virality: 30, memeability: 30, freshness: 48, risk: 10, diversity: 30 });
    const rankedLo = rankClusters({
      clusters: [clLA, clLB],
      storiesById: new Map([[loA.story.id, loA.story], [loB.story.id, loB.story]]),
      preset: "balanced",
      now: NOW,
      sourceNameBySource: { "bbc-news": "BBC News" },
      trustTierBySource: { "bbc-news": 1 },
    });
    expect(rankedLo.items[0].composite).toBeGreaterThan(rankedLo.items[1].composite);
    expect(rankedLo.items[0].uncertainty!.rankLow).toBe(1);
    expect(rankedLo.items[0].uncertainty!.rankHigh).toBe(2);
    expect(rankedLo.items[1].uncertainty!.rankLow).toBe(1);
    expect(rankedLo.items[1].uncertainty!.rankHigh).toBe(2);

    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const rank = await req("POST", "/api/v1/rank", { body: { preset: "balanced", limit: 5 } });
    expect(rank.status).toBe(200);
    expect(rank.json.items[0].uncertainty.version).toBe("uncertainty-v1");
    expect(rank.json.items[0].uncertainty.rankLow).toBeLessThanOrEqual(rank.json.items[0].uncertainty.rankHigh);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].uncertainty.composite.point).toBeDefined();
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.uncertainty.bias.low).toBeLessThanOrEqual(brief.json.brief.uncertainty.bias.point);
    expect(brief.json.brief.uncertainty.bias.point).toBeLessThanOrEqual(brief.json.brief.uncertainty.bias.high);
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.scores.uncertainty.risk.point).toBeGreaterThanOrEqual(0);
  });
});

describe("UK calendar hooks: bank holidays, exams, football, weather, transport (PRJ-5796)", () => {
  it("identifies calendar hooks with categories and evidence and keeps UK relevance skew within tolerance", () => {
    const cases: { title: string; excerpt: string; expected: string[]; term: string }[] = [
      { title: "May bank holiday rail strike to hit bank holiday traffic", excerpt: "Travellers warned of disruption.", expected: ["bank_holidays", "transport"], term: "bank holiday" },
      { title: "GCSE results day: students collect exam results", excerpt: "Schools publish guidance.", expected: ["exams"], term: "gcse" },
      { title: "Premier League boxing day fixtures headline football schedule", excerpt: "Fans await the festive matches.", expected: ["football", "bank_holidays"], term: "premier league" },
      { title: "Met Office weather warning as storm brings flood warning", excerpt: "Coastal areas warned.", expected: ["weather"], term: "met office" },
      { title: "Tube strike and rail disruption expected across London", excerpt: "Commuters advised to plan ahead.", expected: ["transport"], term: "tube strike" },
    ];
    for (const c of cases) {
      const res = identifyUkCalendarHooks(c.title, c.excerpt);
      expect(res.version).toBe("uk-calendar-v1");
      expect(res.score).toBeGreaterThan(0);
      for (const cat of c.expected) expect(res.categories, c.title).toContain(cat);
      const hooks = res.hooks.map((h) => h.term);
      expect(hooks).toContain(c.term);
      for (const h of res.hooks) {
        expect(h.category.length).toBeGreaterThan(0);
        expect(h.label.length).toBeGreaterThan(0);
        expect(h.weight).toBeGreaterThan(0);
        expect("dateHint" in h).toBe(true);
      }
      expect(new Set(res.categories).size).toBe(res.categories.length);
    }
    const none = identifyUkCalendarHooks("Council publishes annual road maintenance budget", "Spending plans published.");
    expect(none.hooks).toEqual([]);
    expect(none.score).toBe(0);

    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      expect(s.ukCalendarHooks?.version).toBe("uk-calendar-v1");
      expect(Array.isArray(s.ukCalendarHooks?.hooks)).toBe(true);
      expect(s.ukRelevance?.evidence).toBeTruthy(); // UK score with evidence on every headline
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    // London/England skew audit on balanced corpus
    const audit = auditUkRelevanceSkew([
      { title: "London mayor announces transport plan" },
      { title: "England councils publish school plans" },
      { title: "Scotland ministers announce bank holiday plan" },
      { title: "Wales government publishes health plan" },
      { title: "Westminster MPs debate NHS budget on exam results day" },
      { title: "UK government announces weather warning rules" },
    ]);
    expect(audit.symmetryOk).toBe(true);
    expect(audit.withinTolerance).toBe(true);
    expect(audit.londonOnlyShare).toBeLessThanOrEqual(0.4);
  });

  it("exposes ukCalendarHooks in full dossier, feed and full brief", async () => {
    const pipeline = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.ukCalendarHooks.version).toBe("uk-calendar-v1");
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].ukCalendarHooks.version).toBe("uk-calendar-v1");
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.ukCalendarHooks.version).toBe("uk-calendar-v1");
  });
});

describe("Relatability personas + absurdity rubric and combination rule (PRJ-5758)", () => {
  it("emits persona tags, absurdity/relatability subscales with verified evidence spans and documented combination", () => {
    const doc = readFileSync(path.join(root, "docs/legal/RELATABILITY_PERSONAS.md"), "utf8");
    expect(doc).toContain("personas-v1");
    expect(doc).toContain("commuter");
    expect(doc).toContain("renter");
    expect(doc).toContain("worker");
    expect(doc).toContain("fan");
    expect(doc).toContain("parent");
    expect(doc).toContain("student");
    expect(doc).toContain("memeabilityContribution = clamp(round(0.6 * relatability + 0.4 * absurdity)");
    const data = fixtureJson("evals/personas-eval.json") as { cases: { id: string; title: string; excerpt: string; topPersona: string | null; absurdityHigh: boolean }[] };
    for (const c of data.cases) {
      const p = computePersonas(c.title, c.excerpt);
      expect(p.version).toBe("personas-v1");
      expect(p.topPersona, c.id).toBe(c.topPersona);
      expect(p.absurdity.score >= 40, `${c.id} absurdity`).toBe(c.absurdityHigh);
      const tags = p.personas.filter((x) => x.score >= 15).slice(0, 3).map((x) => x.persona);
      expect(p.tags).toEqual(tags);
      if (c.topPersona) expect(p.tags).toContain(c.topPersona);
      // Evidence spans verify against source text
      for (const ev of [...p.personas.flatMap((x) => x.evidence), ...p.absurdity.evidence, ...p.relatability.evidence]) {
        const fieldText = ev.field === "headline" ? c.title : c.excerpt;
        expect(fieldText.slice(ev.start, ev.end), `${c.id} ${ev.term}`).toBe(ev.text);
        expect(ev.text.toLowerCase()).toBe(ev.term.toLowerCase());
      }
      // Combination rule reproduced exactly
      const sorted = [...p.personas].sort((a, b) => b.score - a.score);
      const expectedRel = Math.max(0, Math.min(100, Math.round(0.7 * (sorted[0]?.score ?? 0) + 0.15 * sorted.slice(1).reduce((n, x) => n + x.score, 0))));
      expect(p.relatability.score).toBe(expectedRel);
      const expectedContrib = Math.max(0, Math.min(100, Math.round(0.6 * expectedRel + 0.4 * p.absurdity.score)));
      expect(p.combination).toMatchObject({ version: "persona-combination-v1", absurdityWeight: 0.4, relatabilityWeight: 0.6, memeabilityContribution: expectedContrib });
      expect(p.combination.rule).toContain("0.6*relatability + 0.4*absurdity");
    }
    const p7 = computePersonas("Village elects cat as mayor after escaped goat steals the show", "A bizarre stunt involving a giant cheese and a raccoon delighted record crowds.");
    expect(p7.absurdity.band).toBe("high");
    expect(p7.absurdity.evidence.length).toBeGreaterThan(0);
  });

  it("attaches personas to every normalised story and exposes them in dossier, feed and full brief", async () => {
    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      expect(s.personas?.version).toBe("personas-v1");
      expect(s.personas?.combination.version).toBe("persona-combination-v1");
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.personas.tags.length).toBeGreaterThanOrEqual(0);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].personas.version).toBe("personas-v1");
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.personas.combination.memeabilityContribution).toBeGreaterThanOrEqual(0);
  });
});

describe("Editorial label overrides with audit and expiry (PRJ-5720)", () => {
  it("applies topics, biasLabel, cluster and verdict overrides, survives re-scoring/re-clustering and revokes", async () => {
    const pipeline = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req, keys } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const cluster = pipeline.clusters.find((c) => c.articleIds.includes(story.id))!;
    expect(OVERRIDE_TARGET_TYPES).toContain("verdict");

    // auth + validation
    expect((await req("POST", "/api/v1/admin/overrides", { body: { targetType: "topics", storyId: story.id, value: "x", reason: "why" } })).status).toBe(401);
    expect((await req("POST", "/api/v1/admin/overrides", { key: keys.reader, body: { targetType: "topics", storyId: story.id, value: "x", reason: "why" } })).status).toBe(403);
    const badCases = [
      { targetType: "nope", storyId: story.id, value: "x", reason: "why" },
      { targetType: "topics", value: "x", reason: "why" },
      { targetType: "topics", storyId: story.id, value: "x", reason: "" },
      { targetType: "topics", storyId: story.id, value: "", reason: "why" },
      { targetType: "biasLabel", storyId: story.id, value: "x", reason: "why", expiresAt: "2020-01-01T00:00:00Z" },
      { targetType: "verdict", storyId: story.id, value: "not_a_status", reason: "why" },
    ];
    for (const body of badCases) expect((await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body })).status, JSON.stringify(body)).toBe(400);
    expect((await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body: { targetType: "topics", storyId: "st_missing", value: "x", reason: "why" } })).status).toBe(404);

    const future = new Date(NOW.getTime() + 3600_000).toISOString();
    // 1) topics override
    const topicsOv = await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body: { targetType: "topics", storyId: story.id, value: "politics,weather", reason: "Editorial topic correction", expiresAt: future } });
    expect(topicsOv.status).toBe(201);
    expect(topicsOv.json).toMatchObject({ version: "overrides-v1", targetType: "topics", status: "active", author: "opencode", storyId: story.id });
    expect(topicsOv.json.overrideId).toMatch(/^ov_/);
    // 2) biasLabel override
    const biasOv = await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body: { targetType: "biasLabel", storyId: story.id, value: "Editorial neutral", reason: "Reviewed headline wording", expiresAt: future } });
    expect(biasOv.status).toBe(201);
    // 3) cluster label override
    const clusterOv = await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body: { targetType: "cluster", clusterId: cluster.id, value: "Budget 2026 (edited cluster)", reason: "Cluster headline clarity", expiresAt: future } });
    expect(clusterOv.status).toBe(201);
    // 4) verdict override
    const verdictOv = await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body: { targetType: "verdict", storyId: story.id, value: "disputed", reason: "Awaiting second source confirmation", expiresAt: future } });
    expect(verdictOv.status).toBe(201);
    expect(verdictOv.json.value).toEqual({ status: "disputed" });

    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.topics).toEqual(["politics", "weather"]);
    expect(doss.json.story.topicLabels.labels.map((l: any) => l.topic)).toEqual(["politics", "weather"]);
    expect(doss.json.story.scores.bias.label).toBe("Editorial neutral");
    expect(doss.json.cluster.representativeHeadline).toBe("Budget 2026 (edited cluster)");
    expect(doss.json.appliedOverrides.length).toBeGreaterThanOrEqual(4);
    expect(doss.json.appliedOverrides.map((o: any) => o.targetType)).toEqual(expect.arrayContaining(["topics", "biasLabel", "cluster", "verdict"]));
    expect(doss.json.evidencePack.verdict.status).toBe("disputed");
    expect(doss.json.evidencePack.verdict.label).toBe("Editorial override: disputed");
    expect(doss.json.evidencePack.verdict.rationale).toContain("Editorial override by opencode");
    expect(doss.json.evidencePack.verdict.provenance.rule).toContain("editorial override applied");

    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    const feedItem = feed.json.items.find((i: any) => i.clusterId === cluster.id)!;
    expect(feedItem.topicLabels.labels.map((l: any) => l.topic)).toEqual(["politics", "weather"]);
    expect(feedItem.appliedOverrides.length).toBeGreaterThanOrEqual(4);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.appliedOverrides.length).toBeGreaterThanOrEqual(4);
    expect(brief.json.appliedOverrides.length).toBeGreaterThanOrEqual(4);
    expect(brief.json.brief.leanAxes).toBeTruthy();
    const ep = await req("GET", `/api/v1/stories/${story.id}/evidence-pack`);
    expect(ep.json.verdict.status).toBe("disputed");
    expect(ep.json.appliedOverrides.some((o: any) => o.targetType === "verdict")).toBe(true);
    const audit = await req("GET", "/api/v1/admin/audit?action=label.override_created", { key: keys.admin });
    expect(audit.json.items.length).toBeGreaterThanOrEqual(4);
    expect(audit.json.items[0].actor).toBe("opencode");

    // Survives re-scoring and re-clustering: fresh pipeline objects + same saved override records
    const freshPipeline = fixturePipeline();
    const freshStory = freshPipeline.stories.find((s) => s.id === story.id)!;
    expect(freshStory).toBeTruthy();
    const freshCluster = freshPipeline.clusters.find((c) => c.id === cluster.id)!;
    const records = (await store.listLabelOverrides?.()) ?? [];
    const applied = applyOverrides(freshStory, freshCluster, records, NOW);
    expect(applied.story.topics).toEqual(["politics", "weather"]);
    expect(applied.story.scores!.bias.label).toBe("Editorial neutral");
    expect(applied.cluster!.representativeHeadline).toBe("Budget 2026 (edited cluster)");
    const store2 = new MemoryStore({ stories: freshPipeline.stories, clusters: freshPipeline.clusters, apiKeys: [] });
    for (const r of records) await store2.saveLabelOverride?.(r);
    const h2 = await harness(store2);
    const dossFresh = await h2.req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(dossFresh.json.story.topics).toEqual(["politics", "weather"]);
    expect(dossFresh.json.story.scores.bias.label).toBe("Editorial neutral");
    expect(dossFresh.json.cluster.representativeHeadline).toBe("Budget 2026 (edited cluster)");

    // Revoke
    const rev = await req("POST", `/api/v1/admin/overrides/${biasOv.json.overrideId}/revoke`, { key: keys.admin, body: { reason: "Superseded" } });
    expect(rev.status).toBe(200);
    expect(rev.json.status).toBe("revoked");
    expect(rev.json.revokedBy).toBe("opencode");
    expect((await req("POST", `/api/v1/admin/overrides/${biasOv.json.overrideId}/revoke`, { key: keys.admin, body: {} })).status).toBe(409);
    const dossAfterRevoke = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(dossAfterRevoke.json.story.scores.bias.label).not.toBe("Editorial neutral");
    const revAudit = await req("GET", "/api/v1/admin/audit?action=label.override_revoked", { key: keys.admin });
    expect(revAudit.json.items.length).toBe(1);
  });

  it("marks expired overrides expired, re-queues them for review and stops applying them", async () => {
    const pipeline = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req, keys } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const soon = new Date(NOW.getTime() + 60_000).toISOString();
    const created = await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body: { targetType: "topics", storyId: story.id, value: "science", reason: "Temporary topic tag", expiresAt: soon } });
    expect(created.status).toBe(201);
    const beforeDoss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(beforeDoss.json.story.topics).toContain("science");
    // Later clock: override is expired -> re-queued for review, marked expired, not silently lapsed, no longer applied
    const later = new Date(NOW.getTime() + 120_000);
    const laterApp = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => later, apiKeys: [] });
    const laterReq = async (method: string, p: string, key?: string) => {
      const res = await laterApp.request(p, { method, headers: key ? { Authorization: `Bearer ${key}` } : {} });
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null };
    };
    const review = await laterReq("GET", "/api/v1/admin/review", keys.admin);
    expect(review.status).toBe(200);
    expect(review.json.counts.expiredOverrides).toBeGreaterThanOrEqual(1);
    const queued = review.json.overrideReviews.find((r: any) => r.overrideId === created.json.overrideId);
    expect(queued).toMatchObject({ overrideId: created.json.overrideId, status: "expired", requiresReview: true, targetType: "topics", storyId: story.id });
    expect(queued.expiredAt).toBe(later.toISOString());
    const stored = (await store.listLabelOverrides?.())!.find((r) => r.overrideId === created.json.overrideId)!;
    expect(stored.status).toBe("expired");
    expect(stored.expiredAt).toBe(later.toISOString());
    const expiredList = await laterReq("GET", "/api/v1/admin/overrides?status=expired", keys.admin);
    expect(expiredList.json.items.some((r: any) => r.overrideId === created.json.overrideId)).toBe(true);
    const expiredAudit = (await store.listAuditEvents(500)).filter((e) => e.action === "label.override_expired");
    expect(expiredAudit.some((e) => (e.meta as any).overrideId === created.json.overrideId)).toBe(true);
    const afterDoss = await laterReq("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(afterDoss.json.story.topics).not.toContain("science");
    expect(afterDoss.json.appliedOverrides.some((o: any) => o.overrideId === created.json.overrideId)).toBe(false);
  });
});

describe("Reversible cluster merge and unmerge with audit trail + cannot-link (PRJ-5622)", () => {
  it("round-trips merge/unmerge state, hides merged source from feed, records audit trail and blocks re-merge", async () => {
    const pipeline = fixturePipeline();
    expect(pipeline.clusters.length).toBeGreaterThanOrEqual(2);
    const [target, source] = [pipeline.clusters[0], pipeline.clusters[1]];
    const sourceStoryIds = [...source.articleIds];
    const targetStoryIds = [...target.articleIds];
    const beforeSource = JSON.parse(JSON.stringify(source));
    const beforeTarget = JSON.parse(JSON.stringify(target));
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req, keys } = await harness(store);

    // auth/validation
    expect((await req("POST", "/api/v1/admin/clusters/merge", { body: { fromClusterId: source.id, toClusterId: target.id, reason: "x" } })).status).toBe(401);
    expect((await req("POST", "/api/v1/admin/clusters/merge", { key: keys.reader, body: { fromClusterId: source.id, toClusterId: target.id, reason: "x" } })).status).toBe(403);
    expect((await req("POST", "/api/v1/admin/clusters/merge", { key: keys.admin, body: { fromClusterId: source.id, toClusterId: source.id, reason: "same" } })).status).toBe(400);
    expect((await req("POST", "/api/v1/admin/clusters/merge", { key: keys.admin, body: { fromClusterId: source.id, toClusterId: target.id, reason: "" } })).status).toBe(400);
    expect((await req("POST", "/api/v1/admin/clusters/merge", { key: keys.admin, body: { fromClusterId: "cl_missing", toClusterId: target.id, reason: "test" } })).status).toBe(404);

    const merged = await req("POST", "/api/v1/admin/clusters/merge", { key: keys.admin, body: { fromClusterId: source.id, toClusterId: target.id, reason: "Same developing event", score: 0.87, actorType: "human", note: "Editor review" } });
    expect(merged.status).toBe(200);
    expect(merged.json).toMatchObject({ version: "cluster-merge-v1", fromClusterId: source.id, toClusterId: target.id, status: "active", actor: "opencode", actorType: "human", reason: "Same developing event", score: 0.87 });
    expect(merged.json.mergeId).toMatch(/^mg_/);
    expect(merged.json.movedStoryIds.sort()).toEqual(sourceStoryIds.sort());
    expect(merged.json.pairKey).toBe([source.id, target.id].sort().join("|"));
    expect(merged.json.fromSnapshot.articleIds).toEqual(source.articleIds);
    expect(merged.json.toSnapshot.articleIds).toEqual(target.articleIds);

    // Feed hides merged source and target now carries moved members
    const feedMerged = await req("GET", "/api/v1/feed?preset=balanced");
    const idsMerged = feedMerged.json.items.map((i: any) => i.clusterId);
    expect(idsMerged).not.toContain(source.id);
    expect(idsMerged).toContain(target.id);
    const targetItem = feedMerged.json.items.find((i: any) => i.clusterId === target.id);
    expect(targetItem.memberCount).toBe(targetStoryIds.length + sourceStoryIds.length);
    expect(targetItem.otherHeadlines.some((h: any) => sourceStoryIds.includes(h.storyId))).toBe(true);
    // Moved story resolves to target cluster
    const movedDoss = await req("GET", `/api/v1/stories/${sourceStoryIds[0]}?mode=full`);
    expect(movedDoss.json.cluster.id).toBe(target.id);

    // Audit trail answers who/what/why
    const merges = await req("GET", "/api/v1/admin/clusters/merges", { key: keys.admin });
    expect(merges.status).toBe(200);
    expect(merges.json.version).toBe("cluster-merge-v1");
    expect(merges.json.merges.some((m: any) => m.mergeId === merged.json.mergeId)).toBe(true);
    const trail = merges.json.auditTrail.find((a: any) => a.mergeId === merged.json.mergeId);
    expect(trail).toMatchObject({ actor: "opencode", actorType: "human", reason: "Same developing event", score: 0.87, from: source.id, to: target.id, status: "active" });
    const mergedAudit = await req("GET", "/api/v1/admin/audit?action=cluster.merged", { key: keys.admin });
    expect(mergedAudit.json.items.length).toBe(1);
    expect(mergedAudit.json.items[0].meta).toMatchObject({ mergeId: merged.json.mergeId, reason: "Same developing event", score: 0.87, actorType: "human" });
    // Duplicate active merge rejected
    const dup = await req("POST", "/api/v1/admin/clusters/merge", { key: keys.admin, body: { fromClusterId: source.id, toClusterId: target.id, reason: "again" } });
    expect(dup.status).toBe(409);
    expect(dup.json.code).toBe("ALREADY_MERGED");

    // Unmerge auth
    expect((await req("POST", `/api/v1/admin/clusters/merges/${merged.json.mergeId}/unmerge`, { key: keys.reader, body: {} })).status).toBe(403);
    const unmerged = await req("POST", `/api/v1/admin/clusters/merges/${merged.json.mergeId}/unmerge`, { key: keys.admin, body: { reason: "Wrongly merged" } });
    expect(unmerged.status).toBe(200);
    expect(unmerged.json).toMatchObject({ mergeId: merged.json.mergeId, status: "reverted", revertedBy: "opencode", revertReason: "Wrongly merged", pairKey: merged.json.pairKey });
    expect(unmerged.json.revertedAt).toBe(NOW.toISOString());
    expect(unmerged.json.cannotLink).toMatchObject({ pairKey: merged.json.pairKey, mergeId: merged.json.mergeId, createdBy: "opencode" });

    // State round-trips
    const feedAfter = await req("GET", "/api/v1/feed?preset=balanced");
    const idsAfter = feedAfter.json.items.map((i: any) => i.clusterId);
    expect(idsAfter).toContain(source.id);
    expect(idsAfter).toContain(target.id);
    const storedSource = await store.getCluster(source.id);
    const storedTarget = await store.getCluster(target.id);
    for (const field of ["articleIds", "sourceIds", "representativeHeadline", "lifecycle", "summary"] as const) {
      expect(storedSource![field], `source ${field}`).toEqual(beforeSource[field]);
      expect(storedTarget![field], `target ${field}`).toEqual(beforeTarget[field]);
    }
    for (const sid of sourceStoryIds) expect((await store.getStory(sid))!.clusterId).toBe(source.id);
    for (const sid of targetStoryIds) expect((await store.getStory(sid))!.clusterId).toBe(target.id);
    const unmergedDoss = await req("GET", `/api/v1/stories/${sourceStoryIds[0]}?mode=full`);
    expect(unmergedDoss.json.cluster.id).toBe(source.id);
    const unmergeAudit = await req("GET", "/api/v1/admin/audit?action=cluster.unmerged", { key: keys.admin });
    expect(unmergeAudit.json.items.length).toBe(1);
    expect(unmergeAudit.json.items[0].meta).toMatchObject({ mergeId: merged.json.mergeId, pairKey: merged.json.pairKey, cannotLink: true });
    const mergesAfter = await req("GET", "/api/v1/admin/clusters/merges", { key: keys.admin });
    expect(mergesAfter.json.merges.find((m: any) => m.mergeId === merged.json.mergeId).status).toBe("reverted");
    expect(mergesAfter.json.cannotLinks.some((c: any) => c.pairKey === merged.json.pairKey)).toBe(true);

    // Cannot-link blocks re-merge of the pair (either direction)
    const retry = await req("POST", "/api/v1/admin/clusters/merge", { key: keys.admin, body: { fromClusterId: target.id, toClusterId: source.id, reason: "retry merge" } });
    expect(retry.status).toBe(409);
    expect(retry.json.code).toBe("CANNOT_LINK");
    expect(retry.json.pairKey).toBe(merged.json.pairKey);
    expect(retry.json.cannotLink.pairKey).toBe(merged.json.pairKey);
  });
});
