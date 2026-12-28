import { describe, expect, it } from "vitest";
import {
  canonicalizeUrl,
  computeContentHash,
  dedupeStories,
  hammingDistanceHex,
  rankClusters,
  runPipeline,
  scoreStory,
  simhash64,
  buildMemeBrief,
} from "../src/index";
import {
  MemeBriefSchema,
  ScoreObjectSchema,
  StorySchema,
  type Feed,
  type Publisher,
  type Story,
  validateCaption,
} from "@biaslens/shared";

const NOW = new Date("2026-12-28T12:30:00Z");

const publisher: Publisher = {
  id: "test-pub",
  name: "Test Publisher",
  homepage: "https://test.example",
  ownership: "Test",
  ownershipType: "commercial",
  region: "GB",
  language: "en",
  verticals: ["world"],
  trustTier: 1,
  attributionText: "Test Publisher",
};

const feed: Feed = {
  id: "test-feed",
  sourceId: "test-pub",
  kind: "rss",
  url: "https://test.example/rss",
  enabled: true,
  cadenceMinutes: 10,
  priority: 1,
  licenceStatus: "open_feed",
  paywall: false,
  excerptLimit: 280,
  imageRights: "none",
  attributionText: "Test Publisher",
  tosUrl: "https://test.example/terms",
  tosCheckedAt: "2026-12-28",
  robotsStatus: "checked",
  region: "GB",
  language: "en",
};

function makeStory(over: Partial<Parameters<typeof runPipeline>[0][number]["item"]> & { url?: string; variant?: number } = {}) {
  const variant = over.variant ?? 1;
  const p = variant === 1 ? publisher : { ...publisher, id: `test-pub-${variant}`, name: `Test Publisher ${variant}` };
  const f = variant === 1 ? feed : { ...feed, id: `test-feed-${variant}`, sourceId: p.id };
  const res = runPipeline(
    [
      {
        feed: f,
        publisher: p,
        item: {
          title: over.title ?? "Village elects cat as honorary mayor",
          url: over.url ?? "https://www.test.example/cat-mayor?utm_source=x",
          excerpt: over.excerpt ?? "Residents have elected a cat as their honorary mayor in a ceremony watched by dozens.",
          publishedAt: over.publishedAt ?? "2026-12-28T10:00:00Z",
          guid: over.guid ?? "guid-1",
          author: null,
        },
      },
    ],
    { now: NOW, publishers: [publisher, { ...publisher, id: `test-pub-${variant}`, name: `Test Publisher ${variant}` }], feeds: [feed, { ...feed, id: `test-feed-${variant}`, sourceId: `test-pub-${variant}` }] },
  );
  return res.stories[0];
}

describe("canonical URLs and hashes", () => {
  it("normalises tracking params, www, trailing slash, amp and fragments", () => {
    expect(canonicalizeUrl("https://www.Example.com:443/news/story/?utm_source=x&b=2&a=1&fbclid=z#top")).toBe("https://example.com/news/story?a=1&b=2");
    expect(canonicalizeUrl("http://example.com/news/amp/")).toBe("http://example.com/news");
    expect(canonicalizeUrl("javascript:alert(1)")).toBeNull();
    expect(canonicalizeUrl("https://user:pass@example.com/x")).toBeNull();
  });

  it("produces deterministic 64-hex content hash and 16-hex simhash", () => {
    const h1 = computeContentHash("Title", "Excerpt", "2026-12-28T10:00:00Z");
    const h2 = computeContentHash("title", "excerpt", "2026-12-28T22:00:00Z");
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
    expect(h1).toBe(h2);
    const s = simhash64("Village elects cat as honorary mayor");
    expect(s).toMatch(/^[a-f0-9]{16}$/);
    expect(hammingDistanceHex(s, s)).toBe(0);
    expect(hammingDistanceHex(s, simhash64("Completely different story about finance markets"))).toBeGreaterThan(7);
  });
});

describe("dedupe", () => {
  it("collapses exact URL duplicates and elects canonical", () => {
    const a = makeStory({ url: "https://www.test.example/a?utm_source=1", title: "Same story", excerpt: "Same text" });
    const b = makeStory({ url: "https://test.example/a", title: "Same story again", excerpt: "Different text", guid: "g2", variant: 2 });
    const { stories, groups } = dedupeStories([a, b], { trustTierBySource: { "test-pub": 1 } });
    expect(groups.length).toBe(1);
    expect(stories.filter((s) => s.duplicateOf).length).toBe(1);
    expect(groups[0].canonicalId).toBe(stories.find((s) => !s.duplicateOf)!.id);
  });

  it("detects near duplicates via simhash/jaccard", () => {
    const a = makeStory({ url: "https://a.example/1", title: "Chancellor unveils budget with tax changes for working families", excerpt: "A package of tax relief for working families and changes to public spending." });
    const b = makeStory({ url: "https://b.example/1", title: "Chancellor unveils budget with tax changes for working families", excerpt: "A package of tax relief for working families and changes to public spending." });
    const { groups } = dedupeStories([a, b]);
    expect(groups.length).toBe(1);
  });
});

describe("scoring", () => {
  it("scores symmetric framing cues and reports evidence/confidence", () => {
    const right = scoreStory({ title: "Ministers announce tax relief for working families", excerpt: "Small business groups welcomed the tax cuts.", sourceId: "bbc-news", sourceName: "BBC News", publishedAt: "2026-12-28T11:00:00Z", topics: ["politics"] }, NOW);
    const left = scoreStory({ title: "Millions face hardship as ministers slash benefits for the poorest", excerpt: "Critics say the budget cuts support for the most vulnerable.", sourceId: "the-guardian", sourceName: "The Guardian", publishedAt: "2026-12-28T11:00:00Z", topics: ["politics"] }, NOW);
    expect(right.bias.score).toBeGreaterThan(10);
    expect(left.bias.score).toBeLessThan(-10);
    expect(right.bias.signals.length).toBeGreaterThan(0);
    expect(() => ScoreObjectSchema.parse(right)).not.toThrow();
  });

  it("penalises risk and blocks hard-risk memeability", () => {
    const risky = scoreStory({ title: "Graphic footage shows aftermath of factory explosion", excerpt: "Several killed in blast.", sourceId: "bbc-news", publishedAt: "2026-12-28T11:00:00Z" }, NOW);
    expect(risky.risk.score).toBeGreaterThanOrEqual(85);
    expect(risky.memeability.score).toBe(0);
    expect(risky.risk.flags.length).toBeGreaterThan(0);
  });

  it("decays freshness with topic half-life", () => {
    const fresh = scoreStory({ title: "Cat mayor elected", sourceId: "bbc-news", publishedAt: "2026-12-28T12:00:00Z", topics: ["weird"] }, NOW);
    const old = scoreStory({ title: "Cat mayor elected", sourceId: "bbc-news", publishedAt: "2026-12-27T12:00:00Z", topics: ["weird"] }, NOW);
    expect(fresh.freshness.score).toBeGreaterThan(old.freshness.score);
    expect(fresh.freshness.score).toBeGreaterThan(80);
    expect(old.freshness.score).toBeLessThan(60);
  });
});

describe("clustering, ranking, brief", () => {
  it("clusters the same story across outlets and scores diversity/spread", () => {
    const res = runPipeline(
      [
        { feed, publisher, item: { title: "Village elects cat as honorary mayor", url: "https://bbc.example/cat", excerpt: "Residents of a small village have elected a cat as their honorary mayor in a ceremony watched by dozens.", publishedAt: "2026-12-28T10:00:00Z" } },
        { feed: { ...feed, id: "feed-2", sourceId: "guardian-like" }, publisher: { ...publisher, id: "guardian-like", name: "Guardian Like", ownershipType: "commercial" }, item: { title: "Cat takes office: village picks feline first citizen", url: "https://guardian.example/cat", excerpt: "A small village has elected a cat as its honorary mayor, drawing crowds and a lot of fish.", publishedAt: "2026-12-28T10:20:00Z" } },
        { feed, publisher, item: { title: "Central bank holds interest rates as inflation slows", url: "https://bbc.example/rates", excerpt: "Policymakers kept rates unchanged.", publishedAt: "2026-12-28T10:30:00Z" } },
      ],
      { now: NOW, publishers: [publisher, { ...publisher, id: "guardian-like", name: "Guardian Like" }], feeds: [feed] },
    );
    const catCluster = res.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    expect(catCluster).toBeTruthy();
    expect(catCluster.sourceIds.length).toBe(2);
    expect(catCluster.articleIds.length).toBe(2);
    expect(catCluster.scores!.diversity).toBeGreaterThan(0);
    expect(res.stories.every((s) => StorySchema.safeParse(s).success)).toBe(true);
    // brief for representative
    const rep = res.stories.find((s) => s.id === catCluster.representativeArticleId)!;
    const members = catCluster.articleIds.map((id) => res.stories.find((s) => s.id === id)!);
    const { brief, handoffPayload } = buildMemeBrief({ story: rep, cluster: catCluster, members, sourceNameBySource: { "test-pub": "Test Publisher", "guardian-like": "Guardian Like" }, preset: "meme-hunt", claimId: "clm_test1", now: NOW, deepLinkBase: "https://meme.humza.website/editor" });
    expect(MemeBriefSchema.safeParse(brief).success).toBe(true);
    expect(handoffPayload.provenance.claimId).toBe("clm_test1");
    expect(brief.deepLink).toContain("https://meme.humza.website/editor?handoff=");
    for (const d of brief.captionDrafts) {
      expect(d.passesGuardrails).toBe(true);
      expect(validateCaption(d.text, { sourceUrl: brief.source.url }).ok).toBe(true);
    }
  });

  it("ranks presets with explanations and exclusions", () => {
    const res = runPipeline(
      [
        { feed, publisher, item: { title: "Village elects cat as honorary mayor", url: "https://bbc.example/cat", excerpt: "Residents have elected a cat as honorary mayor.", publishedAt: "2026-12-28T11:30:00Z" } },
        { feed, publisher, item: { title: "Graphic footage shows aftermath of factory explosion", url: "https://bbc.example/explosion", excerpt: "Graphic footage shows people killed.", publishedAt: "2026-12-28T12:00:00Z" } },
        { feed, publisher, item: { title: "Central bank holds interest rates", url: "https://bbc.example/rates", excerpt: "Rates unchanged.", publishedAt: "2026-12-28T11:00:00Z" } },
      ],
      { now: NOW, publishers: [publisher], feeds: [feed] },
    );
    const byId = new Map(res.stories.map((s) => [s.id, s]));
    for (const preset of ["balanced", "meme-hunt", "breaking", "safe-viral"] as const) {
      const ranked = rankClusters({ clusters: res.clusters, storiesById: byId, preset, sourceNameBySource: { "test-pub": "Test Publisher" }, trustTierBySource: { "test-pub": 1 }, now: NOW });
      expect(ranked.items.length).toBe(2);
      expect(ranked.items.every((i) => i.explanation.length > 10)).toBe(true);
      expect(ranked.items.every((i) => i.contributions.length > 0)).toBe(true);
      expect(ranked.items.some((i) => i.headline.includes("explosion"))).toBe(false);
    }
    const meme = rankClusters({ clusters: res.clusters, storiesById: byId, preset: "meme-hunt", now: NOW });
    expect(meme.items[0].headline.toLowerCase()).toContain("cat");
    expect(meme.items[0].rank).toBe(1);
  });
});
