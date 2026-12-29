import { describe, expect, it } from "vitest";
import { PRESETS, PRESET_VERSION, type Story, type StoryCluster } from "@biaslens/shared";
import { effectiveWeights, rankClusters, scoreStory } from "../src/index";

const NOW = new Date("2026-12-28T12:30:00Z");

function story(over: Partial<Story>): Story {
  return {
    id: "st_aaaaaaaaaaaa",
    sourceId: "bbc-news",
    feedId: "bbc-news-world-rss",
    title: "Village elects cat as honorary mayor",
    excerpt: "Residents have elected a cat as honorary mayor.",
    url: "https://bbc.co.uk/news/cat",
    canonicalUrl: "https://bbc.co.uk/news/cat",
    guid: null,
    author: null,
    publishedAt: "2026-12-28T11:00:00.000Z",
    fetchedAt: "2026-12-28T11:05:00.000Z",
    updatedAt: null,
    language: "en",
    topics: ["weird"],
    entities: [],
    rights: { licenceStatus: "open_feed", excerptLimit: 280, imageRights: "none", paywall: false },
    contentHash: "a".repeat(64),
    simhash: "0".repeat(16),
    clusterId: "cl_aaaaaaaaaaaa",
    duplicateOf: null,
    lifecycle: "active",
    ...over,
  };
}

function cluster(over: Partial<StoryCluster>, storyOver: Partial<Story> = {}): { cluster: StoryCluster; story: Story } {
  const s = story(storyOver);
  s.scores = scoreStory({ title: s.title, excerpt: s.excerpt, sourceId: s.sourceId, publishedAt: s.publishedAt, topics: s.topics }, NOW);
  const c: StoryCluster = {
    id: "cl_aaaaaaaaaaaa",
    representativeHeadline: s.title,
    representativeArticleId: s.id,
    articleIds: [s.id],
    sourceIds: [s.sourceId],
    firstSeenAt: "2026-12-28T11:00:00.000Z",
    lastSeenAt: "2026-12-28T11:05:00.000Z",
    topics: ["weird"],
    bias: { median: s.scores.bias.score, min: s.scores.bias.score, max: s.scores.bias.score, spread: 0, bySource: { [s.sourceId]: s.scores.bias.score } },
    scores: { virality: s.scores.virality.score, memeability: s.scores.memeability.score, freshness: s.scores.freshness.score, risk: s.scores.risk.score, diversity: 0 },
    lifecycle: "developing",
    confidence: 0.5,
    summary: "BBC News reports: cat mayor",
    ...over,
  };
  return { cluster: c, story: s };
}

describe("ranking presets and policy", () => {
  it("weights sum to ~1 and cover all presets", () => {
    for (const name of Object.keys(PRESETS)) {
      const w = effectiveWeights(name as keyof typeof PRESETS);
      const total = Object.values(w).reduce((a, b) => a + b, 0);
      expect(total).toBeGreaterThan(0.98);
      expect(total).toBeLessThan(1.02);
    }
    expect(PRESET_VERSION).toBe("presets-v2");
  });

  it("clamps custom weights and protects safe presets' risk floor", () => {
    const w = effectiveWeights("safe-viral", { memeability: 99, riskInverse: 0, freshness: -5 });
    expect(w.memeability).toBeLessThanOrEqual(1);
    expect(w.freshness).toBe(0);
    expect(w.riskInverse).toBeGreaterThanOrEqual(0.06); // 0.1 floor over a 1.65 total, rounded to 2 dp
  });

  it("excludes high-risk clusters and demotes review-risk clusters", () => {
    const safe = cluster({}, { title: "Village elects cat as honorary mayor" });
    const review = cluster({}, { id: "st_bbbbbbbbbbbb", title: "Minister accused of fraud in police probe", sourceId: "the-guardian", url: "https://guardian.example/x" });
    review.cluster.id = "cl_bbbbbbbbbbbb";
    review.cluster.representativeArticleId = review.story.id;
    review.cluster.articleIds = [review.story.id];
    review.cluster.sourceIds = ["the-guardian"];
    review.cluster.scores = { ...review.cluster.scores!, risk: 65, memeability: 50, virality: 50 };
    const blocked = cluster({}, { id: "st_cccccccccccc", title: "Graphic footage of explosion kills several", url: "https://bbc.co.uk/news/boom" });
    blocked.cluster.id = "cl_cccccccccccc";
    blocked.cluster.representativeArticleId = blocked.story.id;
    blocked.cluster.articleIds = [blocked.story.id];
    blocked.cluster.scores = { ...blocked.cluster.scores!, risk: 90 };
    const stories = new Map([safe, review, blocked].map((x) => [x.story.id, x.story]));
    const ranked = rankClusters({ clusters: [safe.cluster, review.cluster, blocked.cluster], storiesById: stories, preset: "meme-hunt", now: NOW });
    expect(ranked.items.map((i) => i.clusterId)).not.toContain("cl_cccccccccccc");
    const reviewItem = ranked.items.find((i) => i.clusterId === "cl_bbbbbbbbbbbb")!;
    expect(reviewItem.riskAdjustment.multiplier).toBe(0.5);
    expect(reviewItem.riskAdjustment.reason).toContain("demoted");
    const riskyAllowed = rankClusters({ clusters: [review.cluster], storiesById: stories, preset: "meme-hunt", allowRisky: true, now: NOW });
    expect(riskyAllowed.items[0].riskAdjustment.multiplier).toBe(1);
  });

  it("applies deterministic tie-breakers (freshness, then virality, then earliest, then id)", () => {
    const a = cluster({ id: "cl_zzzzzzzzzzzz" }, { id: "st_zzzzzzzzzzzz", title: "Story A about cats" });
    const b = cluster({ id: "cl_aaaaaaaaaaaa" }, { id: "st_aaaaaaaaaaaa", title: "Story B about cats" });
    a.cluster.representativeArticleId = a.story.id;
    a.cluster.articleIds = [a.story.id];
    b.cluster.representativeArticleId = b.story.id;
    b.cluster.articleIds = [b.story.id];
    const stories = new Map([[a.story.id, a.story], [b.story.id, b.story]]);
    const r1 = rankClusters({ clusters: [a.cluster, b.cluster], storiesById: stories, preset: "balanced", now: NOW });
    const r2 = rankClusters({ clusters: [b.cluster, a.cluster], storiesById: stories, preset: "balanced", now: NOW });
    expect(r1.items.map((i) => i.clusterId)).toEqual(r2.items.map((i) => i.clusterId));
    expect(r1.items.map((i) => i.rank)).toEqual([1, 2]);
  });

  it("produces faithful explanations: contributions match weights × normalised values", () => {
    const c = cluster({}, { title: "Village elects cat as honorary mayor" });
    const ranked = rankClusters({ clusters: [c.cluster], storiesById: new Map([[c.story.id, c.story]]), preset: "meme-hunt", now: NOW });
    const item = ranked.items[0];
    expect(item.explanation).toContain("meme-hunt");
    for (const contrib of item.contributions) {
      expect(contrib.contribution).toBeCloseTo(contrib.weight * contrib.normalised, 1);
      expect(contrib.weight).toBeCloseTo(item.weights[contrib.factor], 2);
    }
    const sum = item.contributions.reduce((a, c2) => a + c2.contribution, 0);
    expect(item.composite).toBeCloseTo(sum * item.riskAdjustment.multiplier, 1);
  });

  it("excludes archived clusters from the live feed unless explicitly filtered", () => {
    const c = cluster({ lifecycle: "archived" });
    const stories = new Map([[c.story.id, c.story]]);
    expect(rankClusters({ clusters: [c.cluster], storiesById: stories, now: NOW }).items.length).toBe(0);
    expect(rankClusters({ clusters: [c.cluster], storiesById: stories, filters: { lifecycle: "archived" }, now: NOW }).items.length).toBe(1);
  });
});

describe("bias rubric symmetry and low-evidence behaviour", () => {
  it("scores equivalent left/right cue pairs symmetrically around outlet-neutral baseline", () => {
    const right = scoreStory({ title: "Ministers announce tax relief for working families", excerpt: "Small business welcomes tax cuts.", sourceId: "unknown-source", publishedAt: "2026-12-28T11:00:00Z" }, NOW);
    const left = scoreStory({ title: "Millions face hardship as ministers slash benefits for the poorest", excerpt: "Critics say the budget cuts support for the most vulnerable.", sourceId: "unknown-source", publishedAt: "2026-12-28T11:00:00Z" }, NOW);
    expect(right.bias.score).toBeGreaterThan(15);
    expect(left.bias.score).toBeLessThan(-15);
    expect(Math.sign(right.bias.score)).toBe(-Math.sign(left.bias.score));
    expect(right.bias.signals.some((s) => s.term && s.evidence)).toBe(true);
  });

  it("shrinks to low confidence with only the seeded outlet prior or no cues", () => {
    const priorOnly = scoreStory({ title: "Council meeting rescheduled to Thursday", sourceId: "the-guardian", publishedAt: "2026-12-28T11:00:00Z", topics: ["politics"] }, NOW);
    expect(Math.abs(priorOnly.bias.score)).toBeLessThanOrEqual(20);
    expect(priorOnly.bias.confidence).toBeLessThanOrEqual(0.35);
    const unknown = scoreStory({ title: "Council meeting rescheduled to Thursday", sourceId: "unknown-source", publishedAt: "2026-12-28T11:00:00Z" }, NOW);
    expect(unknown.bias.score).toBe(0);
    expect(unknown.bias.confidence).toBeLessThanOrEqual(0.3);
  });

  it("handles missing timestamps with low-confidence freshness penalty", () => {
    const missing = scoreStory({ title: "Village elects cat", sourceId: "bbc-news", publishedAt: null, fetchedAt: "2026-12-28T11:00:00Z" }, NOW);
    expect(missing.freshness.score).toBeLessThanOrEqual(50);
    expect(missing.freshness.confidence).toBe(0.3);
    const none = scoreStory({ title: "Village elects cat", sourceId: "bbc-news", publishedAt: null, fetchedAt: null }, NOW);
    expect(none.freshness.score).toBe(25);
    expect(none.freshness.confidence).toBe(0.3);
  });

  it("detects loaded language, curiosity gaps, exaggeration and legal-risk signals with evidence", () => {
    const s = scoreStory({ title: "You won't believe this SHOCKING miracle cure — experts slam 'disgraceful' fraud accused MP", excerpt: "Graphic details of the alleged scam.", sourceId: "bbc-news", publishedAt: "2026-12-28T11:00:00Z" }, NOW);
    expect(s.sensationalism!.score).toBeGreaterThan(40);
    expect(s.sensationalism!.signals!.length).toBeGreaterThan(0);
    expect(s.risk.flags.length).toBeGreaterThan(0);
    expect(s.risk.score).toBeGreaterThanOrEqual(60);
    expect(s.memeability.score).toBeLessThanOrEqual(50);
  });
});
