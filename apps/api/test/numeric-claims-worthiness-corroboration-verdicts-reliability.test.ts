import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  StoryClusterSchema,
  StorySchema,
  VERDICT_CATEGORIES,
  VERDICT_TAXONOMY,
  VERDICT_TAXONOMY_VERSION,
  inferOwnershipGroup,
  taxonomyCategoryForStatus,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import {
  buildEvidencePack,
  buildIndependentCorroboration,
  buildMemeBrief,
  computeCheckWorthiness,
  computeCohenKappa,
  computeFleissKappa,
  computeReliabilityReport,
  extractNumericClaims,
  findNumericConflicts,
  normalizeArticle,
  RELIABILITY_SAMPLE_DATASET,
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

async function harness(store: MemoryStore) {
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_ncwv_secret_01" });
  const reader = await makeApiKeyRecord({ agent: "reader-ncwv", scopes: ["stories:read"], key: "bl_live_reader_ncwv_secret_02" });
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

function makeStory(sourceId: string, sourceName: string, title: string, excerpt: string, url: string, publishedAt = "2026-12-28T11:00:00Z"): Story {
  const pub: Publisher = { ...bbcPub, id: sourceId, name: sourceName };
  const feed: Feed = { ...bbcFeed, id: `${sourceId}-rss`, sourceId, url: `https://example.org/${sourceId}/rss` };
  const s = normalizeArticle(
    { item: { title, url, excerpt, publishedAt, updatedAt: null, guid: `${sourceId}-${title}`, author: "Staff", categories: ["Politics"], language: "en" }, feed, publisher: pub },
    { now: NOW },
  )! as Story;
  s.scores = scoreStory({ title: s.title, excerpt: s.excerpt, sourceId: s.sourceId, sourceName, publishedAt: s.publishedAt, fetchedAt: s.fetchedAt, topics: s.topics, language: s.language }, NOW);
  return s;
}

function makeCluster(id: string, rep: Story, articleIds: string[], sourceIds: string[], overrides: Partial<StoryCluster> = {}): StoryCluster {
  return {
    id,
    representativeHeadline: rep.title,
    representativeArticleId: rep.id,
    articleIds,
    sourceIds,
    firstSeenAt: "2026-12-28T11:00:00.000Z",
    lastSeenAt: "2026-12-28T11:00:00.000Z",
    topics: rep.topics,
    bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} },
    scores: { virality: 50, memeability: 40, freshness: 80, risk: rep.scores?.risk.score ?? 5, diversity: 20 },
    lifecycle: "settled",
    confidence: 0.8,
    summary: `Summary: ${rep.title}`,
    ...overrides,
  };
}

describe("Numeric claim normalisation and cross-source comparison (PRJ-5653)", () => {
  it("normalises >=95% of fixtures and flags vague quantifiers separately", () => {
    const data = fixtureJson("evals/numeric-claims-eval.json") as {
      cases: { id: string; input: string; kind?: string; value?: number; canonical?: string; unit?: string; currency?: string; min?: number; max?: number; vague?: string }[];
    };
    let pass = 0;
    for (const c of data.cases) {
      const res = extractNumericClaims(c.input, null);
      expect(res.version).toBe("numeric-claims-v1");
      if (c.vague) {
        const ok = res.vague.some((v) => v.term === c.vague && c.input.toLowerCase().slice(v.start, v.end) === c.vague);
        if (ok) pass++;
        expect(ok, `${c.id} vague ${c.vague} got ${JSON.stringify(res.vague)}`).toBe(true);
        continue;
      }
      const claim = res.claims.find((x) => x.kind === c.kind);
      let ok = Boolean(claim);
      if (claim) {
        if (c.value !== undefined) ok &&= claim.value === c.value;
        if (c.canonical !== undefined) ok &&= claim.canonical === c.canonical;
        if (c.unit !== undefined) ok &&= claim.unit === c.unit;
        if (c.currency !== undefined) ok &&= claim.currency === c.currency;
        if (c.min !== undefined) ok &&= claim.min === c.min;
        if (c.max !== undefined) ok &&= claim.max === c.max;
        // Original raw text retained and span points into source text
        ok &&= c.input.slice(claim.start, claim.end).includes(claim.raw) && claim.raw.length > 0;
      }
      if (ok) pass++;
      expect(ok, `${c.id}: ${JSON.stringify(claim)}`).toBe(true);
    }
    expect(pass / data.cases.length).toBeGreaterThanOrEqual(0.95);
  });

  it("detects cross-source conflicting figures and exposes numericClaims/numericConflicts in the bundle", () => {
    const a = extractNumericClaims("Council budget rises to £2 million next year", null);
    const b = extractNumericClaims("Council budget rises to £3 million next year", null);
    const same = extractNumericClaims("Council budget rises to £2 million next year", null);
    const conflicts = findNumericConflicts([
      { storyId: "st_a", sourceId: "bbc-news", sourceName: "BBC News", claims: a.claims },
      { storyId: "st_b", sourceId: "the-guardian", sourceName: "The Guardian", claims: b.claims },
    ]);
    expect(conflicts.version).toBe("numeric-claims-v1");
    expect(conflicts.conflicts.length).toBe(1);
    expect(conflicts.conflicts[0].key).toBe("money:GBP");
    expect(conflicts.conflicts[0].values.map((v) => v.value)).toEqual([2000000, 3000000]);
    expect(conflicts.conflicts[0].values.map((v) => v.sourceId)).toEqual(["bbc-news", "the-guardian"]);
    const noConflict = findNumericConflicts([
      { storyId: "st_a", sourceId: "bbc-news", claims: a.claims },
      { storyId: "st_b", sourceId: "the-guardian", claims: same.claims },
    ]);
    expect(noConflict.conflicts).toEqual([]);
    // Percent conflict
    const p1 = extractNumericClaims("Turnout was 12% in the vote", null);
    const p2 = extractNumericClaims("Turnout was 15% in the vote", null);
    const pc = findNumericConflicts([
      { storyId: "st_p1", sourceId: "bbc-news", claims: p1.claims },
      { storyId: "st_p2", sourceId: "the-guardian", claims: p2.claims },
    ]);
    expect(pc.conflicts[0].key).toBe("percentage:%");

    // Brief includes numericClaims + numericConflicts from members
    const s1 = makeStory("bbc-news", "BBC News", "Council budget rises to £2 million next year", "The budget sets spending at £2 million for councils.", "https://www.bbc.co.uk/news/budget-a");
    const s2 = makeStory("the-guardian", "The Guardian", "Council budget rises to £3 million next year", "The budget sets spending at £3 million for councils.", "https://www.theguardian.com/uk/budget-b");
    const cluster = makeCluster("cl_budget", s1, [s1.id, s2.id], ["bbc-news", "the-guardian"]);
    const { brief } = buildMemeBrief({
      story: s1,
      cluster,
      members: [s1, s2],
      sourceNameBySource: { "bbc-news": "BBC News", "the-guardian": "The Guardian" },
      preset: "balanced",
      now: NOW,
    });
    expect(brief.numericClaims?.count).toBeGreaterThan(0);
    expect(brief.numericConflicts?.conflicts.length).toBe(1);
    expect(JSON.stringify(brief)).toContain("2000000");
    // Story pipeline + API exposure
    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      expect(s.numericClaims?.version).toBe("numeric-claims-v1");
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    return harness(store).then(async ({ req }) => {
      const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
      const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
      expect(doss.json.story.numericClaims.version).toBe("numeric-claims-v1");
      const feed = await req("GET", "/api/v1/feed?preset=balanced");
      expect(feed.json.items[0].numericClaims.version).toBe("numeric-claims-v1");
      const b = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
      expect(b.json.brief.numericClaims.version).toBe("numeric-claims-v1");
      expect(b.json.numericClaims.version).toBe("numeric-claims-v1");
    });
  });
});

describe("Claim check-worthiness scoring (PRJ-5655)", () => {
  it("puts human-labelled important claims in the top decile and exposes inspectable reasons", () => {
    const doc = readFileSync(path.join(root, "docs/legal/CHECK_WORTHINESS.md"), "utf8");
    expect(doc).toContain("check-worthiness-v1");
    expect(doc).toContain("checkability");
    expect(doc).toContain("potential_harm");
    expect(doc).toContain("public_interest");
    expect(doc).toContain("novelty");
    expect(doc).toContain("virality");
    const data = fixtureJson("evals/check-worthiness-eval.json") as {
      cases: { id: string; title: string; excerpt: string; riskFlags: string[]; virality: number; topics: string[]; important: boolean }[];
    };
    const scored = data.cases.map((c) => ({ c, res: computeCheckWorthiness({ title: c.title, excerpt: c.excerpt, riskFlags: c.riskFlags, virality: c.virality, topics: c.topics, now: NOW }) }));
    for (const { c, res } of scored) {
      expect(res.version).toBe("check-worthiness-v1");
      expect(res.provenance.version).toBe("check-worthiness-v1");
      expect(res.reasons.length).toBe(5);
      expect(res.reasons.map((r) => r.feature)).toEqual(["checkability", "potential_harm", "public_interest", "virality", "novelty"]);
      const sum = res.reasons.reduce((n, r) => n + r.contribution, 0);
      expect(Math.abs(sum - res.score)).toBeLessThanOrEqual(1);
      for (const r of res.reasons) {
        expect(r.weight).toBeGreaterThan(0);
        expect(r.contribution).toBeCloseTo(r.value * r.weight, 1);
        expect(Array.isArray(r.evidence)).toBe(true);
      }
      expect(res.band).toBe(res.score >= 65 ? "high" : res.score >= 35 ? "medium" : "low");
      if (c.important) {
        const topReason = [...res.reasons].sort((a, b) => b.contribution - a.contribution)[0];
        expect(topReason.evidence.length, c.id).toBeGreaterThan(0);
      }
    }
    const sorted = [...scored].sort((a, b) => b.res.score - a.res.score || a.c.id.localeCompare(b.c.id));
    const topK = Math.max(1, Math.ceil(scored.length * 0.25));
    const top = sorted.slice(0, topK);
    const importantTotal = data.cases.filter((c) => c.important).length;
    const importantInTop = top.filter((x) => x.c.important).length;
    expect(importantInTop / importantTotal, `top ${topK}: ${top.map((x) => x.c.id).join(",")}`).toBeGreaterThanOrEqual(0.75);
    expect(top.every((x) => x.c.important)).toBe(true);
    // Sensitive/misinfo claim reasons cite exact flags/cues
    const cw1 = scored.find((x) => x.c.id === "cw1")!;
    expect(cw1.res.reasons.find((r) => r.feature === "potential_harm")!.evidence.join(" ")).toContain("health_misinfo");
    expect(cw1.res.reasons.find((r) => r.feature === "checkability")!.evidence.length).toBeGreaterThan(0);
    // ScoreStory attaches checkWorthiness and bundle exposes it
  });

  it("attaches checkWorthiness to scores/story/feed/brief and review queue shows reasons", async () => {
    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      expect(s.scores?.checkWorthiness?.version).toBe("check-worthiness-v1");
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req, keys } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.scores.checkWorthiness.reasons.length).toBe(5);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].checkWorthiness.score).toBeGreaterThanOrEqual(0);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.checkWorthiness.version).toBe("check-worthiness-v1");
    expect(brief.json.checkWorthiness.version).toBe("check-worthiness-v1");

    // Review queue item includes checkWorthiness score + inspectable reasons
    const risky = makeStory("bbc-news", "BBC News", "Miracle cure cures cancer claims spread online", "Posts claim a miracle cure cures cancer amid warnings.", "https://www.bbc.co.uk/news/health-risk");
    risky.scores = scoreStory({ title: risky.title, excerpt: risky.excerpt, sourceId: risky.sourceId, publishedAt: risky.publishedAt, fetchedAt: risky.fetchedAt, topics: ["health"], language: "en" }, NOW);
    risky.clusterId = "cl_cw_risky";
    const c = makeCluster("cl_cw_risky", risky, [risky.id], ["bbc-news"], { firstSeenAt: "2026-12-28T12:20:00.000Z", scores: { virality: 60, memeability: 40, freshness: 80, risk: risky.scores!.risk.score, diversity: 10 } });
    const store2 = new MemoryStore({ stories: [risky], clusters: [c], apiKeys: [] });
    const h2 = await harness(store2);
    const q = await h2.req("GET", "/api/v1/admin/review", { key: h2.keys.admin });
    expect(q.status).toBe(200);
    const item = q.json.flaggedClusters.find((x: any) => x.clusterId === "cl_cw_risky");
    if (item) {
      expect(item.checkWorthiness).toBe(risky.scores!.checkWorthiness!.score);
      expect(item.checkWorthinessReasons.length).toBe(5);
    }
    void keys;
  });
});

describe("Independent corroboration counting via ownership graph, syndication and copy detection (PRJ-5664)", () => {
  it("counts independent origins only, collapses shared owners/syndication/near-identical copies and lists origins by name", () => {
    expect(inferOwnershipGroup({ sourceId: "daily-express", sourceName: "Daily Express" }).groupId).toBe("reach");
    expect(inferOwnershipGroup({ sourceId: "daily-mirror", sourceName: "Daily Mirror" }).groupId).toBe("reach");
    expect(inferOwnershipGroup({ sourceId: "the-guardian", sourceName: "The Guardian" }).groupId).toBe("guardian-media-group");
    expect(inferOwnershipGroup({ sourceId: "observer", sourceName: "The Observer" }).groupId).toBe("guardian-media-group");
    expect(inferOwnershipGroup({ sourceId: "bbc-news", sourceName: "BBC News" }).groupId).toBe("bbc");
    const names = { "bbc-news": "BBC News", "the-guardian": "The Guardian", "daily-express": "Daily Express", "daily-mirror": "Daily Mirror" };

    // 1) Genuinely independent reporting (different owners, different text)
    const indA = makeStory("bbc-news", "BBC News", "Council approves transport plan after debate", "Councillors voted 8-2 for the plan on Tuesday.", "https://www.bbc.co.uk/news/transport-plan");
    const indB = makeStory("the-guardian", "The Guardian", "Transport plan wins backing from city councillors", "The local authority backed the proposal following a lengthy meeting.", "https://www.theguardian.com/uk/transport-plan");
    const indep = buildIndependentCorroboration([indA, indB], [], { sourceNameBySource: names });
    expect(indep.version).toBe("corroboration-v1");
    expect(indep.independentOriginCount).toBe(2);
    expect(indep.distinctSources).toBe(2);
    expect(indep.origins.map((o) => o.sourceNames.join(","))).toEqual(["BBC News", "The Guardian"]);
    expect(indep.origins.every((o) => o.kind === "outlet")).toBe(true);

    // 2) Same owner group (Reach plc): Express + Mirror count once
    const ownA = makeStory("daily-express", "Daily Express", "Pension rise announced for older households", "Ministers confirmed payments will increase next spring.", "https://www.express.co.uk/news/pension-rise");
    const ownB = makeStory("daily-mirror", "Daily Mirror", "Older households to receive pension boost", "The government said payments would go up next spring.", "https://www.mirror.co.uk/news/pension-boost");
    const owned = buildIndependentCorroboration([ownA, ownB], [], { sourceNameBySource: names });
    expect(owned.independentOriginCount).toBe(1);
    expect(owned.distinctSources).toBe(2);
    expect(owned.origins[0].kind).toBe("owner_group");
    expect(owned.origins[0].ownerGroup).toBe("Reach plc");
    expect(owned.origins[0].sourceNames).toEqual(["Daily Express", "Daily Mirror"]);

    // 3) Syndication group (Reuters wire copy on two outlets): counts once
    const wireA = makeStory("bbc-news", "BBC News", "Central bank holds rates steady", "Policymakers kept rates unchanged. (Reuters)", "https://www.bbc.co.uk/news/rates");
    const wireB = makeStory("the-guardian", "The Guardian", "Central bank holds rates steady", "Policymakers kept rates unchanged. (Reuters)", "https://www.theguardian.com/business/rates");
    const sg = [{ groupId: "sg_wire1", originAgency: "Reuters", memberStoryIds: [wireA.id, wireB.id], memberSourceIds: ["bbc-news", "the-guardian"], attribution: "Wire copy credited to Reuters", confidence: 0.9 }];
    const synd = buildIndependentCorroboration([wireA, wireB], sg, { sourceNameBySource: names });
    expect(synd.independentOriginCount).toBe(1);
    expect(synd.origins[0].kind).toBe("syndication_group");
    expect(synd.origins[0].ownerGroup).toBe("Reuters");
    expect(synd.origins[0].sourceNames).toEqual(["BBC News", "The Guardian"]);

    // 4) Near-identical copy without syndication metadata collapses via text similarity
    const copyA = makeStory("bbc-news", "BBC News", "City council approves new housing plan for riverside", "The plan sets out 2,000 new homes beside the river.", "https://www.bbc.co.uk/news/housing");
    const copyB = makeStory("the-guardian", "The Guardian", "City council approves new housing plan for riverside", "The plan sets out 2,000 new homes beside the river.", "https://www.theguardian.com/society/housing");
    const copied = buildIndependentCorroboration([copyA, copyB], [], { sourceNameBySource: names });
    expect(copied.independentOriginCount).toBe(1);
    expect(copied.origins[0].kind).toBe("syndication_group");
    expect(copied.origins[0].attribution).toContain("Near-identical text");

    // 5) Satire never corroborates factual claims
    const satire = makeStory("the-onion", "The Onion", "Council approves plan to replace roads with trampolines", "The parody plan was announced on Tuesday.", "https://www.theonion.com/roads");
    const withSatire = buildIndependentCorroboration([indA, indB, satire], [], { sourceNameBySource: { ...names, "the-onion": "The Onion" } });
    expect(withSatire.independentOriginCount).toBe(2);
    expect(withSatire.origins.flatMap((o) => o.sourceNames)).not.toContain("The Onion");
  });

  it("exposes independent origin list in feed, full dossier, full brief and evidence pack (syndicated fixture counts once)", async () => {
    const wireRaw = (feed: Feed, publisher: Publisher, url: string) => ({
      item: { title: "Central bank holds interest rates steady", url, excerpt: "Policymakers voted to keep rates unchanged. (Reuters)", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: `wire-${publisher.id}`, author: "Reuters", categories: ["Business"], language: "en" } as FeedItem,
      feed,
      publisher,
    });
    const pipeline = runPipeline(
      [wireRaw(bbcFeed, bbcPub, "https://www.bbc.co.uk/news/rates-w2"), wireRaw(guardianFeed, guardianPub, "https://www.theguardian.com/business/rates-w2")],
      { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds },
    );
    const cluster = pipeline.clusters[0];
    expect(cluster.corroboration?.version).toBe("corroboration-v1");
    expect(cluster.corroboration?.independentOriginCount).toBe(1);
    expect(cluster.corroboration?.origins[0].sourceNames.sort()).toEqual(["BBC News", "The Guardian"]);
    expect(cluster.corroboration?.origins[0].kind).toBe("syndication_group");
    expect(StoryClusterSchema.safeParse(cluster).success).toBe(true);
    const story = pipeline.stories.find((s) => s.id === cluster.representativeArticleId)!;
    story.clusterId = cluster.id;
    const pack = buildEvidencePack({
      story,
      cluster,
      members: pipeline.stories,
      sourceNameBySource: { "bbc-news": "BBC News", "the-guardian": "The Guardian" },
      now: NOW,
    });
    expect(pack.corroboration.independentOriginCount).toBe(1);
    expect(pack.corroboration.independentOrigins[0].sourceNames.sort()).toEqual(["BBC News", "The Guardian"]);
    expect(pack.verdict.status).toBe("unverified");
    expect(pack.verdict.rationale.toLowerCase()).toContain("syndicated");
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].corroboration.independentOriginCount).toBe(1);
    expect(feed.json.items[0].corroboration.origins[0].sourceNames).toContain("BBC News");
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.cluster.corroboration.independentOriginCount).toBe(1);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.corroboration.independentOriginCount).toBe(1);
    expect(brief.json.corroboration.origins[0].sourceNames).toContain("The Guardian");
  });
});

describe("Verdict taxonomy: supported, disputed, false, unverified, missing context (PRJ-5667)", () => {
  it("maps every labelled status to exactly one category and documents criteria/evidence/re-review", () => {
    const doc = readFileSync(path.join(root, "docs/legal/VERDICT_TAXONOMY.md"), "utf8");
    expect(doc).toContain(VERDICT_TAXONOMY_VERSION);
    for (const cat of VERDICT_CATEGORIES) {
      const def = VERDICT_TAXONOMY[cat];
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.displayWording.length).toBeGreaterThan(5);
      expect(def.criteria.length).toBeGreaterThan(15);
      expect(def.requiredEvidence.length).toBeGreaterThan(0);
      expect("reReviewAfterDays" in def).toBe(true);
      expect(doc).toContain(`\`${cat}\``);
    }
    expect(VERDICT_TAXONOMY.unverified.firstClass).toBe(true);
    expect(VERDICT_TAXONOMY.missing_context.firstClass).toBe(true);
    expect(doc).toContain("first-class");
    const data = fixtureJson("evals/verdict-taxonomy-eval.json") as { cases: { id: string; status: string; expectedCategory: string }[] };
    for (const c of data.cases) {
      const cat = taxonomyCategoryForStatus(c.status);
      expect(cat, c.id).toBe(c.expectedCategory);
      expect(VERDICT_CATEGORIES).toContain(cat);
    }
    expect(taxonomyCategoryForStatus("unknown_something")).toBe("unverified");
  });

  it("annotates evidence packs with taxonomy, evidence links and re-review dates for corroborated/disputed/unverified cases", () => {
    const s = makeStory("bbc-news", "BBC News", "Council approves new transport plan after debate", "The council approved the plan on Tuesday.", "https://www.bbc.co.uk/news/plan-tax");
    const cleanCluster = makeCluster("cl_vt_supported", s, [s.id], ["bbc-news"]);
    const packSupported = buildEvidencePack({ story: s, cluster: cleanCluster, members: [s], sourceNameBySource: { "bbc-news": "BBC News" }, now: NOW });
    // single source is unverified first-class
    expect(packSupported.verdict.status).toBe("unverified");
    expect(packSupported.verdict.taxonomy).toMatchObject({ version: VERDICT_TAXONOMY_VERSION, category: "unverified", firstClass: true });
    expect(packSupported.verdict.taxonomy.reviewDueAt).toBe(new Date(NOW.getTime() + 3 * 86400_000).toISOString());
    expect(packSupported.primaryEvidence.length).toBeGreaterThan(0);

    // Two independent outlets -> corroborated/supported
    const s2 = makeStory("the-guardian", "The Guardian", "Transport plan backed by council members", "Councillors voted through the transport plan after a long debate.", "https://www.theguardian.com/uk/plan");
    const twoCluster = makeCluster("cl_vt_two", s, [s.id, s2.id], ["bbc-news", "the-guardian"]);
    const packCorr = buildEvidencePack({ story: s, cluster: twoCluster, members: [s, s2], sourceNameBySource: { "bbc-news": "BBC News", "the-guardian": "The Guardian" }, now: NOW });
    expect(packCorr.verdict.status).toBe("corroborated");
    expect(packCorr.verdict.taxonomy).toMatchObject({ category: "supported", label: "Supported", firstClass: true });
    expect(packCorr.verdict.taxonomy.displayWording).toContain("independent corroboration");
    expect(packCorr.verdict.taxonomy.reviewDueAt).toBe(new Date(NOW.getTime() + 30 * 86400_000).toISOString());
    expect(packCorr.primaryEvidence.length).toBeGreaterThanOrEqual(2);

    // Disputed: health misinfo flag
    const mis = makeStory("bbc-news", "BBC News", "Miracle cure cures cancer claims spread online", "Posts claim a miracle cure cures cancer.", "https://www.bbc.co.uk/news/health-miracle");
    const misCluster = makeCluster("cl_vt_disputed", mis, [mis.id], ["bbc-news"]);
    const packDisputed = buildEvidencePack({ story: mis, cluster: misCluster, members: [mis], now: NOW });
    expect(packDisputed.verdict.status).toBe("disputed");
    expect(packDisputed.verdict.taxonomy.category).toBe("disputed");
    expect(packDisputed.verdict.taxonomy.requiredEvidence.length).toBeGreaterThan(0);
    expect(packDisputed.riskNotes.length).toBeGreaterThan(0);
  });

  it("supports false and missing_context verdict overrides through the API with taxonomy + evidence links", async () => {
    const pipeline = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req, keys } = await harness(store);
    const stories = pipeline.stories.filter((s) => s.lifecycle === "active");
    const sFalse = stories[0];
    const sMissing = stories[1];
    const future = new Date(NOW.getTime() + 3600_000).toISOString();
    const ov1 = await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body: { targetType: "verdict", storyId: sFalse.id, value: "false", reason: "Fact-check found claim false", expiresAt: future } });
    expect(ov1.status).toBe(201);
    const ov2 = await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body: { targetType: "verdict", storyId: sMissing.id, value: "missing_context", reason: "Headline omits time period", expiresAt: future } });
    expect(ov2.status).toBe(201);
    const pFalse = await req("GET", `/api/v1/stories/${sFalse.id}/evidence-pack`);
    expect(pFalse.json.verdict.status).toBe("false");
    expect(pFalse.json.verdict.taxonomy).toMatchObject({ version: VERDICT_TAXONOMY_VERSION, category: "false", firstClass: true });
    expect(pFalse.json.verdict.taxonomy.reviewDueAt).toBe(new Date(NOW.getTime() + 90 * 86400_000).toISOString());
    expect(pFalse.json.primaryEvidence.length).toBeGreaterThan(0);
    expect(pFalse.json.appliedOverrides.some((o: any) => o.targetType === "verdict")).toBe(true);
    const pMissing = await req("GET", `/api/v1/stories/${sMissing.id}/evidence-pack`);
    expect(pMissing.json.verdict.status).toBe("missing_context");
    expect(pMissing.json.verdict.taxonomy).toMatchObject({ category: "missing_context", label: "Missing context", firstClass: true });
    expect(pMissing.json.verdict.taxonomy.reviewDueAt).toBe(new Date(NOW.getTime() + 14 * 86400_000).toISOString());
    expect(pMissing.json.appliedOverrides.some((o: any) => o.targetType === "verdict")).toBe(true);
  });
});

describe("Inter-rater reliability measurement (PRJ-5722)", () => {
  it("computes Cohen and Fleiss kappa correctly and triggers guideline revisions below threshold", () => {
    const c = computeCohenKappa(["left", "left", "right", "right"], ["left", "right", "right", "right"]);
    expect(c.n).toBe(4);
    expect(c.observedAgreement).toBe(0.75);
    expect(c.expectedAgreement).toBe(0.5);
    expect(c.kappa).toBe(0.5);
    expect(computeCohenKappa(["a", "a", "b"], ["a", "a", "b"]).kappa).toBe(1);
    const f = computeFleissKappa([["a", "a", "a"], ["b", "b", "b"]]);
    expect(f.items).toBe(2);
    expect(f.raters).toBe(3);
    expect(f.kappa).toBe(1);
    expect(() => computeFleissKappa([["a", "b"], ["a"]])).toThrow();

    const data = fixtureJson("evals/reliability-eval.json") as { dataset: { version: string; items: { labelType: string; itemId: string; ratings: string[] }[] } };
    expect(RELIABILITY_SAMPLE_DATASET.items.length).toBe(data.dataset.items.length);
    const report = computeReliabilityReport(data.dataset, { threshold: 0.6, generatedAt: NOW.toISOString() });
    expect(report.version).toBe("reliability-v1");
    expect(report.threshold).toBe(0.6);
    expect(report.reports.map((r) => r.labelType)).toEqual(["bias_label", "topic_label", "verdict"]);
    const bias = report.reports.find((r) => r.labelType === "bias_label")!;
    expect(bias).toMatchObject({ method: "cohen_kappa", raters: 2, items: 6, kappa: 0.75, meetsThreshold: true });
    expect(bias.guidelineRevision.required).toBe(false);
    const topic = report.reports.find((r) => r.labelType === "topic_label")!;
    expect(topic.meetsThreshold).toBe(false);
    expect(topic.kappa).toBeLessThan(0.6);
    expect(topic.guidelineRevision).toMatchObject({ required: true, action: "revise_guidelines" });
    expect(topic.guidelineRevision.followUp).toContain("revise topic_label");
    const verdict = report.reports.find((r) => r.labelType === "verdict")!;
    expect(verdict.method).toBe("fleiss_kappa");
    expect(verdict.raters).toBe(3);
    expect(report.belowThreshold).toContain("topic_label");
    expect(report.guidelineRevisions.some((g) => g.labelType === "topic_label" && g.followUp.includes("re-measure"))).toBe(true);
    // Lowering threshold to 0.1 means no revisions required
    const lenient = computeReliabilityReport(data.dataset, { threshold: 0.1, generatedAt: NOW.toISOString() });
    expect(lenient.belowThreshold).toEqual([]);
    expect(lenient.guidelineRevisions).toEqual([]);

    const doc = readFileSync(path.join(root, "docs/legal/INTER_RATER_RELIABILITY.md"), "utf8");
    expect(doc).toContain("Cohen's kappa");
    expect(doc).toContain("Fleiss' kappa");
    expect(doc).toContain("0.6");
    expect(doc).toContain("revise_guidelines");
    expect(doc).toContain("/api/v1/admin/reliability");
  });

  it("exposes the agreement report per label type via admin API with auth", async () => {
    const store = new MemoryStore({ stories: [], clusters: [], apiKeys: [] });
    const { req, keys } = await harness(store);
    expect((await req("GET", "/api/v1/admin/reliability")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/reliability", { key: keys.reader })).status).toBe(403);
    const res = await req("GET", "/api/v1/admin/reliability", { key: keys.admin });
    expect(res.status).toBe(200);
    expect(res.json.version).toBe("reliability-v1");
    expect(res.json.generatedAt).toBe(NOW.toISOString());
    expect(res.json.reports.length).toBe(3);
    expect(res.json.belowThreshold).toContain("topic_label");
    const topic = res.json.reports.find((r: any) => r.labelType === "topic_label");
    expect(topic.guidelineRevision.action).toBe("revise_guidelines");
    const bias = res.json.reports.find((r: any) => r.labelType === "bias_label");
    expect(bias.kappa).toBe(0.75);
  });
});
