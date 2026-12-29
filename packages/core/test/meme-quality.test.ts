import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { PRESETS, SOURCE_REGISTRY_SEED, assessViolence, type Story, type StoryCluster } from "@biaslens/shared";
import { buildBriefImages, computeRisk, imageSearchQuery, normalizeArticle, rankClusters, refreshSnapshot, scoreStory } from "../src/index";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date("2026-12-29T12:00:00Z");

type Seed = { title: string; excerpt?: string; hoursAgo?: number; sources?: string[]; spread?: number };

let n = 0;
function make(seed: Seed): { story: Story; cluster: StoryCluster } {
  n += 1;
  const suffix = String(n).padStart(12, "0");
  const sources = seed.sources ?? ["bbc-news"];
  const at = new Date(NOW.getTime() - (seed.hoursAgo ?? 3) * 3600_000).toISOString();
  const url = `https://example.org/${suffix}`;
  const story = {
    id: `st_${suffix}`, sourceId: sources[0], feedId: "f", title: seed.title, excerpt: seed.excerpt ?? null, url, canonicalUrl: url,
    publishedAt: at, fetchedAt: at, language: "en", topics: ["general"], clusterId: `cl_${suffix}`, lifecycle: "active",
    contentHash: "a".repeat(64), simhash: "b".repeat(16),
    rights: { licenceStatus: "open_feed", excerptLimit: 280, imageRights: "none", paywall: false },
    scores: scoreStory({ title: seed.title, excerpt: seed.excerpt, sourceId: sources[0], publishedAt: at, fetchedAt: at, topics: ["general"], clusterSpread: seed.spread ?? 0, distinctSources: sources.length }, NOW),
  } as unknown as Story;
  const s = story.scores!;
  const cluster = {
    id: story.clusterId, representativeHeadline: seed.title, representativeArticleId: story.id, articleIds: [story.id], sourceIds: sources,
    firstSeenAt: at, lastSeenAt: at, topics: ["general"], bias: { min: 0, max: 0, median: 0, spread: seed.spread ?? 0 },
    scores: { virality: s.virality.score, memeability: s.memeability.score, freshness: s.freshness.score, risk: s.risk.score, diversity: sources.length > 1 ? Math.min(100, 20 * sources.length + 15) : 0 },
    lifecycle: "active", confidence: 0.6, summary: seed.title,
  } as unknown as StoryCluster;
  return { story, cluster };
}

describe("violence risk (risk-v2)", () => {
  it.each([
    "US launches 'precision strike' on Cuba military base",
    "Killers of seven civilians still at large",
    "Drone attack hits merchant ship",
    "Two dead after boat capsizes",
    "Teenager stabbed to death outside school",
  ])("keeps %s out of meme picks without hiding it from readers", (title) => {
    const { score, flags } = computeRisk(title);
    expect(score).toBeGreaterThanOrEqual(60);
    expect(score).toBeLessThan(85);
    expect(flags.some((f) => f.type === "violence")).toBe(true);
  });

  it.each([
    "Supermarket price war cuts cost of milk",
    "Rail strike action to hit commuters next week",
    "Comedian killed it at the village fete",
    "Killer whale spotted off the coast",
    "Star Wars series gets a third season",
    "Film becomes a box office bomb",
  ])("does not treat %s as violence", (title) => {
    expect(assessViolence(title).score).toBe(0);
  });

  it("still hard-blocks graphic content", () => {
    expect(computeRisk("Graphic footage of explosion kills several").score).toBeGreaterThanOrEqual(85);
  });
});

describe("memeability calibration (memeability-v2)", () => {
  const set = JSON.parse(readFileSync(path.join(root, "fixtures/evals/memeability-calibration.json"), "utf8")) as Record<"high" | "mid" | "low" | "blocked", { title: string }[]>;
  const score = (title: string) => scoreStory({ title, sourceId: "bbc-news", publishedAt: NOW.toISOString(), clusterSpread: 0, distinctSources: 1 }, NOW).memeability.score;

  it("uses the whole range on anchored headlines", () => {
    for (const h of set.high) expect(score(h.title), h.title).toBeGreaterThanOrEqual(60);
    for (const h of set.low) expect(score(h.title), h.title).toBeLessThanOrEqual(30);
    for (const h of set.blocked) expect(score(h.title), h.title).toBeLessThanOrEqual(25);
  });

  it("orders high above mid above low", () => {
    const pairs = [...set.high.flatMap((a) => set.mid.map((b) => [a, b])), ...set.mid.flatMap((a) => set.low.map((b) => [a, b]))];
    const right = pairs.filter(([a, b]) => score(a.title) > score(b.title)).length;
    expect(right / pairs.length).toBeGreaterThanOrEqual(0.9);
  });
});

describe("preset differentiation (presets-v2)", () => {
  const seeds: Seed[] = [
    { title: "Chancellor sets out spending plans in Commons", sources: ["bbc-news", "the-guardian", "sky-news", "the-independent"], spread: 40, hoursAgo: 20 },
    { title: "Retailer confirms nationwide store closures", sources: ["bbc-news", "the-guardian", "sky-news", "the-independent", "cnn", "npr"], hoursAgo: 9 },
    { title: "Minister resigns from cabinet", hoursAgo: 0 },
    { title: "Goose brings rush-hour commute to a standstill", hoursAgo: 6 },
    { title: "UFO robot llama found in haunted duck pond", hoursAgo: 16 },
    { title: "Marvel fandom spots Easter egg in new trailer", hoursAgo: 8 },
    { title: "Volunteers celebrate as rescued puppy reunited with family", hoursAgo: 8 },
    { title: "Peers debate amendments to transport bill", hoursAgo: 5 },
  ];

  it("does not collapse onto one story", () => {
    const built = seeds.map(make);
    const storiesById = new Map(built.map((b) => [b.story.id, b.story]));
    const live = refreshSnapshot(built.map((b) => b.cluster), storiesById, { now: NOW });
    const top = Object.fromEntries((Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((preset) => [preset, rankClusters({ clusters: live.clusters, storiesById: live.storiesById, preset, now: NOW }).items[0].headline]));
    expect(new Set(Object.values(top)).size, JSON.stringify(top, null, 1)).toBeGreaterThanOrEqual(5);
    expect(top["lore-drop"]).toContain("Marvel");
    expect(top.wholesome).toContain("puppy");
    expect(top.shitpost).toContain("UFO");
    expect(top["safe-viral"]).toContain("Retailer");
    expect(top["deep-dive"]).not.toBe(top.shitpost);
  });

  it("keeps war news in reader presets but demotes it in meme presets", () => {
    const { story, cluster } = make({ title: "Missile strike on Kyiv kills four" });
    const rank = (preset: keyof typeof PRESETS) => rankClusters({ clusters: [cluster], storiesById: new Map([[story.id, story]]), preset, now: NOW }).items[0];
    expect(rank("balanced").riskAdjustment.multiplier).toBe(1);
    expect(rank("balanced").scores.risk).toBeGreaterThanOrEqual(60);
    expect(rank("meme-hunt").riskAdjustment.multiplier).toBeLessThan(1);
  });
});

describe("read-model reconciliation", () => {
  it("ranks a story once, only in the cluster it belongs to", () => {
    const { story, cluster } = make({ title: "Goose brings rush-hour commute to a standstill" });
    const stale = { ...cluster, id: "cl_stale0000001", lastSeenAt: "2026-12-29T11:59:00.000Z" };
    const live = refreshSnapshot([stale, cluster], new Map([[story.id, story]]), { now: NOW });
    expect(live.clusters.map((c) => c.id)).toEqual([cluster.id]);
  });

  it("keeps a story whose own cluster is missing, once", () => {
    const { story, cluster } = make({ title: "Goose brings rush-hour commute to a standstill" });
    story.clusterId = "cl_missing000001";
    const older = { ...cluster, id: "cl_older0000001", lastSeenAt: "2026-12-01T00:00:00.000Z" };
    const live = refreshSnapshot([older, cluster], new Map([[story.id, story]]), { now: NOW });
    expect(live.clusters.map((c) => c.id)).toEqual([cluster.id]);
  });

  it("decays stored freshness and never lowers a non-violence risk judgement", () => {
    const { story, cluster } = make({ title: "Council approves plan", hoursAgo: 36 });
    story.scores!.freshness.score = 98;
    story.scores!.risk = { score: 70, confidence: 0.7, flags: [{ type: "defamation_legal", term: "x", weight: 0.3 }] };
    const live = refreshSnapshot([{ ...cluster, scores: { ...cluster.scores!, freshness: 98 } }], new Map([[story.id, story]]), { now: NOW });
    expect(live.clusters[0].scores!.freshness).toBeLessThan(30);
    expect(live.clusters[0].scores!.risk).toBe(70);
  });
});

describe("brief images", () => {
  const feed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const publisher = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === feed.sourceId)!;
  const item = { title: "Donkey refuses to leave village pub", url: "https://www.bbc.co.uk/news/donkey", publishedAt: NOW.toISOString(), image: { url: "https://img.example.org/a.jpg", source: "media_content" as const } };

  it("never carries a publisher image without recorded rights", () => {
    const story = normalizeArticle({ item: { ...item, image: { ...item.image, rights: "none", usableInMemes: false } }, feed, publisher }, { now: NOW })!;
    expect(JSON.stringify(story)).not.toContain("img.example.org");
    const images = buildBriefImages(story, make({ title: item.title }).cluster, [story]);
    expect(images.usable).toEqual([]);
    expect(images.searches.map((s) => s.provider)).toEqual(["openverse", "wikimedia_commons"]);
    expect(images.searches[0].url).toContain("license=cc0%2Cpdm");
  });

  it("carries a cleared feed image and drops it when the feed loses its rights", () => {
    const story = normalizeArticle({ item: { ...item, image: { ...item.image, rights: "cc0", usableInMemes: true } }, feed: { ...feed, imageRights: "cc0" }, publisher }, { now: NOW })!;
    const cluster = make({ title: item.title }).cluster;
    expect(buildBriefImages(story, cluster, [story]).usable).toMatchObject([{ url: "https://img.example.org/a.jpg", rights: "cc0" }]);
    const revoked = { ...story, rights: { ...story.rights, imageRights: "none" as const } };
    expect(buildBriefImages(revoked, cluster, [revoked]).usable).toEqual([]);
  });

  it("searches for the subject, not for people", () => {
    const { story, cluster } = make({ title: "Jane Example finds donkey in pub" });
    story.entities = [{ name: "Jane Example", type: "person" }];
    expect(imageSearchQuery(story, cluster)).toBe("donkey");
  });
});
