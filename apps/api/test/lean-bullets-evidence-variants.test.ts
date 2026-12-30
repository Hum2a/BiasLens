import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  FRAMING_LEAN_ANCHORS,
  INSTITUTIONAL_TRUST_ANCHORS,
  LEAN_AXES_VERSION,
  NEUTRAL_LEAN_MIDPOINT,
  SOURCE_REGISTRY_SEED,
  StorySchema,
  TOPIC_LEAN_ANCHORS,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import {
  buildClusterBullets,
  buildEvidencePack,
  buildSummaryVariants,
  computeLeanAxes,
  EVIDENCE_PACK_TOKEN_BUDGET,
  estimateTokens,
  normalizeArticle,
  runPipeline,
  scoreStory,
  verifyBulletCitations,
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

function fixturePipeline() {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

function makeCluster(id: string, story: Story, overrides: Partial<StoryCluster> = {}): StoryCluster {
  return {
    id,
    representativeHeadline: story.title,
    representativeArticleId: story.id,
    articleIds: [story.id],
    sourceIds: [story.sourceId],
    firstSeenAt: NOW.toISOString(),
    lastSeenAt: NOW.toISOString(),
    topics: story.topics ?? [],
    bias: story.scores?.bias
      ? { median: story.scores.bias.score, min: story.scores.bias.score, max: story.scores.bias.score, spread: 0, bySource: {} }
      : { median: 0, min: 0, max: 0, spread: 0, bySource: {} },
    scores: { virality: 40, memeability: 40, freshness: 80, risk: story.scores?.risk.score ?? 5, diversity: 20 },
    lifecycle: "settled",
    confidence: 0.8,
    summary: `Summary: ${story.title}`,
    ...overrides,
  };
}

async function harness(store: MemoryStore) {
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_lbev_secret_01" });
  await store.saveApiKey(admin.record);
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW, apiKeys: [admin.record] });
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
    return { status: res.status, json, text, headers: res.headers };
  };
  return { req, adminKey: admin.plaintext! };
}

describe("Lean axes rubric, neutral midpoint, topic/framing/trust separation (PRJ-5737, PRJ-5740, PRJ-5743)", () => {
  it("publishes >=20 anchors per band and a rubric doc with calibration thresholds", () => {
    for (const [name, band] of Object.entries(TOPIC_LEAN_ANCHORS)) expect(band.length, `topic ${name}`).toBeGreaterThanOrEqual(20);
    for (const [name, band] of Object.entries(FRAMING_LEAN_ANCHORS)) expect(band.length, `framing ${name}`).toBeGreaterThanOrEqual(20);
    for (const [name, band] of Object.entries(INSTITUTIONAL_TRUST_ANCHORS)) expect(band.length, `trust ${name}`).toBeGreaterThanOrEqual(20);
    const doc = readFileSync(path.join(root, "docs/legal/LEAN_AXES.md"), "utf8");
    expect(doc).toContain(LEAN_AXES_VERSION);
    expect(doc).toContain(">= 20 anchors per band");
    expect(doc).toContain("Topic lean");
    expect(doc).toContain("Framing lean");
    expect(doc).toContain("Institutional trust");
    expect(doc).toContain("Neutral midpoint calibration");
    expect(doc).toContain("<= 20");
    expect(doc).toContain("<= 8");
    expect(NEUTRAL_LEAN_MIDPOINT).toBe(0);
  });

  it("meets MAE and neutral midpoint error thresholds on the calibration set and separates topic from framing", () => {
    const data = fixtureJson("evals/lean-calibration.json") as {
      items: { id: string; title: string; excerpt: string; topicTarget: number; framingTarget: number; trustTarget: number; neutral?: boolean; satire?: boolean }[];
    };
    let topicErr = 0;
    let framingErr = 0;
    let trustErr = 0;
    let neutralErr = 0;
    let neutralCount = 0;
    for (const it of data.items) {
      const axes = computeLeanAxes(it.title, it.excerpt, { satire: it.satire });
      expect(axes.version).toBe("lean-axes-v2");
      expect(axes.neutralMidpoint).toMatchObject({ value: 0, calibrated: true });
      for (const v of [axes.topicLean.score, axes.framingLean.score, axes.institutionalTrust.score]) {
        expect(v).toBeGreaterThanOrEqual(-100);
        expect(v).toBeLessThanOrEqual(100);
      }
      topicErr += Math.abs(axes.topicLean.score - it.topicTarget);
      framingErr += Math.abs(axes.framingLean.score - it.framingTarget);
      trustErr += Math.abs(axes.institutionalTrust.score - it.trustTarget);
      if (it.neutral) {
        neutralCount++;
        neutralErr += Math.abs(axes.topicLean.score - NEUTRAL_LEAN_MIDPOINT);
        expect(axes.topicLean.score).toBe(0);
        expect(axes.framingLean.score).toBe(0);
        expect(axes.topicLean.band).toBe("centre");
      }
    }
    const n = data.items.length;
    const maeTopic = topicErr / n;
    const maeFraming = framingErr / n;
    const maeTrust = trustErr / n;
    expect(maeTopic, `topic MAE ${maeTopic}`).toBeLessThanOrEqual(20);
    expect(maeFraming, `framing MAE ${maeFraming}`).toBeLessThanOrEqual(20);
    expect(maeTrust, `trust MAE ${maeTrust}`).toBeLessThanOrEqual(20);
    expect(neutralCount).toBe(3);
    expect(neutralErr / neutralCount).toBeLessThanOrEqual(8);

    // Separation: same neutral topic, loaded framing -> topic ~0 while framing strongly left, gap >= 30.
    const sep = computeLeanAxes("Shocking scandal: council publishes annual budget report", "The published report sets out figures.");
    expect(sep.topicLean.score).toBe(0);
    expect(sep.framingLean.score).toBeLessThanOrEqual(-50);
    expect(sep.framingVsTopicGap).toBeGreaterThanOrEqual(30);
    expect(sep.separation.interpretation).toContain("diverge");

    // Institutional trust vs distrust bands with anchors
    const trusted = computeLeanAxes("Independent watchdog published official data after audit found verified figures", "Official statistics and an independent review.");
    expect(trusted.institutionalTrust.band).toBe("trust");
    expect(trusted.institutionalTrust.score).toBeGreaterThanOrEqual(50);
    expect(trusted.institutionalTrust.anchors.length).toBeGreaterThan(0);
    const distrusted = computeLeanAxes("Ministers hiding in cover-up as unelected bureaucrats stonewalled inquiry", "Critics allege a whitewash behind closed doors.");
    expect(distrusted.institutionalTrust.band).toBe("distrust");
    expect(distrusted.institutionalTrust.score).toBeLessThanOrEqual(-50);
  });

  it("attaches lean axes to every scored story and exposes them in full dossier, feed and brief", async () => {
    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      expect(s.scores?.bias.axes?.version).toBe("lean-axes-v2");
      expect(s.scores?.bias.axes?.topicLean.score).toBeDefined();
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.scores.bias.axes.version).toBe("lean-axes-v2");
    expect(doss.json.story.scores.bias.axes.framingLean.band).toBeTruthy();
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].leanAxes.version).toBe("lean-axes-v2");
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.leanAxes.version).toBe("lean-axes-v2");
    expect(brief.json.leanAxes.version).toBe("lean-axes-v2");
    // Direct scoring contract
    const scored = scoreStory({ title: "Tax the rich and wealth tax to fund public services", excerpt: "Corporate greed profiteering under fire.", sourceId: "bbc-news", publishedAt: "2026-12-28T11:00:00Z", fetchedAt: "2026-12-28T12:00:00Z", topics: ["politics"], language: "en" }, NOW);
    expect(scored.bias.axes!.topicLean.score).toBeLessThan(0);
  });
});

describe("Grounded cluster bullets: what happened / why it matters / what next (PRJ-5644)", () => {
  it("generates three citation-grounded bullets per cluster and verifies quotes against source text", () => {
    const pipeline = fixturePipeline();
    for (const c of pipeline.clusters) {
      const members = c.articleIds.map((id) => pipeline.stories.find((s) => s.id === id)).filter((s): s is Story => Boolean(s));
      expect(c.bullets?.length).toBe(3);
      expect(c.bullets!.map((b) => b.id)).toEqual(["what_happened", "why_it_matters", "what_next"]);
      expect(c.bulletsVersion).toBe("bullets-v1");
      expect(c.bulletsAsOf).toBe(NOW.toISOString());
      expect(c.bulletsStale).toBe(false);
      expect(verifyBulletCitations(c.bullets!, members)).toEqual([]);
      for (const b of c.bullets!) {
        expect(b.label.length).toBeGreaterThan(3);
        expect(b.text.length).toBeGreaterThan(5);
        expect(b.citations.length).toBeGreaterThan(0);
        expect(b.citations[0].url).toMatch(/^https?:\/\//);
      }
    }
    // Bullets are stored on clusters and exposed in feed, full dossier and brief.
  });

  it("exposes bullets in feed/dossier/brief and invalidates them on material updates until refreshed", async () => {
    const pipeline = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req, adminKey } = await harness(store);
    const target = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat")) ?? pipeline.clusters[0];
    const story = pipeline.stories.find((s) => s.id === target.representativeArticleId)!;
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    const feedItem = feed.json.items.find((i: any) => i.clusterId === target.id);
    expect(feedItem.bullets.length).toBe(3);
    expect(feedItem.bulletsStale).toBe(false);
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.cluster.bullets.length).toBe(3);
    expect(doss.json.cluster.bulletsStale).toBe(false);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.bullets.length).toBe(3);
    expect(brief.json.bullets.length).toBe(3);

    // Material update arrives in next ingestion cycle: bullets are invalidated, old text withheld.
    const oldBulletText = target.bullets![0].text;
    const updated = {
      ...target,
      representativeHeadline: "Updated material headline for bullets",
      bullets: [{ ...target.bullets![0], text: "NEW BULLET SHOULD NOT SHOW WHILE STALE" }],
      bulletsMaterialHash: "a".repeat(32),
      bulletsStale: false,
    };
    await store.upsertStoriesAndClusters([], [updated]);
    const stored = await store.getCluster(target.id);
    expect(stored!.bulletsStale).toBe(true);
    expect(stored!.bulletsStaleSince).toBeTruthy();
    expect(stored!.bullets![0].text).toBe(oldBulletText); // old kept flagged, not served
    const dossStale = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(dossStale.json.cluster.bulletsStale).toBe(true);
    expect(dossStale.json.cluster.bullets).toEqual([]);
    const briefStale = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(briefStale.json.brief.bullets).toBeUndefined();
    expect(briefStale.json.bullets).toEqual([]);
    expect(briefStale.text).not.toContain("NEW BULLET SHOULD NOT SHOW WHILE STALE");
    expect(briefStale.text).not.toContain(oldBulletText);

    // Admin refresh regenerates both summary and bullets.
    const refreshed = await req("POST", `/api/v1/admin/clusters/${target.id}/summary/refresh`, { key: adminKey });
    expect(refreshed.status).toBe(200);
    expect(refreshed.json.bulletsStale).toBe(false);
    expect(refreshed.json.bullets.length).toBe(3);
    expect(refreshed.json.bulletsVersion).toBe("bullets-v1");
    const dossAfter = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(dossAfter.json.cluster.bulletsStale).toBe(false);
    expect(dossAfter.json.cluster.bullets.length).toBe(3);
    expect(verifyBulletCitations(dossAfter.json.cluster.bullets, pipeline.stories.filter((s) => target.articleIds.includes(s.id)))).toEqual([]);
  });
});

describe("Meme-agent summary variants: hook, context, safe angle (PRJ-5647)", () => {
  it("builds labelled suggestions per cluster and fires risk notes on sensitive/tragedy fixtures", () => {
    const pipeline = fixturePipeline();
    for (const c of pipeline.clusters) {
      expect(c.summaryVariants?.version).toBe("variants-v1");
      expect(c.summaryVariants?.suggestionsOnly).toBe(true);
      expect(c.summaryVariants?.hook.length).toBeGreaterThan(8);
      expect(c.summaryVariants?.context.length).toBeGreaterThan(8);
      expect(c.summaryVariants?.safeAngle.length).toBeGreaterThan(8);
      expect(Array.isArray(c.summaryVariants?.riskNotes)).toBe(true);
      expect(c.summaryVariants?.provenance.computedAt).toBe(NOW.toISOString());
    }
    const sensitive = normalizeArticle(
      {
        item: { title: "Three killed in factory fire tragedy as victims named", url: "https://www.bbc.co.uk/news/fire-tragedy", excerpt: "Emergency crews were called to the scene on Tuesday morning.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: "sens-1", author: "Staff", categories: [], language: "en" },
        feed: bbcFeed,
        publisher: bbcPub,
      },
      { now: NOW },
    )!;
    const sCluster = makeCluster("cl_sens", sensitive, { scores: { virality: 50, memeability: 40, freshness: 80, risk: 70, diversity: 20 }, lifecycle: "developing" });
    const v = buildSummaryVariants({ story: sensitive, cluster: sCluster, sourceNameBySource: { "bbc-news": "BBC News" }, now: NOW });
    expect(v.riskNotes.length).toBeGreaterThan(0);
    expect(v.riskNotes.join(" ")).toMatch(/Sensitive\/tragedy|Human review|Risk flags/);
    expect(v.safeAngle.toLowerCase()).toContain("human review");
    expect(v.hook).toContain(sensitive.title);
    expect(v.context).toContain(sensitive.excerpt!); // factual context is verbatim metadata
    expect(v.suggestionsOnly).toBe(true);
    // Factual fields stay free of invented punchlines/jokes
    for (const field of [v.context, v.safeAngle]) {
      expect(field.toLowerCase()).not.toMatch(/you won't believe|epic fail|shut the front door|lol\b|owned\b/);
    }
    // Normal low-risk fixture: riskNotes is still an array; provenance present
    const mild = pipeline.stories.find((s) => (s.scores?.risk.score ?? 0) === 0 && s.excerpt);
    if (mild) {
      const mildCluster = makeCluster("cl_mild", mild);
      const mv = buildSummaryVariants({ story: mild, cluster: mildCluster, sourceNameBySource: { "bbc-news": "BBC News", "the-guardian": "The Guardian" }, now: NOW });
      expect(Array.isArray(mv.riskNotes)).toBe(true);
      expect(mv.context).toContain(mild.excerpt!);
    }
  });

  it("exposes summaryVariants in feed, full dossier and full brief bundle", async () => {
    const pipeline = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const target = pipeline.clusters[0];
    const story = pipeline.stories.find((s) => s.id === target.representativeArticleId)!;
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    const item = feed.json.items.find((i: any) => i.clusterId === target.id);
    expect(item.summaryVariants.version).toBe("variants-v1");
    expect(item.summaryVariants.suggestionsOnly).toBe(true);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.json.brief.summaryVariants.version).toBe("variants-v1");
    expect(brief.json.summaryVariants.suggestionsOnly).toBe(true);
    expect(typeof brief.json.brief.summaryVariants.hook).toBe("string");
    expect(Array.isArray(brief.json.brief.summaryVariants.riskNotes)).toBe(true);
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.cluster.summaryVariants.version).toBe("variants-v1");
  });
});

describe("Evidence pack for MCP agents (PRJ-5668)", () => {
  it("builds a token-bounded pack with verdict provenance, evidence, origins, stance split and risk notes", () => {
    const pipeline = fixturePipeline();
    const cluster = pipeline.clusters.find((c) => c.articleIds.length >= 2) ?? pipeline.clusters[0];
    const members = cluster.articleIds.map((id) => pipeline.stories.find((s) => s.id === id)!).filter(Boolean);
    const story = members.find((s) => s.id === cluster.representativeArticleId) ?? members[0];
    const pack = buildEvidencePack({
      story,
      cluster,
      members,
      sourceNameBySource: { "bbc-news": "BBC News", "the-guardian": "The Guardian" },
      now: NOW,
      budgetTokens: EVIDENCE_PACK_TOKEN_BUDGET,
    });
    expect(pack.version).toBe("evidence-pack-v1");
    expect(pack.storyId).toBe(story.id);
    expect(pack.clusterId).toBe(cluster.id);
    expect(pack.verdict.provenance.version).toBe("verdict-v1");
    expect(pack.verdict.provenance.rule).toContain("uncertainty");
    expect(pack.verdict.provenance.computedAt).toBe(NOW.toISOString());
    expect(pack.verdict.confidence).toBeGreaterThan(0);
    expect(pack.verdict.rationale.length).toBeGreaterThan(10);
    expect(pack.primaryEvidence.length).toBeGreaterThan(0);
    expect(pack.primaryEvidence[0]).toMatchObject({ storyId: story.id, role: "representative" });
    expect(pack.corroboration.distinctSources).toBe(new Set(members.map((m) => m.sourceId)).size);
    expect(pack.corroboration.origins.length).toBe(pack.corroboration.distinctSources);
    expect(pack.stanceSplit.total).toBeGreaterThan(0);
    expect(pack.stanceSplit.left + pack.stanceSplit.centre + pack.stanceSplit.right).toBe(pack.stanceSplit.total);
    expect(Array.isArray(pack.riskNotes)).toBe(true);
    expect(Array.isArray(pack.factCheckLinks)).toBe(true);
    expect(pack.meta.tokenBudget).toBe(1200);
    expect(pack.meta.estimatedTokens).toBeLessThanOrEqual(1200);
    expect(estimateTokens(pack)).toBeLessThanOrEqual(1250);

    // Token trim for a large cluster stays within budget
    const many: Story[] = [];
    for (let i = 0; i < 12; i++) {
      const s: Story = { ...story, id: `st_${"m" + i}`, title: `${story.title} variant ${i}`, sourceId: `source-${i}`, excerpt: "x".repeat(160) };
      many.push(s);
    }
    const bigCluster: StoryCluster = { ...cluster, id: "cl_big", articleIds: many.map((m) => m.id), sourceIds: many.map((m) => m.sourceId), representativeArticleId: many[0].id };
    const trimmed = buildEvidencePack({ story: many[0], cluster: bigCluster, members: many, now: NOW, budgetTokens: EVIDENCE_PACK_TOKEN_BUDGET });
    expect(trimmed.meta.estimatedTokens).toBeLessThanOrEqual(EVIDENCE_PACK_TOKEN_BUDGET);
    expect(trimmed.primaryEvidence.length).toBeLessThanOrEqual(6);
  });

  it("covers unverified (single-source), disputed (risk flags) and retracted cases", () => {
    const clean = normalizeArticle(
      {
        item: { title: "Council publishes annual road maintenance budget", url: "https://www.bbc.co.uk/news/road-budget", excerpt: "The council set out road spending plans for the next year.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: "unv-1", author: "Staff", categories: [], language: "en" },
        feed: bbcFeed,
        publisher: bbcPub,
      },
      { now: NOW },
    )!;
    clean.scores = scoreStory({ title: clean.title, excerpt: clean.excerpt, sourceId: clean.sourceId, publishedAt: clean.publishedAt, fetchedAt: clean.fetchedAt, topics: clean.topics, language: clean.language }, NOW);
    const cleanCluster = makeCluster("cl_unverified", clean);
    const unverified = buildEvidencePack({ story: clean, cluster: cleanCluster, members: [clean], sourceNameBySource: { "bbc-news": "BBC News" }, now: NOW });
    expect(unverified.verdict.status).toBe("unverified");
    expect(unverified.verdict.rationale.toLowerCase()).toContain("single-source");
    expect(unverified.verdict.provenance.inputs.distinctSources).toBe(1);
    expect(unverified.primaryEvidence.length).toBe(1);

    const misinfo = normalizeArticle(
      {
        item: { title: "Miracle cure cures cancer claims spread online", url: "https://www.bbc.co.uk/news/health-miracle", excerpt: "Posts claim a miracle cure cures cancer as doctors warn against it.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: "dis-1", author: "Staff", categories: [], language: "en" },
        feed: bbcFeed,
        publisher: bbcPub,
      },
      { now: NOW },
    )!;
    misinfo.scores = scoreStory({ title: misinfo.title, excerpt: misinfo.excerpt, sourceId: misinfo.sourceId, publishedAt: misinfo.publishedAt, fetchedAt: misinfo.fetchedAt, topics: misinfo.topics, language: misinfo.language }, NOW);
    const misCluster = makeCluster("cl_disputed", misinfo);
    const disputed = buildEvidencePack({ story: misinfo, cluster: misCluster, members: [misinfo], sourceNameBySource: { "bbc-news": "BBC News" }, now: NOW });
    expect(disputed.verdict.status).toBe("disputed");
    expect(disputed.verdict.rationale).toContain("Uncertainty flags");
    expect(disputed.verdict.provenance.inputs.riskFlags).toContain("health_misinfo");
    expect(disputed.riskNotes.some((n) => /misinformation|Disputed|Health/i.test(n.label))).toBe(true);

    const retracted = buildEvidencePack({
      story: clean,
      cluster: cleanCluster,
      members: [clean],
      sourceNameBySource: { "bbc-news": "BBC News" },
      now: NOW,
      corrections: [{ sourceId: "bbc-news", type: "retraction", severity: "critical", note: "Headline withdrawn after review", sourceUrl: "https://www.bbc.co.uk/corrections/1" }],
    });
    expect(retracted.verdict.status).toBe("retracted");
    expect(retracted.verdict.confidence).toBe(0.95);
    expect(retracted.factCheckLinks.length).toBe(1);
    expect(retracted.factCheckLinks[0].url).toBe("https://www.bbc.co.uk/corrections/1");
  });

  it("exposes evidence packs via REST, MCP evidence_pack and full dossier", async () => {
    const clean = normalizeArticle(
      {
        item: { title: "Council publishes annual road maintenance budget", url: "https://www.bbc.co.uk/news/road-budget-2", excerpt: "The council set out road spending plans for the next year.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: "unv-api", author: "Staff", categories: [], language: "en" },
        feed: bbcFeed,
        publisher: bbcPub,
      },
      { now: NOW },
    )!;
    clean.clusterId = "cl_unv_api";
    const cluster = makeCluster("cl_unv_api", clean);
    const store = new MemoryStore({ stories: [clean], clusters: [cluster], apiKeys: [] });
    const { req } = await harness(store);
    const rest = await req("GET", `/api/v1/stories/${clean.id}/evidence-pack`);
    expect(rest.status).toBe(200);
    expect(rest.headers.get("cache-control")).toContain("max-age=60");
    expect(rest.json.version).toBe("evidence-pack-v1");
    expect(rest.json.verdict.status).toBe("unverified");
    expect(rest.json.verdict.provenance.version).toBe("verdict-v1");
    const mcp = await req("POST", "/api/v1/mcp", {
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "evidence_pack", arguments: { id: clean.id } } },
    });
    expect(mcp.status).toBe(200);
    expect(mcp.json.result.isError).toBe(false);
    expect(mcp.json.result.structuredContent.verdict.status).toBe("unverified");
    expect(mcp.json.result.structuredContent.corroboration.origins.length).toBe(1);
    const doss = await req("GET", `/api/v1/stories/${clean.id}?mode=full`);
    expect(doss.json.evidencePack.verdict.status).toBe("unverified");
    expect(doss.json.evidencePack.meta.estimatedTokens).toBeLessThanOrEqual(1200);
  });

  it("exposes claims with attribution via REST and MCP story_claims (PRJ-5651, PRJ-5652)", async () => {
    const story = normalizeArticle(
      {
        item: { title: "Rents will rise next year, says minister", url: "https://www.bbc.co.uk/news/rents-claims", excerpt: "The council approved a rent freeze in May.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: "claims-api", author: "Staff", categories: [], language: "en" },
        feed: bbcFeed,
        publisher: bbcPub,
      },
      { now: NOW },
    )!;
    story.clusterId = "cl_claims_api";
    const store = new MemoryStore({ stories: [story], clusters: [makeCluster("cl_claims_api", story)], apiKeys: [] });
    const { req } = await harness(store);
    const rest = await req("GET", `/api/v1/stories/${story.id}/claims`);
    expect(rest.status).toBe(200);
    expect(rest.json).toMatchObject({ version: "claims-v1", storyId: story.id, clusterId: "cl_claims_api", storiesChecked: 1, quarantined: [] });
    expect(rest.json.claims).toHaveLength(2);
    expect(rest.json.claims[0]).toMatchObject({ text: "Rents will rise next year", modality: "predicted", usable: true, sourceId: story.sourceId, attribution: { type: "reported_claim", speaker: "minister" } });
    expect(rest.json.claims[1]).toMatchObject({ field: "excerpt", subject: "The council", attribution: { type: "outlet_assertion", speaker: null } });
    const byCluster = await req("GET", "/api/v1/stories/cl_claims_api/claims");
    expect(byCluster.json.claims).toEqual(rest.json.claims);
    const mcp = await req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "story_claims", arguments: { id: story.id } } } });
    expect(mcp.json.result.isError).toBe(false);
    expect(mcp.json.result.structuredContent.claims).toEqual(rest.json.claims);
    expect((await req("GET", "/api/v1/stories/st_missing/claims")).status).toBe(404);
    // Each claim once, with copies set aside as duplicates counted back in (PRJ-5654).
    await store.upsertStoriesAndClusters([{ ...story, id: "st_copy", sourceId: "sky-news", duplicateOf: story.id }], []);
    const again = await req("GET", `/api/v1/stories/${story.id}/claims`);
    expect(again.json.canonical).toMatchObject({ version: "claim-dedup-v2", storiesChecked: 2 });
    expect(again.json.canonical.claims[0]).toMatchObject({ mentionCount: 2, outletCount: 2, independentMentions: 1 });
    const bundle = await req("GET", "/api/v1/clusters/cl_claims_api/bundle");
    expect(bundle.json.repeatedClaims.items[0]).toMatchObject({ outletCount: 2, independentMentions: 1 });
    expect(bundle.json.repeatedClaims.items[0].mentions).toBeUndefined();
    // An outlet that says it is not so is counted against the claim, not as another mention (PRJ-5656).
    await store.upsertStoriesAndClusters([{ ...story, id: "st_denial", sourceId: "npr", title: "The council has not approved a rent freeze in May", excerpt: null, duplicateOf: story.id }], []);
    const disputed = await req("GET", "/api/v1/clusters/cl_claims_api/bundle");
    expect(disputed.json.repeatedClaims.items[0]).toMatchObject({ text: "The council approved a rent freeze in May", disputed: true, outletCount: 2, stances: { supports: 2, refutes: 1, reports: 0, unclear: 0 }, independentSupport: 1, deniedIn: ["NPR"] });
    expect(disputed.json.repeatedClaims.items[0].denials).toBeUndefined();
  });
});
