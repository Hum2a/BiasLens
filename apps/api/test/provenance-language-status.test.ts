import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { deriveClusterStatus, detectLanguage, normalizeArticle, rankClusters, runPipeline, scoreStory } from "@biaslens/core";
import { parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;

function item(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    title: "Village elects cat as honorary mayor",
    url: "https://bbc.co.uk/news/cat-mayor",
    excerpt: "Residents of a small village voted for a cat.",
    publishedAt: "2026-12-28T11:00:00Z",
    updatedAt: null,
    guid: null,
    author: "Staff",
    categories: ["Weird"],
    language: "en",
    ...overrides,
  };
}

describe("First-seen provenance, republication flags and clock-skew quarantine (PRJ-5623)", () => {
  it("stores first/last seen, provenance flags and earliest credible publish time", () => {
    const s = normalizeArticle({ item: item(), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(s.firstSeenAt).toBe(NOW.toISOString());
    expect(s.lastSeenAt).toBe(NOW.toISOString());
    expect(s.publishedAt).toBe("2026-12-28T11:00:00.000Z");
    expect(s.provenance).toMatchObject({
      version: "provenance-v1",
      earliestCrediblePublishedAt: "2026-12-28T11:00:00.000Z",
      republicationSuspected: false,
      clockSkewSuspected: false,
    });
    // Updated >7d after publication -> republication flagged separately while earliest credible time stays original.
    const repub = normalizeArticle(
      { item: item({ publishedAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-20T10:00:00Z" }), feed: bbcFeed, publisher: bbcPub },
      { now: NOW },
    )!;
    expect(repub.provenance?.republicationSuspected).toBe(true);
    expect(repub.provenance?.republicationReason).toBe("updated_after_publication");
    expect(repub.provenance?.earliestCrediblePublishedAt).toBe("2026-12-01T10:00:00.000Z");
    // Missing published time with a guid -> missing_published_at flag
    const noPub = normalizeArticle({ item: item({ publishedAt: null, guid: "legacy-guid-1" }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(noPub.provenance?.republicationSuspected).toBe(true);
    expect(noPub.provenance?.republicationReason).toBe("missing_published_at");
  });

  it("quarantines impossible future timestamps instead of ranking them as breaking", () => {
    const future = normalizeArticle({ item: item({ title: "Future story", publishedAt: "2026-12-31T12:00:00Z" }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(future.publishedAt).toBeNull();
    expect(future.lifecycle).toBe("quarantined");
    expect(future.provenance?.clockSkewSuspected).toBe(true);
    const pipeline = runPipeline(
      [
        { item: item({ title: "Future story", url: "https://bbc.co.uk/news/future", publishedAt: "2026-12-31T12:00:00Z" }), feed: bbcFeed, publisher: bbcPub },
        { item: item({ title: "Fresh council budget", url: "https://bbc.co.uk/news/fresh", publishedAt: "2026-12-28T12:00:00Z", excerpt: "The council approved the budget today." }), feed: bbcFeed, publisher: bbcPub },
      ],
      { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds },
    );
    expect(pipeline.stories.find((s) => s.title === "Future story")!.lifecycle).toBe("quarantined");
    expect(pipeline.clusters.some((c) => c.representativeHeadline === "Future story")).toBe(false);
    expect(pipeline.clusters.length).toBe(1);
  });

  it("ranks backdated/republished stories by true age, not ingestion/fetched time", () => {
    const stale = normalizeArticle({ item: item({ title: "Old story resurfaced in feed", url: "https://bbc.co.uk/news/old", publishedAt: "2026-12-27T10:00:00Z", updatedAt: "2026-12-28T12:20:00Z" }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    const fresh = normalizeArticle({ item: item({ title: "Fresh story just published", url: "https://bbc.co.uk/news/new", publishedAt: "2026-12-28T12:15:00Z" }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(stale.provenance?.earliestCrediblePublishedAt).toBe("2026-12-27T10:00:00.000Z");
    expect(stale.publishedAt).toBe("2026-12-27T10:00:00.000Z");
    expect(fresh.publishedAt).toBe("2026-12-28T12:15:00.000Z");
    const staleScores = scoreStory({ title: stale.title, excerpt: stale.excerpt, sourceId: stale.sourceId, publishedAt: stale.publishedAt, fetchedAt: stale.fetchedAt, topics: stale.topics }, NOW);
    const freshScores = scoreStory({ title: fresh.title, excerpt: fresh.excerpt, sourceId: fresh.sourceId, publishedAt: fresh.publishedAt, fetchedAt: fresh.fetchedAt, topics: fresh.topics }, NOW);
    expect(staleScores.freshness.score).toBeLessThan(freshScores.freshness.score);
    expect(staleScores.freshness.confidence).toBeGreaterThan(0.8); // known publishedAt (not missing)
    const pipeline = runPipeline(
      [
        { item: item({ title: "Old story resurfaced in feed", url: "https://bbc.co.uk/news/old", excerpt: "A harbour project first reported yesterday.", publishedAt: "2026-12-27T10:00:00Z", updatedAt: "2026-12-28T12:20:00Z" }), feed: bbcFeed, publisher: bbcPub },
        { item: item({ title: "Fresh story just published", url: "https://bbc.co.uk/news/new", excerpt: "A completely different report about local elections.", publishedAt: "2026-12-28T12:15:00Z" }), feed: bbcFeed, publisher: bbcPub },
      ],
      { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds },
    );
    const ranked = rankClusters({
      clusters: pipeline.clusters,
      storiesById: new Map(pipeline.stories.map((s) => [s.id, s])),
      preset: "breaking",
      now: NOW,
      sourceNameBySource: { "bbc-news": "BBC News" },
      trustTierBySource: { "bbc-news": 1 },
    });
    const freshCluster = pipeline.clusters.find((c) => c.representativeHeadline.includes("Fresh story"))!;
    const staleCluster = pipeline.clusters.find((c) => c.representativeHeadline.includes("Old story"))!;
    expect(freshCluster.scores!.freshness).toBeGreaterThan(staleCluster.scores!.freshness);
    expect(ranked.items.findIndex((i) => i.clusterId === freshCluster.id)).toBeLessThan(ranked.items.findIndex((i) => i.clusterId === staleCluster.id));
  });
});

describe("Per-article language detection and downstream routing (PRJ-5694)", () => {
  const english = [
    "The council approved the new budget after a long debate in parliament.",
    "Police said the man was arrested after the incident in the city centre.",
    "The government will publish new rules for schools and hospitals this year.",
    "Scientists said the study shows that people who walk more are healthier.",
    "The company reported higher profit and said it would hire more workers.",
    "A new report from the minister says the policy has helped many families.",
    "The team won the match and will play in the final next week.",
    "Residents said they were happy with the new park and the library.",
    "The court heard that he had not been at the scene of the crime.",
    "Officials said the plan would take three years and cost more than expected.",
  ];
  const welsh = [
    "Mae'r cyngor wedi cymeradwyo'r gyllideb newydd ar ôl dadl hir yn y Senedd.",
    "Dywedodd yr heddlu fod y dyn wedi cael ei arestio ar ôl y digwyddiad yn y dref.",
    "Bydd y llywodraeth yn cyhoeddi rheolau newydd ar gyfer ysgolion a phobl Cymru.",
    "Mae'r gwyddonwyr yn dweud bod yr astudiaeth yn dangos fod pobl sy'n cerdded yn iachach.",
    "Roedd y cwmni wedi gwneud elw mwy ac mae'n bwriadu cyflogi mwy o bobl.",
    "Mae adroddiad newydd gan y gweinidog yn dweud bod y polisi wedi helpu teuluoedd.",
    "Enillodd y tîm y gêm a bydd yn chwarae yn y rownd derfynol yr wythnos nesaf.",
    "Dywedodd trigolion eu bod yn hapus gyda'r parc newydd a'r llyfrgell.",
    "Mae'r llys wedi clywed nad oedd ef wedi bod yn y lle yr oedd y drosedd.",
    "Dywedodd swyddogion y bydd y cynllun yn cymryd tair blynedd ac yn costio mwy.",
    "Mae Llywodraeth Cymru wedi dweud y bydd mwy o arian ar gyfer iechyd a addysg.",
    "Dyma'r newyddion diweddaraf o Gymru am y tywydd a'r traffig ar y ffyrdd.",
  ];

  it("detects labelled English and Welsh sample with >=98% accuracy, flags mixed/short text", () => {
    let correct = 0;
    const total = english.length + welsh.length;
    for (const s of english) if (detectLanguage(s, "en").language === "en") correct++;
    for (const s of welsh) if (detectLanguage(s, "cy").language === "cy") correct++;
    expect(correct / total).toBeGreaterThanOrEqual(0.98);
    const en = detectLanguage(english[0], "en");
    expect(en).toMatchObject({ language: "en", method: "declared", lowConfidence: false });
    expect(en.confidence).toBeGreaterThanOrEqual(0.6);
    const cy = detectLanguage(welsh[0], "cy");
    expect(cy).toMatchObject({ language: "cy", lowConfidence: false });
    expect(cy.confidence).toBeGreaterThanOrEqual(0.6);
    // Without a declared hint Welsh still detected via stopwords/orthography
    expect(detectLanguage(welsh[3]).language).toBe("cy");
    // Mixed English + Welsh sentence -> low confidence flagged
    const mixed = detectLanguage("Mae'r council wedi cymeradwyo the new budget and the plan yn y cyngor heddiw", "en");
    expect(mixed.lowConfidence).toBe(true);
    expect(mixed.method).toBe("mixed");
    // Too short / no known words -> fallback flagged low confidence, uses declared or und
    const short = detectLanguage("zxqv blorp", undefined);
    expect(short.lowConfidence).toBe(true);
    expect(short.method).toBe("fallback");
    expect(short.language).toBe("und");
    // Non-English detection beyond UK languages
    expect(detectLanguage("Le gouvernement et la nouvelle politique pour les écoles et les familles", undefined).language).toBe("fr");
    expect(detectLanguage("El gobierno y la nueva política para las escuelas y las familias", undefined).language).toBe("es");
  });

  it("stores language confidence/flags on stories and routes the framing cue model by language", () => {
    const en = normalizeArticle({ item: item(), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(en.language).toBe("en");
    expect(en.languageLowConfidence).toBe(false);
    expect(en.languageConfidence).toBeGreaterThanOrEqual(0.6);
    const welshStory = normalizeArticle(
      { item: item({ title: "Mae'r cyngor wedi cymeradwyo'r gyllideb newydd", excerpt: "Bydd y llywodraeth yn cyhoeddi rheolau newydd ar gyfer Cymru", language: "cy", url: "https://bbc.co.uk/news/welsh" }), feed: bbcFeed, publisher: bbcPub },
      { now: NOW },
    )!;
    expect(welshStory.language).toBe("cy");
    expect(welshStory.languageLowConfidence).toBe(false);
    const welshScores = scoreStory({ title: welshStory.title, excerpt: welshStory.excerpt, sourceId: "bbc-news", publishedAt: welshStory.publishedAt, fetchedAt: welshStory.fetchedAt, topics: welshStory.topics, language: welshStory.language, languageLowConfidence: welshStory.languageLowConfidence }, NOW);
    // English framing cue model is skipped for non-English articles
    expect(welshScores.bias.score).toBe(0);
    expect(welshScores.bias.confidence).toBeLessThanOrEqual(0.2);
    expect(welshScores.bias.signals.some((s) => s.type === "language_gate")).toBe(true);
    // Low-confidence detection is flagged and caps bias confidence instead of silently scoring
    const lowConf = scoreStory({ title: "Some headline with cues like tax relief and slash benefits", excerpt: null, sourceId: "bbc-news", publishedAt: "2026-12-28T11:00:00Z", fetchedAt: NOW.toISOString(), topics: ["politics"], language: "en", languageLowConfidence: true }, NOW);
    expect(lowConf.bias.confidence).toBeLessThanOrEqual(0.3);
    expect(lowConf.bias.signals.some((s) => s.type === "language_low_confidence")).toBe(true);
  });
});

describe("Developing-story status lifecycle and manual override (PRJ-5703)", () => {
  it("derives breaking/developing/settled/archived from burst, cadence and resolution signals", () => {
    const nowMs = NOW.getTime();
    const H = 3600_000;
    const story = (id: string, title: string, ms: number) => normalizeArticle({ item: item({ title, url: `https://bbc.co.uk/news/${id}`, publishedAt: new Date(ms).toISOString() }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    const recent = [story("b1", "Fresh breaking story", nowMs - 30 * 60_000)];
    const breaking = deriveClusterStatus(nowMs - 30 * 60_000, nowMs - 30 * 60_000, nowMs, 1, recent);
    expect(breaking.lifecycle).toBe("breaking");
    expect(breaking.statusSignals.burstScore).toBeGreaterThan(0);
    expect(breaking.statusSince).toBe(new Date(nowMs - 30 * 60_000).toISOString());

    const devMembers = [story("d1", "Council meets", nowMs - 30 * H), story("d2", "Council meets again", nowMs - 8 * H)];
    const developing = deriveClusterStatus(nowMs - 30 * H, nowMs - 8 * H, nowMs, 1, devMembers);
    expect(developing.lifecycle).toBe("developing");
    expect(developing.statusSignals.updateCadencePerHour).toBeGreaterThan(0);
    expect(developing.statusSince).toBe(new Date(nowMs - 8 * H).toISOString());

    const resMembers = [story("r1", "Minister resigns after report", nowMs - 6 * H), story("r2", "Minister resigns after report", nowMs - 1 * H)];
    const resolved = deriveClusterStatus(nowMs - 6 * H, nowMs - 1 * H, nowMs, 2, resMembers);
    expect(resolved.lifecycle).toBe("settled");
    expect(resolved.statusSignals.resolutionSignal).toBe(true);

    const oldMembers = [story("o1", "Old story", nowMs - 10 * 24 * H)];
    const archived = deriveClusterStatus(nowMs - 10 * 24 * H, nowMs - 10 * 24 * H, nowMs, 1, oldMembers);
    expect(archived.lifecycle).toBe("archived");
    expect(archived.statusSince).toBe(new Date(nowMs - 3 * 24 * H).toISOString());
  });

  it("exposes status_since/signals in feed, dossier and brief and supports admin manual override", async () => {
    const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
    const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
    const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
    const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
    for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
    for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
    for (const it of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item: it, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
    const pipeline = runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
    for (const c of pipeline.clusters) {
      expect(c.statusSince).toBeTruthy();
      expect(c.statusSignals?.derivedFrom).toBe("burst+cadence+resolution");
    }
    const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_status_secret_01" });
    const reader = await makeApiKeyRecord({ agent: "reader-agent", scopes: ["stories:read"], key: "bl_live_reader_status_secret_02" });
    const keys = { admin: admin.plaintext!, reader: reader.plaintext! };
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [admin.record, reader.record] });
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
    const target = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    const feedItem = feed.json.items.find((i: any) => i.clusterId === target.id);
    expect(feedItem).toBeTruthy();
    expect(typeof feedItem.statusSince).toBe("string");
    expect(feedItem.statusSignals.derivedFrom).toBe("burst+cadence+resolution");
    const dossier = await req("GET", `/api/v1/stories/${target.id}`);
    expect(dossier.json.cluster.status).toBe(dossier.json.cluster.lifecycle);
    expect(dossier.json.cluster.statusSince).toBeTruthy();
    const story = pipeline.stories.find((s) => s.id === target.representativeArticleId)!;
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt`);
    expect(brief.json.brief.clusterStatus.status).toBe(target.lifecycle);
    expect(brief.json.brief.clusterStatus.statusSince).toBeTruthy();
    expect(typeof brief.json.brief.clusterStatus.resolutionSignal).toBe("boolean");

    // Manual override: admin only, updates store + dossier + audit; invalid status 400; missing cluster 404
    expect((await req("POST", `/api/v1/admin/clusters/${target.id}/status`, { body: { status: "settled" } })).status).toBe(401);
    expect((await req("POST", `/api/v1/admin/clusters/${target.id}/status`, { key: keys.reader, body: { status: "settled" } })).status).toBe(403);
    expect((await req("POST", `/api/v1/admin/clusters/${target.id}/status`, { key: keys.admin, body: { status: "weird" } })).status).toBe(400);
    expect((await req("POST", `/api/v1/admin/clusters/cl_missing/status`, { key: keys.admin, body: { status: "settled" } })).status).toBe(404);
    const override = await req("POST", `/api/v1/admin/clusters/${target.id}/status`, { key: keys.admin, body: { status: "settled", note: "Editor confirmed story resolved" } });
    expect(override.status).toBe(200);
    expect(override.json).toMatchObject({ clusterId: target.id, status: "settled", statusSince: NOW.toISOString(), override: { by: "opencode", at: NOW.toISOString(), note: "Editor confirmed story resolved" } });
    const after = await req("GET", `/api/v1/stories/${target.id}`);
    expect(after.json.cluster.lifecycle).toBe("settled");
    expect(after.json.cluster.status).toBe("settled");
    const audit = await req("GET", "/api/v1/admin/audit?action=cluster.status_override", { key: keys.admin });
    expect(audit.json.items.length).toBe(1);
    expect(audit.json.items[0].meta).toMatchObject({ from: target.lifecycle, to: "settled", note: "Editor confirmed story resolved" });
  });
});
