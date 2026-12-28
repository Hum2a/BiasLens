import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  PRESETS,
  SOURCE_REGISTRY_SEED,
  StorySchema,
  TOPIC_HALF_LIVES_HOURS,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import {
  auditUkRelevanceSkew,
  computeFreshnessBreakdown,
  computeTrendingTerms,
  computeUkRelevance,
  extractKeyphrases,
  geoTagFor,
  normalizeArticle,
  rankClusters,
  runPipeline,
  scoreStory,
} from "@biaslens/core";
import { parseFeedXml } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const H = 3600_000;
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const bbcPubBase = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const guardianPubBase = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;

function item(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    title: "Council approves new transport plan for the city region",
    url: "https://www.bbc.co.uk/news/transport-plan",
    excerpt: "Councillors approved the new transport plan after a lengthy debate.",
    publishedAt: "2026-12-28T11:00:00Z",
    updatedAt: null,
    guid: "kg-test-1",
    author: "Staff",
    categories: ["Politics"],
    language: "en",
    ...overrides,
  };
}

function singleCluster(id: string, story: Story): StoryCluster {
  return {
    id,
    representativeHeadline: story.title,
    representativeArticleId: story.id,
    articleIds: [story.id],
    sourceIds: [story.sourceId],
    firstSeenAt: story.publishedAt ?? story.fetchedAt,
    lastSeenAt: story.publishedAt ?? story.fetchedAt,
    topics: story.topics,
    bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} },
    scores: { virality: 50, memeability: 50, freshness: 80, risk: 5, diversity: 20 },
    lifecycle: "settled",
    confidence: 0.8,
    summary: `BBC News report: ${story.title}`,
    summaryAsOf: NOW.toISOString(),
    summaryVersion: "summary-v1",
    summaryStale: false,
    keyphrases: [],
  };
}

async function harness(store: MemoryStore) {
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW });
  const req = async (method: string, p: string, body?: unknown) => {
    const headers: Record<string, string> = {};
    let rawBody: string | undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      rawBody = JSON.stringify(body);
    }
    const res = await app.request(p, { method, headers, body: rawBody });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { app, req };
}

describe("Keyphrase extraction and trending terms (PRJ-5691)", () => {
  it("extracts keyphrases, filters boilerplate and source names", () => {
    const kp = extractKeyphrases(
      ["Cost of living crisis hits households", "Households face cost of living squeeze as prices rise"],
      { excludeTerms: ["BBC News"] },
    );
    const terms = kp.map((k) => k.term);
    expect(terms).toContain("cost of living");
    expect(terms).toContain("households");
    expect(terms.some((t) => /bbc|news|latest|breaking/.test(t))).toBe(false);
    expect(kp.every((k) => k.count >= 1 && k.score > 0)).toBe(true);
    // Boilerplate-only negative test
    const boiler = extractKeyphrases(
      ["Latest news update: breaking news and top stories from BBC News", "Breaking news live updates and latest headlines from Sky News"],
      { excludeTerms: ["BBC News", "Sky News"] },
    );
    const boilerTerms = boiler.map((k) => k.term);
    expect(boilerTerms).not.toContain("latest news");
    expect(boilerTerms).not.toContain("breaking news");
    expect(boilerTerms).not.toContain("news update");
    expect(boilerTerms).not.toContain("top stories");
    expect(boilerTerms.some((t) => /\b(bbc|sky|news|latest|breaking|headlines)\b/.test(t))).toBe(false);
  });

  it("surfaces seeded trending terms within the window and excludes baseline-only/boilerplate terms", () => {
    const story = (id: string, title: string, hoursAgo: number): Story =>
      ({
        id,
        sourceId: "bbc-news",
        feedId: bbcFeed.id,
        title,
        excerpt: null,
        fetchedAt: new Date(NOW.getTime() - hoursAgo * H).toISOString(),
        publishedAt: new Date(NOW.getTime() - hoursAgo * H).toISOString(),
        topics: ["tech"],
      }) as unknown as Story;
    const cluster = (id: string, articleIds: string[]): StoryCluster =>
      ({
        id,
        articleIds,
        representativeArticleId: articleIds[0],
        representativeHeadline: "",
        sourceIds: ["bbc-news"],
        firstSeenAt: NOW.toISOString(),
        lastSeenAt: NOW.toISOString(),
        topics: [],
        bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} },
        lifecycle: "active",
        confidence: 0.8,
        summary: "",
      }) as unknown as StoryCluster;
    const stories = new Map<string, Story>([
      ["st_recent1", story("st_recent1", "Miracle battery breakthrough powers homes", 2)],
      ["st_recent2", story("st_recent2", "Miracle battery breakthrough trial expands", 4)],
      ["st_old1", story("st_old1", "Miracle battery breakthrough research lab opens", 30)],
      ["st_oldonly", story("st_oldonly", "Forgotten volcano eruption study published", 32)],
      ["st_boiler", story("st_boiler", "Breaking news live updates latest headlines", 1)],
    ]);
    const clusters = [
      cluster("cl_recent1", ["st_recent1"]),
      cluster("cl_recent2", ["st_recent2"]),
      cluster("cl_old1", ["st_old1"]),
      cluster("cl_oldonly", ["st_oldonly"]),
      cluster("cl_boiler", ["st_boiler"]),
    ];
    const trends = computeTrendingTerms({
      clusters,
      storiesById: stories,
      now: NOW,
      windowHours: 24,
      baselineHours: 24,
      limit: 10,
      excludeTerms: ["BBC News"],
    });
    const miracle = trends.find((t) => t.term === "miracle battery" || t.term === "miracle battery breakthrough");
    expect(miracle).toBeTruthy();
    expect(miracle!.recentCount).toBe(2);
    expect(miracle!.baselineCount).toBe(1);
    expect(miracle!.velocity).toBeGreaterThan(1);
    expect(miracle!.provenance).toMatchObject({ version: "keyphrases-v1", windowHours: 24, baselineHours: 24, computedAt: NOW.toISOString() });
    // baseline-only term does not trend
    expect(trends.some((t) => /volcano/.test(t.term))).toBe(false);
    // boilerplate never trends
    expect(trends.some((t) => /breaking|latest|headline/.test(t.term))).toBe(false);
    // deterministic
    expect(computeTrendingTerms({ clusters, storiesById: stories, now: NOW, windowHours: 24, baselineHours: 24, limit: 10 })).toEqual(
      computeTrendingTerms({ clusters, storiesById: stories, now: NOW, windowHours: 24, baselineHours: 24, limit: 10 }),
    );
  });

  it("attaches keyphrases to clusters, feed, brief and serves /api/v1/trends + MCP trending_terms", async () => {
    const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
    for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPubBase });
    for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPubBase });
    const pipeline = runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
    for (const c of pipeline.clusters) {
      expect(Array.isArray(c.keyphrases)).toBe(true);
      for (const k of c.keyphrases ?? []) {
        expect(k.term).not.toMatch(/^latest news$|^breaking news$|bbc|guardian/);
        expect(k.count).toBeGreaterThanOrEqual(1);
      }
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(Array.isArray(feed.json.items[0].keyphrases)).toBe(true);
    expect(feed.json.items[0].summary.length).toBeGreaterThan(0);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt`);
    expect(Array.isArray(brief.json.brief.keyphrases)).toBe(true);
    expect(brief.json.keyphrases).toEqual(brief.json.brief.keyphrases);
    const trends = await req("GET", "/api/v1/trends?windowHours=24&limit=5");
    expect(trends.status).toBe(200);
    expect(trends.headers.get("cache-control")).toContain("max-age=60");
    expect(trends.json.version).toBe("keyphrases-v1");
    expect(trends.json.windowHours).toBe(24);
    expect(Array.isArray(trends.json.terms)).toBe(true);
    const mcp = await req("POST", "/api/v1/mcp", {
      jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "trending_terms", arguments: { windowHours: 24, limit: 5 } },
    });
    expect(mcp.status).toBe(200);
    expect(mcp.json.result.isError).toBe(false);
    expect(mcp.json.result.structuredContent.version).toBe("keyphrases-v1");
    expect(mcp.json.result.structuredContent.terms).toEqual(trends.json.terms);
  });
});

describe("Geo tagging: publisher country vs story location (PRJ-5596)", () => {
  it("tags publisher country and explicit story location separately with evidence", () => {
    const gbPub: Publisher = { ...bbcPubBase, region: "GB" };
    const qaPub: Publisher = { ...bbcPubBase, id: "al-jazeera", name: "Al Jazeera", region: "QA" };
    const scotland = normalizeArticle(
      { item: item({ title: "Storm batters Scotland as ferries are cancelled", excerpt: "High winds hit the Highlands and Glasgow.", url: "https://www.bbc.co.uk/news/scotland-storm", guid: "geo-1" }), feed: { ...bbcFeed, region: "GB" }, publisher: gbPub },
      { now: NOW },
    )!;
    expect(scotland.geo).toMatchObject({
      version: "geo-v1",
      publisherCountry: "GB",
      publisherRegion: "GB",
      storyCountry: "GB",
      storyLocation: "Scotland",
      method: "explicit_place",
    });
    expect(scotland.geo!.evidence!.map((e) => e.term)).toContain("scotland");
    expect(scotland.geo!.confidence).toBeGreaterThan(0.5);
    expect(StorySchema.safeParse(scotland).success).toBe(true);

    const ny = normalizeArticle(
      { item: item({ title: "New York mayor unveils transport budget", excerpt: "The plan covers Manhattan and Brooklyn.", url: "https://www.aljazeera.com/news/ny-budget", guid: "geo-2" }), feed: { ...bbcFeed, region: "GLOBAL" }, publisher: qaPub },
      { now: NOW },
    )!;
    expect(ny.geo).toMatchObject({ publisherCountry: "QA", storyCountry: "US", storyLocation: "United States", method: "explicit_place" });
    expect(ny.geo!.evidence!.some((e) => e.term === "new york" && e.where === "headline")).toBe(true);

    const unknown = normalizeArticle(
      { item: item({ title: "Council approves annual budget after debate", excerpt: "Councillors voted on the spending plan.", url: "https://www.bbc.co.uk/news/budget-unknown", guid: "geo-3" }), feed: { ...bbcFeed, region: "GB" }, publisher: gbPub },
      { now: NOW },
    )!;
    expect(unknown.geo).toMatchObject({ publisherCountry: "GB", storyCountry: null, storyLocation: null, method: "unknown", confidence: 0.2 });
    const globalPub = normalizeArticle(
      { item: item({ title: "Global markets steady after central bank meeting", excerpt: "Investors await guidance.", url: "https://www.aljazeera.com/news/markets", guid: "geo-4" }), feed: { ...bbcFeed, region: "GLOBAL" }, publisher: { ...qaPub, region: "GLOBAL" } },
      { now: NOW },
    )!;
    expect(globalPub.geo!.publisherCountry).toBe("GLOBAL");
    expect(geoTagFor({ title: "Welsh government unveils plan", excerpt: null, publisher: gbPub }).storyLocation).toBe("Wales");
  });

  it("exposes geo in dossier, feed and brief payloads", async () => {
    const story = normalizeArticle(
      { item: item({ title: "Storm batters Scotland as ferries are cancelled", excerpt: "High winds hit Glasgow.", url: "https://www.bbc.co.uk/news/scotland-storm-2", guid: "geo-api-1" }), feed: { ...bbcFeed, region: "GB" }, publisher: { ...bbcPubBase, region: "GB" } },
      { now: NOW },
    )!;
    const cluster = singleCluster("cl_geo1", story);
    story.clusterId = cluster.id;
    const store = new MemoryStore({ stories: [story], clusters: [cluster], apiKeys: [] });
    const { req } = await harness(store);
    const doss = await req("GET", `/api/v1/stories/${story.id}`);
    expect(doss.json.story.geo.storyLocation).toBe("Scotland");
    expect(doss.json.story.geo.publisherCountry).toBe("GB");
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].geo.storyLocation).toBe("Scotland");
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt`);
    expect(brief.json.brief.translation).toBeTruthy();
  });
});

describe("Freshness separation: event vs article vs meme angle (PRJ-5785)", () => {
  const t0 = new Date("2026-12-27T12:00:00Z");
  const iso = (offsetH: number) => new Date(t0.getTime() + offsetH * H).toISOString();

  it("decays event at topic half-life, article slower and meme angle faster over 72h", () => {
    const at1h = computeFreshnessBreakdown(iso(0), iso(0), null, ["breaking"], new Date(t0.getTime() + 1 * H));
    expect(at1h.version).toBe("freshness-v1");
    expect(at1h.topic).toBe("breaking");
    expect(at1h.halfLifeHours).toBe(TOPIC_HALF_LIVES_HOURS.breaking);
    // Event halves at H_event (6h) and quarters at 12h
    const ev6 = computeFreshnessBreakdown(iso(0), iso(0), null, ["breaking"], new Date(t0.getTime() + 6 * H));
    expect(ev6.event.score).toBe(50);
    expect(ev6.event.halfLifeHours).toBe(6);
    const ev12 = computeFreshnessBreakdown(iso(0), iso(0), null, ["breaking"], new Date(t0.getTime() + 12 * H));
    expect(ev12.event.score).toBe(25);
    // Article half-life is slower (max(24, 1.5×6)=24h)
    expect(ev6.article.halfLifeHours).toBe(24);
    expect(ev6.article.score).toBeGreaterThan(ev6.event.score);
    expect(computeFreshnessBreakdown(iso(0), iso(0), null, ["breaking"], new Date(t0.getTime() + 24 * H)).article.score).toBe(50);
    // Meme angle decays faster (3h half-life for breaking)
    expect(ev6.memeAngle.halfLifeHours).toBe(3);
    expect(ev6.memeAngle.score).toBeLessThan(ev6.event.score);
    expect(computeFreshnessBreakdown(iso(0), iso(0), null, ["breaking"], new Date(t0.getTime() + 3 * H)).memeAngle.score).toBe(50);
    // Per-category half-lives: evergreen holds up much longer than breaking at 24h
    const ever = computeFreshnessBreakdown(iso(0), iso(0), null, ["evergreen"], new Date(t0.getTime() + 24 * H));
    const breaking = computeFreshnessBreakdown(iso(0), iso(0), null, ["breaking"], new Date(t0.getTime() + 24 * H));
    expect(ever.event.score).toBe(71); // 100*0.5^(24/48)
    expect(ever.event.score).toBeGreaterThan(breaking.event.score);
    // Simulated 72h timeline: monotonic decreasing event scores and expected half-life steps
    const timeline = [0, 6, 12, 24, 48, 72].map((h) => computeFreshnessBreakdown(iso(0), iso(0), null, ["politics"], new Date(t0.getTime() + h * H)).event.score);
    expect(timeline).toEqual([100, 71, 50, 25, 6, 2]);
    const breakdown = scoreStory({ title: "Breaking storm hits coast", sourceId: "bbc-news", publishedAt: iso(0), fetchedAt: iso(0), topics: ["breaking"], language: "en" }, new Date(t0.getTime() + 6 * H)).freshnessBreakdown;
    expect(breakdown?.event.score).toBe(50);
  });

  it("resets meme-angle decay on resurfacing and documents decay curves", () => {
    const base = computeFreshnessBreakdown(iso(0), iso(0), null, ["breaking"], new Date(t0.getTime() + 11 * H));
    const resurfaced = computeFreshnessBreakdown(iso(0), iso(0), iso(10), ["breaking"], new Date(t0.getTime() + 11 * H));
    expect(base.memeAngle.resurfaced).toBe(false);
    expect(resurfaced.memeAngle.resurfaced).toBe(true);
    expect(resurfaced.memeAngle.at).toBe(iso(10));
    expect(resurfaced.memeAngle.score).toBeGreaterThan(base.memeAngle.score);
    expect(resurfaced.article.at).toBe(iso(10));
    const doc = readFileSync(path.join(root, "docs/architecture/FRESHNESS.md"), "utf8");
    expect(doc).toContain("0.5 ^ (h / H)");
    expect(doc).toContain("freshness-v1");
    for (const [topic, hl] of Object.entries(TOPIC_HALF_LIVES_HOURS)) {
      expect(doc).toContain(`\`${topic}\``);
      expect(doc).toContain(`${hl}h`);
    }
  });
});

describe("UK relevance vs global virality for target-audience presets (PRJ-5795)", () => {
  it("emits a UK relevance score with evidence on every headline, with balanced devolved weights", () => {
    const high = computeUkRelevance("Westminster MPs debate NHS budget amid cost of living crisis", "The chancellor faces questions in the House of Commons.");
    expect(high.version).toBe("uk-relevance-v1");
    expect(high.score).toBeGreaterThanOrEqual(40);
    expect(high.band).toBe("high");
    expect(high.evidence.length).toBeGreaterThan(0);
    expect(high.coverage).toContain("uk_wide");
    const scot = computeUkRelevance("Holyrood ministers announce Scotland rail plan", null);
    expect(scot.coverage).toContain("scotland");
    expect(scot.evidence.some((e) => e.term === "scotland" && e.axis === "scotland")).toBe(true);
    const wales = computeUkRelevance("Senedd debates Welsh NHS plan in Cardiff", null);
    expect(wales.coverage).toContain("wales");
    const ni = computeUkRelevance("Stormont talks resume in Belfast", null);
    expect(ni.coverage).toContain("northern_ireland");
    const london = computeUkRelevance("London mayor announces transport plan", null);
    const scotOnly = computeUkRelevance("Scotland ministers announce plan", null);
    expect(london.score).toBeLessThan(scotOnly.score); // London weight (6) < devolved weight (8)
    // Audit: balanced corpus shows no unjustified London/England skew
    const audit = auditUkRelevanceSkew([
      { title: "London mayor announces transport plan" },
      { title: "England councils publish school plans" },
      { title: "Scotland ministers announce plan" },
      { title: "Wales government publishes health plan" },
      { title: "Westminster MPs debate NHS budget" },
      { title: "UK government announces new rules" },
    ]);
    expect(audit.evidenced).toBe(6);
    expect(audit.symmetryOk).toBe(true);
    expect(audit.londonOnlyShare).toBeLessThanOrEqual(0.4);
    expect(audit.withinTolerance).toBe(true);
    expect(audit.avgLondonOnly).toBeLessThanOrEqual(audit.avgDevolvedOnly);
    const none = computeUkRelevance("Local bakery wins regional award", null);
    expect(none).toMatchObject({ score: 0, band: "none", evidence: [], coverage: [] });
  });

  it("attaches ukRelevance to every pipeline story and ranks UK relevance above global virality under uk-audience", () => {
    const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
    for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPubBase });
    const pipeline = runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
    for (const s of pipeline.stories) {
      expect(s.ukRelevance).toBeTruthy();
      expect(s.ukRelevance!.version).toBe("uk-relevance-v1");
      expect(typeof s.ukRelevance!.score).toBe("number");
      expect(Array.isArray(s.ukRelevance!.evidence)).toBe(true);
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    const ukPreset = PRESETS["uk-audience"];
    expect(ukPreset).toBeTruthy();
    expect(ukPreset.weights.ukRelevance).toBe(0.3);
    const weightSum = Object.values(ukPreset.weights).reduce((a, b) => a + (b ?? 0), 0);
    expect(weightSum).toBeCloseTo(1, 6);

    // Ranking contrast: global viral story vs UK-relevant story
    const mkStory = (slug: string, title: string, sourceId: string, publishedAt: string): Story =>
      normalizeArticle(
        { item: item({ title, excerpt: null, url: `https://news.example/${slug}`, guid: `slug-${slug}`, publishedAt }), feed: { ...bbcFeed, url: `https://news.example/${slug}/rss` }, publisher: bbcPubBase },
        { now: NOW },
      ) as Story;
    const ukStory = {
      ...mkStory("uk", "Westminster MPs debate NHS budget amid cost of living crisis", "bbc-news", "2026-12-28T11:30:00Z"),
      sourceId: "bbc-news",
      clusterId: "cl_uk",
    };
    const globalStory = {
      ...mkStory("global", "New York celebrity gala sparks global viral frenzy", "guardian-global", "2026-12-28T11:30:00Z"),
      sourceId: "the-guardian",
      clusterId: "cl_global",
    };
    const mkCluster = (id: string, rep: Story, scores: StoryCluster["scores"]): StoryCluster => ({
      id,
      representativeHeadline: rep.title,
      representativeArticleId: rep.id,
      articleIds: [rep.id],
      sourceIds: [rep.sourceId],
      firstSeenAt: "2026-12-28T11:30:00.000Z",
      lastSeenAt: "2026-12-28T11:30:00.000Z",
      topics: ["politics"],
      bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} },
      scores,
      lifecycle: "settled",
      confidence: 0.8,
      summary: `Summary: ${rep.title}`,
    });
    const clusters = [
      mkCluster("cl_uk", ukStory, { virality: 40, memeability: 70, freshness: 80, risk: 10, diversity: 40 }),
      mkCluster("cl_global", globalStory, { virality: 100, memeability: 100, freshness: 30, risk: 10, diversity: 10 }),
    ];
    const storiesById = new Map<string, Story>([
      [ukStory.id, ukStory],
      [globalStory.id, globalStory],
    ]);
    const common = {
      clusters,
      storiesById,
      sourceNameBySource: { "bbc-news": "BBC News", "the-guardian": "The Guardian" },
      trustTierBySource: { "bbc-news": 1, "the-guardian": 2 },
      now: NOW,
    };
    const ukRanked = rankClusters({ ...common, preset: "uk-audience" });
    expect(ukRanked.items[0].clusterId).toBe("cl_uk");
    expect(ukRanked.items[0].contributions.some((c) => c.factor === "ukRelevance" && c.contribution > 0)).toBe(true);
    expect(ukRanked.weights.ukRelevance).toBeCloseTo(0.3, 2);
    const memeRanked = rankClusters({ ...common, preset: "meme-hunt" });
    expect(memeRanked.items[0].clusterId).toBe("cl_global"); // global virality wins without UK weighting

    // API/brief exposure
    const store = new MemoryStore({ stories: [ukStory, globalStory], clusters, apiKeys: [] });
    return harness(store).then(async ({ req }) => {
      const doss = await req("GET", `/api/v1/stories/${ukStory.id}`);
      expect(doss.json.story.ukRelevance.score).toBeGreaterThan(0);
      expect(doss.json.story.ukRelevance.evidence.length).toBeGreaterThan(0);
      const brief = await req("GET", `/api/v1/stories/${ukStory.id}/brief?preset=uk-audience`);
      expect(brief.status).toBe(200);
      expect(brief.json.brief.ukRelevance.score).toBe(doss.json.story.ukRelevance.score);
      expect(brief.json.ukRelevance.score).toBe(doss.json.story.ukRelevance.score);
      const feed = await req("GET", "/api/v1/feed?preset=uk-audience");
      expect(feed.json.items[0].ukRelevance).toBeTruthy();
    });
  });
});

describe("Original-language provenance in the story bundle (PRJ-5697)", () => {
  it("records original headline/language, translation method and never marks translated quotes verbatim-verified", () => {
    const en = normalizeArticle({ item: item(), feed: bbcFeed, publisher: bbcPubBase }, { now: NOW })!;
    expect(en.translation).toMatchObject({
      originalHeadline: en.title,
      originalLanguage: "en",
      targetLanguage: "en",
      translated: false,
      translationStatus: "not_translated",
      modelVersion: "none-v1",
      quoteWithCare: false,
      quoteVerification: "verbatim_source_language",
    });
    const cy = normalizeArticle(
      {
        item: item({
          title: "Mae'r cyngor wedi cymeradwyo'r gyllideb newydd",
          excerpt: "Bydd y llywodraeth yn cyhoeddi rheolau newydd ar gyfer ysgolion a phobl Cymru.",
          url: "https://www.bbc.co.uk/news/welsh-budget",
          guid: "cy-1",
          language: "cy",
        }),
        feed: bbcFeed,
        publisher: bbcPubBase,
      },
      { now: NOW },
    )!;
    expect(cy.language).toBe("cy");
    expect(cy.translation).toMatchObject({
      originalHeadline: "Mae'r cyngor wedi cymeradwyo'r gyllideb newydd",
      originalLanguage: "cy",
      targetLanguage: "en",
      translated: true,
      translationStatus: "original_preserved",
      modelVersion: "none-v1",
      quoteWithCare: true,
      quoteVerification: "unverified_translation",
    });
    expect(cy.translation!.quoteVerification).not.toBe("verbatim_source_language"); // quote-with-care flag
    expect(StorySchema.safeParse(cy).success).toBe(true);
    for (const s of [en, cy]) {
      if (s.translation!.translated) {
        expect(s.translation!.quoteWithCare).toBe(true);
        expect(s.translation!.quoteVerification).toBe("unverified_translation");
      } else {
        expect(s.translation!.quoteWithCare).toBe(false);
      }
    }
  });

  it("exposes translation provenance in dossier, feed and brief contract payloads", async () => {
    const cy = normalizeArticle(
      {
        item: item({
          title: "Mae'r cyngor wedi cymeradwyo'r gyllideb newydd",
          excerpt: "Bydd y llywodraeth yn cyhoeddi rheolau newydd ar gyfer ysgolion a phobl Cymru.",
          url: "https://www.bbc.co.uk/news/welsh-budget-2",
          guid: "cy-2",
          language: "cy",
        }),
        feed: bbcFeed,
        publisher: bbcPubBase,
      },
      { now: NOW },
    )!;
    const cluster = singleCluster("cl_cy1", cy);
    cy.clusterId = cluster.id;
    const store = new MemoryStore({ stories: [cy], clusters: [cluster], apiKeys: [] });
    const { req } = await harness(store);
    const doss = await req("GET", `/api/v1/stories/${cy.id}?mode=full`);
    expect(doss.json.story.translation.quoteWithCare).toBe(true);
    expect(doss.json.story.translation.quoteVerification).toBe("unverified_translation");
    expect(doss.json.story.geo).toBeTruthy();
    const brief = await req("GET", `/api/v1/stories/${cy.id}/brief?preset=meme-hunt`);
    expect(brief.json.brief.translation).toMatchObject({
      originalLanguage: "cy",
      translated: true,
      quoteWithCare: true,
      quoteVerification: "unverified_translation",
      modelVersion: "none-v1",
    });
    expect(brief.json.translation.quoteWithCare).toBe(true);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].translation.quoteVerification).toBe("unverified_translation");
  });
});

describe("Calibration dataset card (PRJ-5819)", () => {
  it("publishes provenance, agreement thresholds and limitations for every eval fixture", () => {
    const cardPath = path.join(root, "docs/legal/CALIBRATION_DATASET_CARD.md");
    expect(existsSync(cardPath)).toBe(true);
    const card = readFileSync(cardPath, "utf8");
    for (const f of ["bias-eval.json", "emotion-calibration.json", "meme-safety.json", "injection.json", "golden-clusters.json", "golden-parse.json", "summary-snapshots.json"]) {
      expect(existsSync(path.join(root, "fixtures/evals", f)), f).toBe(true);
      expect(card, f).toContain(f);
    }
    expect(card).toContain("## Datasets and provenance");
    expect(card).toContain("## Labelling and adjudication process");
    expect(card).toContain("## Limitations");
    expect(card).toContain("## Measured agreement and acceptance thresholds");
    expect(card).toContain("Cohen's kappa");
    expect(card).toContain("0.70");
    expect(card).toContain("0.90");
    expect(card).toContain("Limitations");
    expect(card).toContain("estimates, not verdicts");
  });
});
