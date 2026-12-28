import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  StoryClusterSchema,
  StorySchema,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import {
  auditFandomFavouritism,
  classifyAngleNovelty,
  computeControversy,
  computeFandomRelevance,
  normalizeArticle,
  rankClusters,
  runPipeline,
  scoreCorpusNovelty,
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
const H = 3600_000;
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

async function harness(store: MemoryStore) {
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_fnc_secret_01" });
  const reader = await makeApiKeyRecord({ agent: "reader-fnc", scopes: ["stories:read", "stories:claim"], key: "bl_live_reader_fnc_secret_02" });
  await store.saveApiKey(admin.record);
  await store.saveApiKey(reader.record);
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW, apiKeys: [admin.record, reader.record] });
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

function makeStory(title: string, excerpt: string, slug: string, publishedAt = "2026-12-28T11:00:00Z"): Story {
  const s = normalizeArticle(
    { item: { title, url: `https://www.bbc.co.uk/news/${slug}`, excerpt, publishedAt, updatedAt: null, guid: slug, author: "Staff", categories: ["Politics"], language: "en" }, feed: bbcFeed, publisher: bbcPub },
    { now: NOW },
  )! as Story;
  s.scores = scoreStory({ title: s.title, excerpt: s.excerpt, sourceId: s.sourceId, publishedAt: s.publishedAt, fetchedAt: s.fetchedAt, topics: s.topics, language: s.language }, NOW);
  return s;
}
function makeCluster(id: string, story: Story, overrides: Partial<StoryCluster> = {}): StoryCluster {
  return {
    id,
    representativeHeadline: story.title,
    representativeArticleId: story.id,
    articleIds: [story.id],
    sourceIds: [story.sourceId],
    firstSeenAt: story.publishedAt ?? NOW.toISOString(),
    lastSeenAt: story.publishedAt ?? NOW.toISOString(),
    topics: story.topics,
    bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} },
    scores: { virality: 50, memeability: 40, freshness: 80, risk: story.scores?.risk.score ?? 5, diversity: 20 },
    lifecycle: "settled",
    confidence: 0.8,
    summary: `Summary: ${story.title}`,
    ...overrides,
  };
}

describe("Fandom relevance weighting by community size/cadence, depth and spoilers (PRJ-5802)", () => {
  it("calibrates deep-cut vs surface and spoiler flags on the fixture and audits favouritism", () => {
    const doc = readFileSync(path.join(root, "docs/legal/FANDOM_RELEVANCE.md"), "utf8");
    expect(doc).toContain("fandom-v1");
    expect(doc).toContain("communitySize");
    expect(doc).toContain("postingCadencePerHour");
    expect(doc).toContain("deep_cut");
    expect(doc).toContain("Franchise favouritism audit");
    const data = fixtureJson("evals/fandom-eval.json") as {
      cases: { id: string; title: string; excerpt: string; topFandom: string; depthBand: string; spoilerFlagged: boolean }[];
    };
    for (const c of data.cases) {
      const res = computeFandomRelevance({ title: c.title, excerpt: c.excerpt, freshness: 80 });
      expect(res.version).toBe("fandom-v1");
      expect(res.topFandom, c.id).toBe(c.topFandom);
      expect(res.depth.band, c.id).toBe(c.depthBand);
      expect(res.spoilers.flagged, c.id).toBe(c.spoilerFlagged);
      for (const ev of res.depth.evidence) {
        const fieldText = ev.field === "headline" ? c.title : c.excerpt;
        expect(fieldText.slice(ev.start, ev.end).toLowerCase()).toBe(ev.term.toLowerCase());
      }
      const top = res.communities[0];
      expect(top.communitySize).toBeGreaterThan(0);
      expect(top.postingCadencePerHour).toBeGreaterThan(0);
      expect(top.score).toBeGreaterThan(0);
    }
    const deep = computeFandomRelevance({ title: "Anime finale leak: manga chapter spoilers spark canon debate", excerpt: "Fans argue over the filler arc and sub vs dub changes.", freshness: 80 });
    const surface = computeFandomRelevance({ title: "Anime show tops streaming chart", excerpt: "Viewers tune in.", freshness: 80 });
    expect(deep.depth.band).toBe("deep_cut");
    expect(surface.depth.band).toBe("surface");
    expect(deep.depth.score).toBeGreaterThan(surface.depth.score);
    expect(deep.score).toBeGreaterThan(surface.score);
    expect(deep.spoilers.terms.length).toBeGreaterThan(0);
    expect(deep.spoilers.canonSensitivity).toBe("high");
    const noSpoiler = computeFandomRelevance({ title: "Star Wars Order 66 lore timeline retcon explained", excerpt: "The High Republic canon debate.", freshness: 80 });
    expect(noSpoiler.spoilers.flagged).toBe(false);
    expect(noSpoiler.spoilers.canonSensitivity).toBe("high");
    // Posting-cadence fit: fast-moving fandom rewards freshness more strongly
    const fastFresh = computeFandomRelevance({ title: "Anime episode discussion", excerpt: "", freshness: 90 });
    const slowFresh = computeFandomRelevance({ title: "Reality TV episode discussion", excerpt: "", freshness: 90 });
    expect(fastFresh.communities[0].cadenceFitScore).toBeGreaterThan(slowFresh.communities[0].cadenceFitScore);
    const fastStale = computeFandomRelevance({ title: "Anime episode discussion", excerpt: "", freshness: 20 });
    expect(fastFresh.communities[0].cadenceFitScore).toBeGreaterThan(fastStale.communities[0].cadenceFitScore);
    // Franchise favouritism audit
    const balanced = ["anime", "gaming", "superhero", "star-wars", "football", "pop-music", "fantasy", "reality-tv"].map((f) => ({ topFandom: f }));
    const audit = auditFandomFavouritism(balanced, { tolerance: 0.3 });
    expect(audit.total).toBe(8);
    expect(audit.topShare).toBeCloseTo(0.13, 2);
    expect(audit.withinTolerance).toBe(true);
    const skewed = auditFandomFavouritism(Array(6).fill({ topFandom: "anime" }), { tolerance: 0.3 });
    expect(skewed.withinTolerance).toBe(false);
    expect(skewed.topFandom).toBe("anime");
  });

  it("attaches fandom relevance to every story and exposes it in dossier, feed and full brief", async () => {
    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      expect(s.fandom?.version).toBe("fandom-v1");
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.fandom.version).toBe("fandom-v1");
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].fandom.version).toBe("fandom-v1");
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.fandom.version).toBe("fandom-v1");
  });
});

describe("Novelty against the recent headline corpus (PRJ-5778)", () => {
  it("models corpus rarity, per-category half-life decay, resurfacing and 72h timeline", () => {
    const doc = readFileSync(path.join(root, "docs/architecture/NOVELTY.md"), "utf8");
    expect(doc).toContain("novelty-v1");
    expect(doc).toContain("halfLife");
    expect(doc).toContain("decayFactor");
    expect(doc).toContain("Resurfacing");
    expect(doc).toContain("| breaking | 6h |");
    expect(doc).toContain("| politics / world / business / sport | 12h |");
    const title = "Rare coastal storm surge research yields novel findings";
    const excerpt = "Scientists publish unusual measurements from remote monitoring.";
    const corpus = ["Council approves transport plan for city region", "Hospital waiting lists fall after new staffing"];
    const t0 = new Date("2026-12-28T00:00:00Z");
    const at = (h: number, updatedOffset?: number) =>
      scoreCorpusNovelty({
        title,
        excerpt,
        corpus,
        now: new Date(t0.getTime() + h * H),
        topics: ["politics"],
        velocity: 0,
        publishedAt: t0.toISOString(),
        updatedAt: updatedOffset !== undefined ? new Date(t0.getTime() + updatedOffset * H).toISOString() : null,
      });
    const base = at(0);
    expect(base.rawCorpusNovelty).toBe(100);
    expect(base.halfLifeHours).toBe(12);
    expect(base.score).toBe(80); // 0.8*100*1 + 0.2*0
    const timeline = [0, 6, 12, 24, 48, 72].map((h) => at(h).score);
    expect(timeline).toEqual([80, 57, 40, 20, 5, 1]);
    expect(at(12).decayFactor).toBeCloseTo(0.5, 3);
    // Different topic half-lives: breaking (6h) decays faster than evergreen (48h)
    const breaking = scoreCorpusNovelty({ title, excerpt, corpus, now: new Date(t0.getTime() + 6 * H), topics: ["breaking"], velocity: 0, publishedAt: t0.toISOString() });
    const evergreen = scoreCorpusNovelty({ title, excerpt, corpus, now: new Date(t0.getTime() + 6 * H), topics: ["evergreen"], velocity: 0, publishedAt: t0.toISOString() });
    expect(breaking.score).toBeLessThan(evergreen.score);
    expect(breaking.score).toBe(40);
    // Resurfacing (updated >=6h after publish) resets the decay anchor
    const stale = at(11);
    const resurfaced = at(11, 10);
    expect(resurfaced.resurfaced).toBe(true);
    expect(resurfaced.score).toBeGreaterThan(stale.score);
    expect(resurfaced.ageHours).toBe(1);
    // Rehashed story: copied headline against corpus -> raw novelty 0/rehashed band
    const copied = scoreCorpusNovelty({ title: corpus[0], excerpt: "", corpus, now: t0, topics: ["politics"], velocity: 0, publishedAt: t0.toISOString() });
    expect(copied.rawCorpusNovelty).toBeLessThanOrEqual(1);
    expect(copied.band).toBe("rehashed");
    expect(copied.score).toBeLessThan(base.score);
    // Simulated ranking across 72h: novel story stays ahead of rehashed copy
    for (const h of [0, 6, 12, 24, 48, 72]) {
      expect(at(h).score).toBeGreaterThan(scoreCorpusNovelty({ title: corpus[0], excerpt: "", corpus, now: new Date(t0.getTime() + h * H), topics: ["politics"], velocity: 0, publishedAt: t0.toISOString() }).score);
    }
    expect(base.evidence.length).toBeGreaterThan(0);
  });

  it("attaches novelty to stories and exposes it in dossier, feed and full brief", async () => {
    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      expect(s.novelty?.version).toBe("novelty-v1");
      expect(s.novelty?.band).toMatch(/novel|moderate|rehashed|stale/);
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.novelty.version).toBe("novelty-v1");
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].novelty.version).toBe("novelty-v1");
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.novelty.version).toBe("novelty-v1");
  });
});

describe("Detect genuinely new angle vs rehashed story with new wording (PRJ-5779)", () => {
  it("classifies duplicate, rehashed, new-angle and insufficient-context cases accurately", () => {
    const data = fixtureJson("evals/angle-novelty-eval.json") as {
      cases: { id: string; story: { title: string; excerpt: string }; recentCoverage: { title: string; excerpt?: string }[]; expected: string }[];
    };
    let correct = 0;
    for (const c of data.cases) {
      const res = classifyAngleNovelty({ story: c.story, recentCoverage: c.recentCoverage, now: NOW });
      expect(res.version).toBe("angle-novelty-v1");
      expect(res.classification, `${c.id}: ${JSON.stringify(res.evidence)}`).toBe(c.expected);
      if (res.classification === "duplicate") expect(res.score).toBeLessThanOrEqual(15);
      if (res.classification === "rehashed") expect(res.score).toBeLessThanOrEqual(45);
      if (res.classification === "new_angle") expect(res.score).toBeGreaterThanOrEqual(55);
      if (res.classification === "insufficient_context") expect(res.nearest).toBeNull();
      if (res.nearest) expect(res.nearest.similarity).toBeGreaterThanOrEqual(0);
      expect(res.evidence.length).toBeGreaterThan(0);
      correct++;
    }
    expect(correct / data.cases.length).toBeGreaterThanOrEqual(0.9);
    const newAngle = data.cases.find((c) => c.id === "an3")!;
    const n = classifyAngleNovelty({ story: newAngle.story, recentCoverage: newAngle.recentCoverage, now: NOW });
    expect(n.novelTerms.length).toBeGreaterThanOrEqual(2);
    const rehashed = data.cases.find((c) => c.id === "an2")!;
    const r = classifyAngleNovelty({ story: rehashed.story, recentCoverage: rehashed.recentCoverage, now: NOW });
    expect(r.novelTerms.length).toBeLessThan(2);
    expect(r.sharedTerms.length).toBeGreaterThanOrEqual(4);
    const doc = readFileSync(path.join(root, "docs/architecture/NOVELTY.md"), "utf8");
    expect(doc).toContain("angle-novelty-v1");
    expect(doc).toContain("new_angle");
    expect(doc).toContain("rehashed");
    expect(doc).toContain("insufficient_context");
  });

  it("attaches angleNovelty to clusters and exposes it in feed/full dossier/full brief", async () => {
    const pipeline = fixturePipeline();
    for (const c of pipeline.clusters) {
      expect(c.angleNovelty?.version).toBe("angle-novelty-v1");
      expect(StoryClusterSchema.safeParse(c).success).toBe(true);
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const cluster = pipeline.clusters[0];
    const story = pipeline.stories.find((s) => s.id === cluster.representativeArticleId)!;
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].angleNovelty.version).toBe("angle-novelty-v1");
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.cluster.angleNovelty.classification).toBeTruthy();
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.angleNovelty.version).toBe("angle-novelty-v1");
  });
});

describe("Controversy direction: punching up vs punching down with ladder, hard-block and review triggers (PRJ-5771)", () => {
  it("enforces the threshold ladder on the fixture and documents the rubric", () => {
    const doc = readFileSync(path.join(root, "docs/legal/CONTROVERSY_DIRECTION.md"), "utf8");
    expect(doc).toContain("controversy-v1");
    expect(doc).toContain("punching_up");
    expect(doc).toContain("punching_down");
    expect(doc).toContain("blocked / exclude");
    expect(doc).toContain("human_review");
    expect(doc).toContain("label_caution");
    expect(doc).toContain("reviewTrigger");
    const data = fixtureJson("evals/controversy-eval.json") as {
      cases: { id: string; title: string; excerpt: string; riskScore: number; riskFlags: string[]; expected: { direction: string; action: string; hardBlock: boolean; reviewRequired: boolean } }[];
    };
    for (const c of data.cases) {
      const res = computeControversy({ title: c.title, excerpt: c.excerpt, riskScore: c.riskScore, riskFlags: c.riskFlags });
      expect(res.version).toBe("controversy-v1");
      expect(res.direction, `${c.id} dir`).toBe(c.expected.direction);
      expect(res.brandSafety.action, `${c.id} action`).toBe(c.expected.action);
      expect(res.hardBlock, `${c.id} hardBlock`).toBe(c.expected.hardBlock);
      expect(res.reviewTrigger.required, `${c.id} review`).toBe(c.expected.reviewRequired);
      if (res.reviewTrigger.required) expect(res.reviewTrigger.reasons.length).toBeGreaterThan(0);
      if (res.provenance.rule.length < 10) throw new Error("missing rule");
    }
    const hard = computeControversy({ title: "Benefits claimants are scroungers, furious row erupts", excerpt: "", riskScore: 0, riskFlags: [] });
    expect(hard.hardBlock).toBe(true);
    expect(hard.brandSafety).toMatchObject({ level: "blocked", action: "exclude" });
    expect(hard.reviewTrigger.reasons.join(" ")).toMatch(/punching down|hard-block/i);
    // Up vs down direction scoring
    const up = computeControversy({ title: "Ministers face fury over NHS trust row", excerpt: "", riskScore: 0, riskFlags: [] });
    const down = computeControversy({ title: "Disabled people and refugees face furious backlash row", excerpt: "", riskScore: 0, riskFlags: [] });
    expect(up.punchDirection).toBeGreaterThan(0);
    expect(down.punchDirection).toBeLessThan(0);
  });

  it("hard-blocked controversies never surface in presets and triggered items enter the review queue with reasons", async () => {
    const safe = makeStory("Council publishes annual road maintenance budget", "The council set out road spending plans.", "safe-budget");
    const reviewItem = makeStory("Fury as single mothers face benefit row", "Critics attack the plan.", "review-item");
    const blocked = makeStory("Benefits claimants are scroungers, furious row erupts", "Outrage follows the comments.", "blocked-item");
    expect(reviewItem.scores!.controversy!.reviewTrigger.required).toBe(true);
    expect(reviewItem.scores!.controversy!.hardBlock).toBe(false);
    expect(blocked.scores!.controversy!.hardBlock).toBe(true);

    // Ranking: hard-blocked item excluded from every preset (even allowRisky)
    const cSafe = makeCluster("cl_safe", safe);
    const cReview = makeCluster("cl_review", reviewItem, { scores: { virality: 50, memeability: 40, freshness: 80, risk: reviewItem.scores!.risk.score, diversity: 20 } });
    const cBlocked = makeCluster("cl_blocked", blocked, { scores: { virality: 80, memeability: 60, freshness: 90, risk: 10, diversity: 30 } });
    safe.clusterId = cSafe.id;
    reviewItem.clusterId = cReview.id;
    blocked.clusterId = cBlocked.id;
    for (const preset of ["balanced", "meme-hunt", "wholesome", "deep-dive"] as const) {
      for (const allowRisky of [false, true]) {
        const ranked = rankClusters({
          clusters: [cSafe, cReview, cBlocked],
          storiesById: new Map([
            [safe.id, safe],
            [reviewItem.id, reviewItem],
            [blocked.id, blocked],
          ]),
          preset,
          allowRisky,
          now: NOW,
          sourceNameBySource: { "bbc-news": "BBC News" },
          trustTierBySource: { "bbc-news": 1 },
        });
        expect(ranked.items.some((i) => i.clusterId === "cl_blocked"), `${preset}/${allowRisky}`).toBe(false);
        expect(ranked.items.some((i) => i.clusterId === "cl_safe")).toBe(true);
      }
    }
    // API feed excludes blocked, dossier/pick never returns it, review queue includes triggered item with reasons
    const store = new MemoryStore({ stories: [safe, reviewItem, blocked], clusters: [cSafe, cReview, cBlocked], apiKeys: [] });
    const { req, keys } = await harness(store);
    const feed = await req("GET", "/api/v1/feed?preset=meme-hunt");
    expect(feed.status).toBe(200);
    expect(feed.json.items.some((i: any) => i.clusterId === "cl_blocked")).toBe(false);
    expect(feed.text).not.toContain("Benefits claimants are scroungers");
    expect(feed.json.items.some((i: any) => i.clusterId === "cl_safe")).toBe(true);
    const pick = await req("POST", "/api/v1/pick", { body: { preset: "meme-hunt", allowRisky: true, mode: "full" } });
    expect(pick.text).not.toContain("Benefits claimants are scroungers");
    const dossBlocked = await req("GET", `/api/v1/stories/${blocked.id}?mode=full`);
    expect(dossBlocked.json.story.scores.controversy.hardBlock).toBe(true);

    expect((await req("GET", "/api/v1/admin/review")).status).toBe(401);
    const queue = await req("GET", "/api/v1/admin/review", { key: keys.admin });
    expect(queue.status).toBe(200);
    const item = queue.json.flaggedClusters.find((x: any) => x.clusterId === "cl_review");
    expect(item).toBeTruthy();
    expect(item.controversy).toMatchObject({ direction: "punching_down", brandSafety: { action: "human_review" } });
    expect(item.reviewReasons.join(" ")).toContain("punching down");
    const blockedItem = queue.json.flaggedClusters.find((x: any) => x.clusterId === "cl_blocked");
    expect(blockedItem).toBeTruthy();
    expect(blockedItem.controversy.hardBlock).toBe(true);
    expect(blockedItem.reviewReasons.join(" ")).toMatch(/punching down|hard-block/i);
    const safeItem = queue.json.flaggedClusters.find((x: any) => x.clusterId === "cl_safe");
    expect(safeItem).toBeFalsy();
  });
});

describe("Open-source licence audit, NOTICE and CI gate (PRJ-6167)", () => {
  it("classifies licences, scans the repo cleanly, ships NOTICE and documents the audit", async () => {
    // @ts-expect-error - plain .mjs helper script has no type declarations
    const mod: any = await import(`../../../scripts/check-licences.mjs`);
    expect(mod.classifyLicence("MIT")).toBe("allowed");
    expect(mod.classifyLicence("ISC")).toBe("allowed");
    expect(mod.classifyLicence("Apache-2.0")).toBe("allowed");
    expect(mod.classifyLicence("MIT OR Apache-2.0")).toBe("allowed");
    expect(mod.classifyLicence("MPL-2.0")).toBe("review");
    for (const bad of ["GPL-3.0", "GPL-2.0-only", "LGPL-3.0", "AGPL-3.0", "SSPL-1.0", "BUSL-1.1", "UNLICENSED", "Proprietary"]) {
      expect(mod.classifyLicence(bad), bad).toBe("disallowed");
    }
    expect(mod.classifyLicence("GPL-3.0 OR MIT")).toBe("disallowed");
    expect(mod.classifyLicence("")).toBe("unknown");
    expect(mod.normalizeLicence({ type: "MIT" })).toBe("MIT");
    expect(mod.normalizeLicence(["MIT", { type: "Apache-2.0" }])).toContain("MIT");

    const scan = mod.scanLicences(root);
    expect(scan.version).toBe("licence-audit-v1");
    expect(scan.total).toBeGreaterThan(50);
    expect(scan.production).toBeGreaterThan(0);
    expect(scan.dev).toBeGreaterThan(0);
    expect(scan.unknown).toEqual([]);
    expect(scan.disallowed).toEqual([]);
    // Weak copyleft (MPL-2.0) is allowed for unmodified dependencies and listed for review; nothing else may be in review.
    expect(scan.review.every((r: string) => r.includes("(MPL-2.0)"))).toBe(true);
    expect(scan.noticeUpToDate).toBe(true);
    expect(scan.licences.MIT).toBeGreaterThan(0);
    expect(scan.entryCount ?? scan.entries.length).toBeGreaterThan(0);

    // CLI --json exits 0 with clean report
    const cli = spawnSync(process.execPath, [path.join(root, "scripts/check-licences.mjs"), "--json"], { cwd: root, encoding: "utf8" });
    expect(cli.status, cli.stderr).toBe(0);
    const report = JSON.parse(cli.stdout);
    expect(report.unknown).toEqual([]);
    expect(report.disallowed).toEqual([]);
    expect(report.noticeUpToDate).toBe(true);

    // NOTICE shipped and CI/scripts wired
    expect(existsSync(path.join(root, "NOTICE"))).toBe(true);
    const notice = readFileSync(path.join(root, "NOTICE"), "utf8");
    expect(notice).toContain("BiasLens");
    expect(notice).toContain("Production dependencies");
    expect(notice).toContain("Development / build tooling");
    for (const pkg of ["hono", "react", "zod", "vite", "typescript", "vitest"]) expect(notice, pkg).toContain(pkg);
    expect(notice).toContain("MIT");
    expect(existsSync(path.join(root, "LICENSE"))).toBe(true);
    const pkgJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkgJson.scripts["check:licences"]).toBe("node scripts/check-licences.mjs");
    expect(pkgJson.scripts["licences:write"]).toBe("node scripts/check-licences.mjs --write");
    const ci = readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toContain("npm run check:licences");
    const doc = readFileSync(path.join(root, "docs/ops/LICENCE_AUDIT.md"), "utf8");
    expect(doc).toContain("Disallowed licences");
    expect(doc).toContain("Unknown licences");
    expect(doc).toContain("NOTICE");

    // Disallowed & unknown licences block (temp fixture dir)
    const tmp = mkdtempSync(path.join(tmpdir(), "biaslens-licence-"));
    try {
      writeFileSync(
        path.join(tmp, "package-lock.json"),
        JSON.stringify({
          name: "tmp",
          lockfileVersion: 3,
          packages: {
            "": { name: "tmp" },
            "node_modules/bad-gpl": { version: "1.0.0", license: "GPL-3.0" },
            "node_modules/mystery": { version: "1.0.0" },
          },
        }),
      );
      const bad = mod.scanLicences(tmp);
      expect(bad.disallowed.length).toBe(1);
      expect(bad.unknown.length).toBe(1);
      expect(bad.noticeUpToDate).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
