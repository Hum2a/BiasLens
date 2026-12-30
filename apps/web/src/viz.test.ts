import { describe, expect, it } from "vitest";
import type { FeedItem } from "./lib";
import {
  biasZone,
  iqrSummary,
  isLoadedLanguage,
  isSparseCell,
  languageHeatmap,
  median,
  opportunityPoints,
  quantile,
  riverPulse,
  outletsWithoutLean,
  spectrumDots,
  topicScatter,
  vizCaption,
  CHART_META,
} from "./viz";

function makeItem(id: string, opts: Partial<FeedItem> & { topic?: string; biasMedian?: number; spread?: number; m?: number; risk?: number; source?: string; headline?: string } = {}): FeedItem {
  const { topic = "politics", biasMedian = 0, spread = 10, m = 50, risk = 10, source = "BBC News", headline = `Headline ${id}` } = opts;
  return {
    rank: 1,
    clusterId: `cl_${id}`,
    storyId: `st_${id}`,
    headline,
    sourceName: source,
    url: `https://example.test/${id}`,
    publishedAt: "2026-12-28T12:00:00Z",
    preset: "balanced",
    composite: 50,
    scores: { bias: biasMedian, biasConfidence: 0.5, biasSpread: spread, virality: 40, memeability: m, freshness: 80, risk, diversity: 40 },
    explanation: "",
    contributions: [],
    riskAdjustment: { included: true, multiplier: 1 },
    computedAt: "2026-12-28T12:05:00Z",
    presetVersion: "presets-v1",
    weights: {},
    memberCount: 2,
    lifecycle: "developing",
    topics: [topic],
    summary: "Summary",
    confidence: 0.5,
    bias: { median: biasMedian, min: biasMedian, max: biasMedian, spread, bySource: {} },
    otherHeadlines: [],
    storyScores: { biasSignals: [], riskFlags: [], sensitiveness: 0 },
    rights: null,
    attribution: source,
    ...opts,
  };
}

describe("insights data helpers (PRJ-6022..6027)", () => {
  it("computes median, quantiles and IQR summaries", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75);
    expect(iqrSummary([])).toBeNull();
    expect(iqrSummary([0, 10, 20, 30, 40])).toEqual({ min: 0, q1: 10, median: 20, q3: 30, max: 40, iqr: 20 });
  });

  it("builds per-outlet spectrum dots with deterministic beeswarm offsets (PRJ-6022)", () => {
    const item = makeItem("a", {
      source: "BBC News",
      biasMedian: -20,
      scores: { bias: -20, biasConfidence: 0.6, biasSpread: 30, virality: 40, memeability: 50, freshness: 80, risk: 10, diversity: 50 },
      otherHeadlines: [
        { storyId: "st_b", sourceId: "guardian", sourceName: "The Guardian", headline: "G", url: "https://g.test", publishedAt: null, bias: -35 },
        { storyId: "st_c", sourceId: "telegraph", sourceName: "The Telegraph", headline: "T", url: "https://t.test", publishedAt: null, bias: 25 },
      ],
    });
    // No lean found, or not scored: named in words, never placed on the line.
    item.otherHeadlines.push(
      { storyId: "st_d", sourceId: "npr", sourceName: "NPR", headline: "N", url: "https://n.test", publishedAt: null, bias: 0, leanBasis: "none" },
      { storyId: "st_e", sourceId: "sky", sourceName: "Sky News", headline: "S", url: "https://s.test", publishedAt: null, bias: null },
    );
    expect(outletsWithoutLean(item)).toEqual(["NPR", "Sky News"]);
    expect(spectrumDots({ ...item, storyScores: { ...item.storyScores!, bias: 0, leanBasis: "none" } }).map((d) => d.sourceName)).toEqual(["The Guardian", "The Telegraph"]);
    const dots = spectrumDots(item);
    expect(dots.map((d) => d.sourceName)).toEqual(["The Guardian", "BBC News", "The Telegraph"]);
    expect(dots.map((d) => d.bias)).toEqual([-35, -20, 25]);
    expect(dots[0].y).toBe(-0.3);
    expect(dots[1].y).toBe(0.05);
    expect(dots[0].label).toContain("The Guardian");
    expect(dots[2].label).toContain("right-leaning");
    expect(biasZone(-8)).toBe("left");
    expect(biasZone(0)).toBe("centre");
    expect(biasZone(8)).toBe("right");
  });

  it("aggregates topic volume vs spectrum and labels quadrants in plain English (PRJ-6023)", () => {
    const items = [
      makeItem("1", { topic: "politics", biasMedian: -20 }),
      makeItem("2", { topic: "politics", biasMedian: -30 }),
      makeItem("3", { topic: "politics", biasMedian: 10 }),
      makeItem("4", { topic: "tech", biasMedian: 20 }),
      makeItem("5", { topic: "tech", biasMedian: 30, m: 80 }),
      makeItem("6", { topic: "sport", biasMedian: 0, m: 70 }),
    ];
    const pts = topicScatter(items);
    expect(pts.map((p) => p.topic)).toEqual(["politics", "tech", "sport"]);
    const politics = pts.find((p) => p.topic === "politics")!;
    expect(politics.volume).toBe(3);
    expect(politics.medianBias).toBe(-13.3);
    expect(politics.quadrant).toBe("High-volume left-leaning coverage");
    const tech = pts.find((p) => p.topic === "tech")!;
    expect(tech.medianBias).toBe(25);
    expect(tech.memeability).toBe(65);
    expect(tech.quadrant).toBe("High-volume right-leaning coverage");
    const sport = pts.find((p) => p.topic === "sport")!;
    expect(sport.quadrant).toBe("Lower-volume balanced coverage");
  });

  it("computes loaded-language rate heatmap with sample sizes, examples and sparse flags (PRJ-6024)", () => {
    const loaded = makeItem("l1", { source: "Daily Example", topic: "politics", headline: "Minister slams rival in furious row" });
    const plain = makeItem("p1", { source: "Daily Example", topic: "politics", headline: "Minister criticises rival in speech" });
    const other = makeItem("o1", { source: "Calm Times", topic: "politics", headline: "Committee publishes report" });
    const sport = makeItem("s1", { source: "Calm Times", topic: "sport", headline: "Team wins final" });
    expect(isLoadedLanguage(loaded)).toBe(true);
    expect(isLoadedLanguage(plain)).toBe(false);
    const signalOnly = makeItem("sig", { source: "Signal Wire", topic: "world", headline: "Neutral wording", storyScores: { biasSignals: [{ type: "cue", term: "blasts" }], riskFlags: [], sensitiveness: 0 } });
    expect(isLoadedLanguage(signalOnly)).toBe(true);
    const map = languageHeatmap([loaded, plain, other, sport]);
    expect(map.topics).toEqual(["politics", "sport"]);
    const daily = map.rows.find((r) => r.sourceName === "Daily Example")!;
    expect(daily.total).toBe(2);
    expect(daily.rate).toBe(0.5);
    const polCell = daily.cells.find((c) => c.topic === "politics")!;
    expect(polCell.sample).toBe(2);
    expect(polCell.loaded).toBe(1);
    expect(polCell.rate).toBe(0.5);
    expect(polCell.examples[0].headline).toContain("slams");
    const calm = map.rows.find((r) => r.sourceName === "Calm Times")!;
    expect(calm.cells.find((c) => c.topic === "sport")!.sample).toBe(1);
    expect(calm.cells.find((c) => c.topic === "sport")!.rate).toBe(0);
    expect(isSparseCell(1)).toBe(true);
    expect(isSparseCell(0)).toBe(false);
    expect(isSparseCell(2)).toBe(false);
  });

  it("buckets the 24h river pulse timezone-aware and annotates breaking spikes (PRJ-6025)", () => {
    const now = Date.parse("2026-12-28T12:30:00Z");
    // tzOffsetMinutes = 60 (UTC+1): local hour for 11:20Z is 12:00 bucket.
    const a = makeItem("a", { publishedAt: "2026-12-28T11:20:00Z", biasMedian: -20, lifecycle: "breaking" });
    const b = makeItem("b", { publishedAt: "2026-12-28T11:40:00Z", biasMedian: 20 });
    const c = makeItem("c", { publishedAt: "2026-12-28T10:10:00Z", biasMedian: 0 });
    const old = makeItem("d", { publishedAt: "2026-12-26T10:00:00Z" });
    const buckets = riverPulse([a, b, c, old], now, 60);
    expect(buckets.length).toBe(24);
    expect(buckets[23].hourLabel).toBe("13:00"); // current local hour (12:30Z -> 13:30 local)
    const b12 = buckets.find((x) => x.hourLabel === "12:00")!;
    expect(b12.total).toBe(2);
    expect(b12.left).toBe(1);
    expect(b12.right).toBe(1);
    expect(b12.breaking).toBe(1);
    expect(b12.spike).toBe(true);
    const b11 = buckets.find((x) => x.hourLabel === "11:00")!;
    expect(b11.total).toBe(1);
    expect(b11.centre).toBe(1);
    expect(b11.spike).toBe(false);
    expect(buckets.reduce((s, x) => s + x.total, 0)).toBe(3);
    const utc = riverPulse([a, b, c, old], now, 0);
    expect(utc.find((x) => x.hourLabel === "11:00")!.total).toBe(2);
  });

  it("flags high-spread high-meme low-risk opportunities and marks risk-flagged points (PRJ-6026)", () => {
    const items = [
      makeItem("gold", { spread: 40, m: 80, risk: 20 }),
      makeItem("risky", { spread: 90, m: 95, risk: 70 }),
      makeItem("low", { spread: 10, m: 80, risk: 10 }),
      makeItem("edge", { spread: 25, m: 60, risk: 59 }),
    ];
    const pts = opportunityPoints(items);
    expect(pts.map((p) => p.clusterId)).toEqual(["cl_gold", "cl_edge", "cl_risky", "cl_low"]);
    const byId = Object.fromEntries(pts.map((p) => [p.clusterId, p]));
    expect(byId.cl_gold.opportunity).toBe(true);
    expect(byId.cl_edge.opportunity).toBe(true);
    expect(byId.cl_risky.flagged).toBe(true);
    expect(byId.cl_risky.opportunity).toBe(false);
    expect(byId.cl_low.opportunity).toBe(false);
  });

  it("exposes viz design-system metadata and captions (PRJ-6027)", () => {
    expect(CHART_META.map((c) => c.id)).toEqual(["pulse", "spectrum", "scatter", "heatmap", "opportunity"]);
    for (const c of CHART_META) {
      expect(c.title.length).toBeGreaterThan(3);
      expect(c.question.endsWith("?")).toBe(true);
      expect(c.emptyMessage.length).toBeGreaterThan(10);
    }
    const cap = vizCaption("River pulse", 42, "2026-12-28T12:30:00Z");
    expect(cap).toContain("River pulse");
    expect(cap).toContain("n=42");
    expect(cap).toContain("estimates, not verdicts");
  });
});
