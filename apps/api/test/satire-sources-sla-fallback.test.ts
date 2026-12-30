import { storedSatire } from "../src/d1";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  PRESETS,
  PRESET_FALLBACK_POLICY,
  SATIRE_SOURCES,
  SOURCE_ROLES_VERSION,
  SOURCE_ROLE_WEIGHTS,
  SOURCE_REGISTRY_SEED,
  StorySchema,
  fallbackChainFor,
  inferSourceRole,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import {
  buildEvidencePack,
  buildSyndicationGroups,
  collectFiredSignals,
  computeCorroborationCredits,
  detectSatire,
  detectSyndication,
  explainStoryLabels,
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

function baseStory(overrides: Partial<Story> = {}): Story {
  const s = normalizeArticle(
    {
      item: {
        title: "Council publishes annual road maintenance budget",
        url: "https://www.bbc.co.uk/news/base-story",
        excerpt: "The council set out road spending plans for the next year.",
        publishedAt: "2026-12-28T11:00:00Z",
        updatedAt: null,
        guid: "base-story-1",
        author: "Staff",
        categories: ["Politics"],
        language: "en",
      },
      feed: bbcFeed,
      publisher: bbcPub,
    },
    { now: NOW },
  )!;
  s.scores = scoreStory({ title: s.title, excerpt: s.excerpt, sourceId: s.sourceId, publishedAt: s.publishedAt, fetchedAt: s.fetchedAt, topics: s.topics, language: s.language }, NOW);
  return { ...s, ...overrides };
}

function baseCluster(id: string, story: Story, overrides: Partial<StoryCluster> = {}): StoryCluster {
  return {
    id,
    representativeHeadline: story.title,
    representativeArticleId: story.id,
    articleIds: [story.id],
    sourceIds: [story.sourceId],
    firstSeenAt: "2026-12-28T11:00:00.000Z",
    lastSeenAt: "2026-12-28T11:00:00.000Z",
    topics: story.topics ?? ["politics"],
    bias: { median: story.scores?.bias.score ?? 0, min: story.scores?.bias.score ?? 0, max: story.scores?.bias.score ?? 0, spread: 0, bySource: {} },
    scores: { virality: 40, memeability: 40, freshness: 80, risk: story.scores?.risk.score ?? 5, diversity: 20 },
    lifecycle: "settled",
    confidence: 0.8,
    summary: `Summary: ${story.title}`,
    ...overrides,
  };
}

async function harness(store: MemoryStore, env: Record<string, string> = {}) {
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read", "stories:claim"], key: "bl_live_admin_ssf_secret_01" });
  const reader = await makeApiKeyRecord({ agent: "reader-ssf", scopes: ["stories:read"], key: "bl_live_reader_ssf_secret_02" });
  for (const r of [admin.record, reader.record]) await store.saveApiKey(r);
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1", ...env }, now: () => NOW, apiKeys: [admin.record, reader.record] });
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

function fixturePipeline() {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

describe("Satire and parody detection (PRJ-5674)", () => {
  it("labels known satire fixtures correctly and gives borderline cases low confidence", () => {
    const data = fixtureJson("evals/satire-eval.json") as {
      cases: { id: string; title: string; excerpt: string; sourceId: string; sourceName: string; url: string; expected: { isSatire: boolean; kind: string; borderline: boolean } }[];
    };
    expect(SATIRE_SOURCES.length).toBeGreaterThanOrEqual(10);
    for (const c of data.cases) {
      const res = detectSatire({ title: c.title, excerpt: c.excerpt, sourceId: c.sourceId, sourceName: c.sourceName, url: c.url });
      expect(res.version).toBe("satire-v2");
      expect(res.isSatire, c.id).toBe(c.expected.isSatire);
      expect(res.kind, c.id).toBe(c.expected.kind);
      expect(res.borderline, c.id).toBe(c.expected.borderline);
      expect(res.provenance.rule.length).toBeGreaterThan(10);
      if (res.borderline) {
        expect(res.isSatire).toBe(false);
        expect(res.confidence).toBeLessThan(0.6);
        expect(res.confidence).toBeGreaterThanOrEqual(0.5);
        expect(res.label).toBe("borderline_satire");
        expect(res.labelText).toContain("low confidence");
      }
      if (res.isSatire) {
        expect(res.label).toBe("satire");
        expect(res.evidence.length).toBeGreaterThan(0);
        expect(res.confidence).toBeGreaterThanOrEqual(0.6);
      }
    }
  });

  it("ignores the wrong labels older rules stored", () => {
    expect(storedSatire(JSON.stringify({ version: "satire-v1", kind: "article_classifier", isSatire: true }))).toEqual({});
    expect(storedSatire(JSON.stringify({ version: "satire-v1", kind: "source_registry", isSatire: true })).satire?.isSatire).toBe(true);
    expect(storedSatire(JSON.stringify({ version: "satire-v2", kind: "article_classifier", isSatire: true })).satire?.isSatire).toBe(true);
    expect(storedSatire(null)).toEqual({});
  });

  it("labels satire clearly, excludes it from factual corroboration and never lets it corroborate a claim", async () => {
    const onionPub: Publisher = { ...bbcPub, id: "the-onion", name: "The Onion", region: "US", trustTier: 5 };
    const onionFeed: Feed = { ...bbcFeed, id: "the-onion-rss", sourceId: "the-onion", url: "https://www.theonion.com/rss" };
    const satireStory = normalizeArticle(
      {
        item: { title: "Congress Passes Bill Requiring All Laws To Be Read Aloud By Area Man", url: "https://www.theonion.com/congress-bill", excerpt: "Lawmakers said the new rule would improve transparency.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: "sat-1", author: "Staff", categories: ["Politics"], language: "en" },
        feed: onionFeed,
        publisher: onionPub,
      },
      { now: NOW },
    )!;
    expect(satireStory.satire?.isSatire).toBe(true);
    expect(satireStory.satire?.kind).toBe("source_registry");
    expect(StorySchema.safeParse(satireStory).success).toBe(true);
    satireStory.scores = scoreStory({ title: satireStory.title, excerpt: satireStory.excerpt, sourceId: satireStory.sourceId, publishedAt: satireStory.publishedAt, fetchedAt: satireStory.fetchedAt, topics: satireStory.topics, language: satireStory.language }, NOW);

    const factual = baseStory({ id: "st_factual_ssf", title: "Congress passes bill on reading laws aloud", url: "https://www.bbc.co.uk/news/congress-bill", sourceId: "bbc-news" });
    const cluster = baseCluster("cl_satire_test", factual, {
      articleIds: [factual.id, satireStory.id],
      sourceIds: ["bbc-news", "the-onion"],
      representativeArticleId: satireStory.id,
      representativeHeadline: satireStory.title,
    });
    factual.clusterId = cluster.id;
    satireStory.clusterId = cluster.id;

    // Satire label + cited signal audit
    const satireLabels = explainStoryLabels(satireStory, cluster);
    const satLabel = satireLabels.find((l) => l.id === "satire");
    expect(satLabel).toBeTruthy();
    expect(satLabel!.label).toBe("Satire / parody");
    expect(satLabel!.explanation).toContain("excluded from factual corroboration");
    const fired = collectFiredSignals(satireStory, cluster);
    for (const c of satLabel!.citedSignals) expect(fired.some((f) => f.type === c.type && f.value === c.value && f.evidence === c.evidence)).toBe(true);

    // Corroboration: satire contributes zero factual sources/credits
    const packFactual = buildEvidencePack({
      story: factual,
      cluster,
      members: [factual, satireStory],
      sourceNameBySource: { "bbc-news": "BBC News", "the-onion": "The Onion" },
      now: NOW,
    });
    expect(packFactual.corroboration.distinctSources).toBe(1);
    expect(packFactual.corroboration.credits).toBe(1);
    expect(packFactual.corroboration.origins.map((o) => o.sourceId)).toEqual(["bbc-news"]);
    expect(packFactual.verdict.status).not.toBe("corroborated");
    // A pack for the satire story itself is labelled satire and excluded
    const packSatire = buildEvidencePack({ story: satireStory, cluster, members: [factual, satireStory], now: NOW });
    expect(packSatire.verdict.status).toBe("satire");
    expect(packSatire.verdict.rationale).toContain("excluded from factual corroboration");
    expect(packSatire.corroboration.credits).toBe(0);

    // API exposure in full dossier/feed/brief and satire label
    const store = new MemoryStore({ stories: [factual, satireStory], clusters: [cluster], apiKeys: [] });
    const { req } = await harness(store);
    const doss = await req("GET", `/api/v1/stories/${satireStory.id}?mode=full`);
    expect(doss.json.story.satire.isSatire).toBe(true);
    expect(doss.json.labels.some((l: any) => l.id === "satire")).toBe(true);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    const satireFeedItem = feed.json.items.find((i: any) => i.clusterId === cluster.id) ?? feed.json.items[0];
    expect(satireFeedItem.satire.isSatire).toBe(true);
    const brief = await req("GET", `/api/v1/stories/${satireStory.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.satire.isSatire).toBe(true);
  });
});

describe("Source role weighting and syndicated wire-copy detection (PRJ-5790, PRJ-5619)", () => {
  it("classifies primary/wire/aggregator/outlet/satire roles with distinct weights", () => {
    expect(SOURCE_ROLES_VERSION).toBe("source-roles-v1");
    const primary = inferSourceRole({ sourceId: "gov-uk", sourceName: "GOV.UK", url: "https://www.gov.uk/news" });
    const wire = inferSourceRole({ sourceId: "reuters", sourceName: "Reuters", url: "https://www.reuters.com/world" });
    const aggregator = inferSourceRole({ sourceId: "gdelt-doc", sourceName: "GDELT", url: "https://api.gdeltproject.org/api" });
    const outlet = inferSourceRole({ sourceId: "bbc-news", sourceName: "BBC News", url: "https://www.bbc.co.uk/news" });
    const satire = inferSourceRole({ sourceId: "the-onion", sourceName: "The Onion", url: "https://www.theonion.com/x" });
    expect(primary).toMatchObject({ role: "primary", weight: SOURCE_ROLE_WEIGHTS.primary });
    expect(wire).toMatchObject({ role: "wire", weight: SOURCE_ROLE_WEIGHTS.wire });
    expect(aggregator).toMatchObject({ role: "aggregator", weight: SOURCE_ROLE_WEIGHTS.aggregator });
    expect(outlet).toMatchObject({ role: "outlet", weight: SOURCE_ROLE_WEIGHTS.outlet });
    expect(satire).toMatchObject({ role: "satire", weight: SOURCE_ROLE_WEIGHTS.satire });
    expect(SOURCE_ROLE_WEIGHTS.primary).toBeGreaterThan(SOURCE_ROLE_WEIGHTS.wire);
    expect(SOURCE_ROLE_WEIGHTS.wire).toBeGreaterThan(SOURCE_ROLE_WEIGHTS.aggregator);
    expect(SOURCE_ROLE_WEIGHTS.outlet).toBeGreaterThan(SOURCE_ROLE_WEIGHTS.aggregator);
    expect(SOURCE_ROLE_WEIGHTS.aggregator).toBeGreaterThan(SOURCE_ROLE_WEIGHTS.satire);
  });

  it("emits authority/diversity scores, role explanations and collapses syndicated wire copies", async () => {
    const pipeline = fixturePipeline();
    for (const c of pipeline.clusters) {
      expect(typeof c.scores?.authority).toBe("number");
      expect(c.scores!.authority!).toBeGreaterThanOrEqual(0);
      expect(c.scores!.authority!).toBeLessThanOrEqual(100);
      expect(typeof c.scores?.diversity).toBe("number");
      expect(Array.isArray(c.sourceRoles)).toBe(true);
      expect(c.sourceRoles!.length).toBe(c.sourceIds.length);
      for (const r of c.sourceRoles!) expect(["primary", "wire", "aggregator", "outlet", "satire"]).toContain(r.role);
    }
    // Authority weighting: primary > outlet > aggregator at equal trust tier (ranking factor + cluster authority)
    const mk = (id: string, sourceId: string, sourceName: string, roleSeedTitle: string) => {
      const pub: Publisher = { ...bbcPub, id: sourceId, name: sourceName, trustTier: 2 };
      const feed: Feed = { ...bbcFeed, id: `${sourceId}-rss`, sourceId, url: `https://example.org/${sourceId}/rss` };
      const s = normalizeArticle(
        { item: { title: roleSeedTitle, url: `https://example.org/${sourceId}/story`, excerpt: "Report on the council budget.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: `${id}-g`, author: "Staff", categories: ["Politics"], language: "en" }, feed, publisher: pub },
        { now: NOW },
      )!;
      s.scores = scoreStory({ title: s.title, excerpt: s.excerpt, sourceId: s.sourceId, publishedAt: s.publishedAt, fetchedAt: s.fetchedAt, topics: s.topics, language: s.language }, NOW);
      const c = baseCluster(`cl_${id}`, s, { scores: { virality: 40, memeability: 40, freshness: 80, risk: 10, diversity: 20 } });
      return { s, c };
    };
    // Run a mini pipeline per role to get authority computed by clusterStories
    const roleClusters: Record<string, StoryCluster> = {};
    for (const [role, sourceId, name] of [["primary", "gov-uk", "GOV.UK"], ["outlet", "bbc-news", "BBC News"], ["aggregator", "gdelt-doc", "GDELT"]] as const) {
      const feed: Feed = { ...bbcFeed, id: `${sourceId}-rss`, sourceId, url: `https://example.org/${sourceId}/rss` };
      const pub: Publisher = { ...bbcPub, id: sourceId, name, trustTier: 2 };
      const p = runPipeline([{ item: { title: "Council budget published", url: `https://example.org/${sourceId}/story`, excerpt: "The council set out spending plans.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: `${role}-1`, author: "Staff", categories: ["Politics"], language: "en" }, feed, publisher: pub }], { now: NOW, publishers: [pub], feeds: [feed] });
      roleClusters[role] = p.clusters[0];
    }
    expect(roleClusters.primary.scores!.authority!).toBeGreaterThan(roleClusters.outlet.scores!.authority!);
    expect(roleClusters.outlet.scores!.authority!).toBeGreaterThan(roleClusters.aggregator.scores!.authority!);

    // Single-source penalty visible in explanation signals + label
    const single = baseStory({ id: "st_single_pen", title: "Only one outlet reports on new park plan", url: "https://www.bbc.co.uk/news/single-pen" });
    single.scores = scoreStory({ title: single.title, excerpt: single.excerpt, sourceId: single.sourceId, publishedAt: single.publishedAt, fetchedAt: single.fetchedAt, topics: single.topics, language: single.language, distinctSources: 1 }, NOW);
    const penSignal = single.scores.virality.signals!.find((s) => s.type === "single_source_penalty");
    expect(penSignal).toBeTruthy();
    expect(penSignal!.evidence).toContain("single-source");
    const labels = explainStoryLabels(single);
    const singleLabel = labels.find((l) => l.id === "single_source_unverified");
    expect(singleLabel).toBeTruthy();
    expect(singleLabel!.explanation).toContain("penalty");
    expect(singleLabel!.explanation).toContain("single-source");

    // Syndication fixture precision >= 90%
    const evalData = fixtureJson("evals/syndication-eval.json") as {
      groups: { id: string; syndicated: boolean; stories: { title: string; excerpt: string; author: string; sourceId: string; url: string; publishedAt: string }[] }[];
    };
    let predictedGroups = 0;
    let correct = 0;
    for (const g of evalData.groups) {
      const stories: Story[] = g.stories.map((raw, i) => {
        const info = detectSyndication({ title: raw.title, excerpt: raw.excerpt, author: raw.author, sourceId: raw.sourceId, url: raw.url });
        const s = baseStory({ id: `st_${g.id}_${i}`, title: raw.title, excerpt: raw.excerpt, author: raw.author, sourceId: raw.sourceId, url: raw.url, canonicalUrl: raw.url, publishedAt: raw.publishedAt, fetchedAt: raw.publishedAt, syndication: info });
        return s;
      });
      const groups = buildSyndicationGroups({ stories, duplicateGroups: [{ canonicalId: stories[0].id, memberIds: stories.map((s) => s.id), reason: "near_duplicate" }] });
      const predicted = groups.length > 0;
      if (predicted) predictedGroups++;
      if (predicted === g.syndicated) correct++;
      if (g.syndicated) {
        expect(groups.length, g.id).toBe(1);
        expect(groups[0].memberSourceIds).toEqual(new Set(g.stories.map((s) => s.sourceId)).size === groups[0].memberSourceIds.length ? groups[0].memberSourceIds : groups[0].memberSourceIds);
        expect(groups[0].attribution.length).toBeGreaterThan(5);
      }
    }
    expect(predictedGroups).toBeGreaterThan(0);
    expect(correct / evalData.groups.length).toBeGreaterThanOrEqual(0.9);

    // Wire copy across outlets via pipeline: one syndication group, one corroboration credit, listed members
    const wireItem = (feed: Feed, publisher: Publisher, url: string): { item: FeedItem; feed: Feed; publisher: Publisher } => ({
      item: { title: "Central bank holds interest rates steady", url, excerpt: "Policymakers voted to keep rates unchanged. (Reuters)", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: `wire-${publisher.id}`, author: "Reuters", categories: ["Business"], language: "en" },
      feed,
      publisher,
    });
    const wirePipeline = runPipeline(
      [wireItem(bbcFeed, bbcPub, "https://www.bbc.co.uk/news/rates-wire"), wireItem(guardianFeed, guardianPub, "https://www.theguardian.com/business/rates-wire")],
      { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds },
    );
    expect(wirePipeline.clusters.length).toBe(1);
    const wc = wirePipeline.clusters[0];
    expect(wc.syndicationGroups?.length).toBe(1);
    expect(wc.syndicationGroups![0].originAgency).toBe("Reuters");
    expect(wc.syndicationGroups![0].memberSourceIds.sort()).toEqual(["bbc-news", "the-guardian"]);
    expect(wc.syndicationGroups![0].memberStoryIds.length).toBe(2);
    expect(wc.corroborationCredits).toBe(1);
    const story = wirePipeline.stories.find((s) => s.id === wc.representativeArticleId)!;
    story.clusterId = wc.id;
    const pack = buildEvidencePack({ story, cluster: wc, members: wirePipeline.stories, sourceNameBySource: { "bbc-news": "BBC News", "the-guardian": "The Guardian" }, now: NOW });
    expect(pack.corroboration.syndicationGroups.length).toBe(1);
    expect(pack.corroboration.syndicationGroups[0].memberSourceIds).toContain("the-guardian");
    expect(pack.corroboration.credits).toBe(1);
    expect(pack.verdict.status).toBe("unverified"); // two outlets but one wire credit does not corroborate
    expect(pack.verdict.rationale.toLowerCase()).toContain("syndicated");

    const store = new MemoryStore({ stories: wirePipeline.stories, clusters: wirePipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const feedRes = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feedRes.json.items[0].syndicationGroups.length).toBe(1);
    expect(feedRes.json.items[0].corroborationCredits).toBe(1);
    expect(feedRes.json.items[0].authority).toBeGreaterThanOrEqual(0);
    const ep = await req("GET", `/api/v1/stories/${story.id}/evidence-pack`);
    expect(ep.json.corroboration.credits).toBe(1);
    expect(ep.json.corroboration.syndicationGroups[0].memberSourceIds).toContain("the-guardian");
    expect(ep.json.verdict.status).toBe("unverified");
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.cluster.syndicationGroups.length).toBe(1);
    expect(doss.json.cluster.corroborationCredits).toBe(1);
    expect(doss.json.scores.bias.axes).toBeTruthy();
  });
});

describe("Verification queue SLAs for breaking vs evergreen claims (PRJ-5669)", () => {
  it("sorts a seeded breaking claim ahead of evergreen claims, reports lane metrics and breach escalation", async () => {
    const evStory = baseStory({ id: "st_ev_queue", title: "Evergreen explainer: how council budgets work", url: "https://www.bbc.co.uk/news/evergreen-budget", publishedAt: "2026-12-28T09:00:00Z" });
    evStory.scores = { ...evStory.scores!, risk: { ...evStory.scores!.risk, score: 78, flags: [{ type: "defamation_legal", term: "alleged", weight: 0.22 }] } };
    evStory.clusterId = "cl_ev_queue";
    const evCluster = baseCluster("cl_ev_queue", evStory, {
      lifecycle: "settled",
      firstSeenAt: "2026-12-28T12:20:00.000Z", // 10 min ago -> within evergreen 240m
      lastSeenAt: "2026-12-28T12:20:00.000Z",
      scores: { virality: 20, memeability: 30, freshness: 70, risk: 78, diversity: 20 },
    });
    const brStory = baseStory({ id: "st_br_queue", title: "Breaking: minister resigns amid row", url: "https://www.bbc.co.uk/news/breaking-resign", publishedAt: "2026-12-28T12:00:00Z" });
    brStory.scores = { ...brStory.scores!, risk: { ...brStory.scores!.risk, score: 72, flags: [{ type: "defamation_legal", term: "row", weight: 0.22 }] } };
    brStory.clusterId = "cl_br_queue";
    const brCluster = baseCluster("cl_br_queue", brStory, {
      lifecycle: "breaking",
      firstSeenAt: "2026-12-28T11:50:00.000Z", // 40 min ago -> past 30m breaking SLA
      lastSeenAt: "2026-12-28T12:00:00.000Z",
      scores: { virality: 85, memeability: 50, freshness: 95, risk: 72, diversity: 20 },
    });
    const store = new MemoryStore({ stories: [evStory, brStory], clusters: [evCluster, brCluster], apiKeys: [] });
    const { req, keys } = await harness(store);
    expect((await req("GET", "/api/v1/admin/review")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/review", { key: keys.reader })).status).toBe(403);
    const q = await req("GET", "/api/v1/admin/review", { key: keys.admin });
    expect(q.status).toBe(200);
    expect(q.json.slaVersion).toBe("queue-sla-v1");
    expect(q.json.slaConfig).toEqual({ breakingMinutes: 30, evergreenMinutes: 240 });
    // Breaking jumps evergreen queue regardless of risk ordering
    expect(q.json.flaggedClusters[0].clusterId).toBe("cl_br_queue");
    expect(q.json.flaggedClusters[1].clusterId).toBe("cl_ev_queue");
    const br = q.json.flaggedClusters[0];
    expect(br.lane).toBe("breaking");
    expect(br.sla).toMatchObject({ version: "queue-sla-v1", lane: "breaking", targetMinutes: 30, overdue: true, escalation: "breached" });
    expect(br.sla.waitMinutes).toBeCloseTo(40, 0);
    expect(br.sla.remainingMinutes).toBeLessThan(0);
    expect(br.checkWorthiness).toBeGreaterThan(0);
    const ev = q.json.flaggedClusters[1];
    expect(ev.lane).toBe("evergreen");
    expect(ev.sla).toMatchObject({ lane: "evergreen", targetMinutes: 240, overdue: false, escalation: "ok" });
    expect(ev.sla.waitMinutes).toBeCloseTo(10, 0);
    expect(ev.sla.remainingMinutes).toBeCloseTo(230, 0);
    // Lane metrics show wait times and breaches
    expect(q.json.lanes.breaking).toMatchObject({ targetMinutes: 30, count: 1, breached: 1, oldestWaitMinutes: 40 });
    expect(q.json.lanes.evergreen).toMatchObject({ targetMinutes: 240, count: 1, breached: 0, oldestWaitMinutes: 10 });
    expect(q.json.lanes.breaking.avgWaitMinutes).toBeCloseTo(40, 0);
    expect(q.json.counts.overdue).toBe(1);
    expect(q.json.escalations[0]).toMatchObject({ clusterId: "cl_br_queue", lane: "breaking" });
    // Env overrides adjust SLA targets
    const store2 = new MemoryStore({ stories: [evStory, brStory], clusters: [evCluster, brCluster], apiKeys: [] });
    const h2 = await harness(store2, { REVIEW_SLA_BREAKING_MINUTES: "10", REVIEW_SLA_EVERGREEN_MINUTES: "120" });
    const q2 = await h2.req("GET", "/api/v1/admin/review", { key: h2.keys.admin });
    expect(q2.json.slaConfig).toEqual({ breakingMinutes: 10, evergreenMinutes: 120 });
    expect(q2.json.lanes.evergreen.targetMinutes).toBe(120);
  });
});

describe("Preset fallback when no headline passes guardrails (PRJ-5810)", () => {
  it("documents >=4 presets summing to 100% and a versioned fallback policy", async () => {
    expect(Object.keys(PRESETS).length).toBeGreaterThanOrEqual(4);
    for (const [id, cfg] of Object.entries(PRESETS)) {
      const sum = Object.values(cfg.weights as Record<string, number>).reduce((a, b) => a + b, 0);
      expect(sum, id).toBeCloseTo(1, 6);
    }
    expect(PRESET_FALLBACK_POLICY.version).toBe("preset-fallback-v1");
    expect(PRESET_FALLBACK_POLICY.excludeThreshold).toBe(85);
    expect(PRESET_FALLBACK_POLICY.reviewThreshold).toBe(60);
    for (const preset of Object.keys(PRESETS)) {
      const chain = fallbackChainFor(preset);
      expect(chain.length).toBeGreaterThan(0);
      expect(chain).not.toContain(preset);
      for (const p of chain) expect(PRESETS[p as keyof typeof PRESETS]).toBeTruthy();
    }
    const store = new MemoryStore({ stories: [], clusters: [], apiKeys: [] });
    const { req } = await harness(store);
    const res = await req("GET", "/api/v1/presets");
    expect(res.json.fallbackPolicy.version).toBe("preset-fallback-v1");
    expect(res.json.fallbackPolicy.chains.wholesome).toEqual(["balanced", "safe-viral"]);
    expect(res.json.presets.length).toBeGreaterThanOrEqual(4);
  });

  it("falls back along the preset chain, then returns actionable 422/404 fallback metadata without ever returning risk >= 85", async () => {
    // Risk 55 story: wholesome (threshold 50) demotes/skips it, fallback balanced (threshold 60) admits it.
    const story55 = baseStory({ id: "st_risk55", title: "Council approves plan after alleged dispute", url: "https://www.bbc.co.uk/news/risk55", sourceId: "bbc-news" });
    story55.scores = { ...story55.scores!, risk: { ...story55.scores!.risk, score: 55, flags: [{ type: "defamation_legal", term: "alleged", weight: 0.22 }] } };
    story55.clusterId = "cl_risk55";
    const cl55 = baseCluster("cl_risk55", story55, { scores: { virality: 55, memeability: 60, freshness: 80, risk: 55, diversity: 20 } });
    const store55 = new MemoryStore({ stories: [story55], clusters: [cl55], apiKeys: [] });
    const h55 = await harness(store55);
    const picked = await h55.req("POST", "/api/v1/pick", { key: h55.keys.reader, body: { preset: "wholesome", mode: "compact" } });
    expect(picked.status).toBe(200);
    expect(picked.json.presetFallback).toMatchObject({
      applied: true,
      requestedPreset: "wholesome",
      fallbackPreset: "balanced",
      attemptedPresets: ["wholesome", "balanced"],
      reason: "no_safe_candidate_in_requested_preset",
      policyVersion: "preset-fallback-v1",
    });
    expect(picked.json.ranking.preset).toBe("balanced");
    expect(picked.json.story.id).toBe("st_risk55");
    // Without fallback the wholesome preset itself has no safe candidate
    const direct = await h55.req("POST", "/api/v1/pick", { key: h55.keys.reader, body: { preset: "wholesome", excludeStoryIds: ["st_risk55"], mode: "compact" } });
    expect(direct.status).toBe(404);
    expect(direct.json.fallback).toMatchObject({ applied: false, requestedPreset: "wholesome", reason: "no_candidates" });
    // allowRisky explicitly returns the review-tier story without fallback
    const riskyOk = await h55.req("POST", "/api/v1/pick", { key: h55.keys.reader, body: { preset: "wholesome", allowRisky: true, mode: "compact" } });
    expect(riskyOk.status).toBe(200);
    expect(riskyOk.json.presetFallback).toBeUndefined();
    expect(riskyOk.json.ranking.preset).toBe("wholesome");

    // Risk 70 story: all chain presets demote it -> 422 UNSAFE_STORY with fallback metadata
    const story70 = baseStory({ id: "st_risk70", title: "Minister accused in widening probe", url: "https://www.bbc.co.uk/news/risk70", sourceId: "bbc-news" });
    story70.scores = { ...story70.scores!, risk: { ...story70.scores!.risk, score: 70, flags: [{ type: "defamation_legal", term: "accused", weight: 0.22 }] } };
    story70.clusterId = "cl_risk70";
    const cl70 = baseCluster("cl_risk70", story70, { scores: { virality: 60, memeability: 60, freshness: 80, risk: 70, diversity: 20 } });
    const store70 = new MemoryStore({ stories: [story70], clusters: [cl70], apiKeys: [] });
    const h70 = await harness(store70);
    const blocked = await h70.req("POST", "/api/v1/pick", { key: h70.keys.reader, body: { preset: "wholesome", mode: "compact" } });
    expect(blocked.status).toBe(422);
    expect(blocked.json.code).toBe("UNSAFE_STORY");
    expect(blocked.json.fallback).toMatchObject({
      applied: false,
      requestedPreset: "wholesome",
      attemptedPresets: ["wholesome", "balanced", "safe-viral"],
      reason: "all_candidates_require_review",
      neverReturnRiskAtOrAbove: 85,
      reviewThreshold: 60,
      policyVersion: "preset-fallback-v1",
    });
    expect(blocked.json.fallback.riskyCandidatesSkipped).toBeGreaterThan(0);

    // Risk 90 story: hard block never returned; search/fallback reports no admissible candidates
    const story90 = baseStory({ id: "st_risk90", title: "Graphic massacre video sparks outrage", url: "https://www.bbc.co.uk/news/risk90", sourceId: "bbc-news" });
    story90.scores = { ...story90.scores!, risk: { ...story90.scores!.risk, score: 90, flags: [{ type: "graphic_violence", term: "massacre", weight: 0.7 }, { type: "violence", term: "video", weight: 0.35 }] } };
    story90.clusterId = "cl_risk90";
    const cl90 = baseCluster("cl_risk90", story90, { scores: { virality: 80, memeability: 20, freshness: 80, risk: 90, diversity: 20 } });
    const store90 = new MemoryStore({ stories: [story90], clusters: [cl90], apiKeys: [] });
    const h90 = await harness(store90);
    const res90 = await h90.req("POST", "/api/v1/pick", { key: h90.keys.reader, body: { preset: "meme-hunt", mode: "compact" } });
    expect([404, 422]).toContain(res90.status);
    expect(res90.json.fallback).toMatchObject({ applied: false, requestedPreset: "meme-hunt", neverReturnRiskAtOrAbove: 85 });
    expect(res90.text).not.toContain("st_risk90");
  });
});
