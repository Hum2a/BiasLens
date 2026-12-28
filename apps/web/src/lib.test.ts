import { describe, expect, it } from "vitest";
import { PRESETS, PREVIOUS_RANKING_PROFILE, RANKING_CHANGELOG } from "@biaslens/shared";
import { BEATS, TEXT_SIZE_LABELS, applyPortableImport, biasPlainLabel, biasSpectrumAria, biasToPercent, buildFeedQuery, buildPortableBundle, chronologicalSort, confidenceLabel, diffFeedItems, diversityWarning, findBeat, formatNumber, formatRelativeTime, groupFeedItems, highlightParts, isTextSize, lifecycleLabel, localeDirection, maskOutletName, nextFocusIndex, previousProfileWeights, previewPortableImport, riskTier, slidersToWeights, textSizeStep, type FeedItem } from "./lib";

describe("reader UI helpers", () => {
  it("maps signed bias to spectrum percent", () => {
    expect(biasToPercent(-100)).toBe(0);
    expect(biasToPercent(0)).toBe(50);
    expect(biasToPercent(100)).toBe(100);
    expect(biasToPercent(250)).toBe(100);
    expect(biasToPercent(-250)).toBe(0);
  });

  it("formats relative time and handles missing timestamps", () => {
    const now = Date.parse("2026-12-28T12:30:00Z");
    expect(formatRelativeTime("2026-12-28T12:29:40Z", now)).toBe("just now");
    expect(formatRelativeTime("2026-12-28T12:00:00Z", now)).toBe("30m ago");
    expect(formatRelativeTime("2026-12-28T09:30:00Z", now)).toBe("3h ago");
    expect(formatRelativeTime("2026-12-26T12:30:00Z", now)).toBe("2d ago");
    expect(formatRelativeTime(null, now)).toBe("time unknown");
  });

  it("labels bias direction and confidence in plain English", () => {
    expect(biasPlainLabel(0)).toBe("near centre");
    expect(biasPlainLabel(-12)).toBe("slightly left-leaning");
    expect(biasPlainLabel(35)).toBe("moderately right-leaning");
    expect(biasPlainLabel(-75)).toBe("strongly left-leaning");
    expect(confidenceLabel(0.25)).toContain("low confidence");
    expect(confidenceLabel(0.5)).toContain("medium");
    expect(confidenceLabel(0.8)).toContain("higher");
  });

  it("provides accessible spectrum description with text labels", () => {
    const aria = biasSpectrumAria({ sourceName: "BBC News", scores: { bias: -32, biasConfidence: 0.5, biasSpread: 40, virality: 50, memeability: 60, freshness: 80, risk: 10, diversity: 0 } });
    expect(aria).toContain("BBC News");
    expect(aria).toContain("left");
    expect(aria).toContain("not a verdict");
  });

  it("tiers risk and labels lifecycle", () => {
    expect(riskTier(5).level).toBe("low");
    expect(riskTier(45).level).toBe("medium");
    expect(riskTier(70).level).toBe("high");
    expect(riskTier(90).level).toBe("blocked");
    expect(lifecycleLabel("breaking")).toBe("Breaking");
    expect(lifecycleLabel("settled")).toBe("Settled");
  });

  it("builds feed query strings with filters and custom weights", () => {
    const q = buildFeedQuery({ preset: "meme-hunt", q: " cat ", topic: "weird", minMeme: 40, hideRisky: true, weights: { memeability: 0.6 } });
    expect(q).toContain("preset=meme-hunt");
    expect(q).toContain("q=cat");
    expect(q).toContain("topic=weird");
    expect(q).toContain("minMeme=40");
    expect(q).toContain("maxRisk=59");
    expect(q).toContain("weights=");
    expect(buildFeedQuery({ preset: "balanced" })).toBe("preset=balanced");
  });

  it("formats numbers/dates locale-aware and detects RTL languages (PRJ-6232)", () => {
    expect(formatNumber(1234.5, "en-GB", { maximumFractionDigits: 1 })).toBe("1,234.5");
    expect(formatNumber(1234.5, "de-DE", { maximumFractionDigits: 1 })).toBe("1.234,5");
    expect(localeDirection("en-GB")).toBe("ltr");
    expect(localeDirection("ar")).toBe("rtl");
    expect(localeDirection("he-IL")).toBe("rtl");
    expect(localeDirection(undefined)).toBe("ltr");
  });

  it("wraps keyboard river navigation (PRJ-5941)", () => {
    expect(nextFocusIndex(0, 1, 5)).toBe(1);
    expect(nextFocusIndex(4, 1, 5)).toBe(0);
    expect(nextFocusIndex(0, -1, 5)).toBe(4);
    expect(nextFocusIndex(-1, 1, 5)).toBe(0);
    expect(nextFocusIndex(0, 1, 0)).toBe(-1);
  });

  it("diffs feeds for live updates/catch-up and masks outlets in blind mode (PRJ-5937/5940/5955)", () => {
    const base = (id: string, composite = 50): FeedItem => ({
      rank: 1, clusterId: id, storyId: `st_${id}`, headline: `Headline ${id}`, sourceName: "BBC News", url: `https://example/${id}`, publishedAt: null,
      preset: "balanced", composite, scores: { bias: 0, biasConfidence: 0.25, biasSpread: 0, virality: 40, memeability: 50, freshness: 80, risk: 5, diversity: 0 },
      explanation: "", contributions: [], riskAdjustment: { included: true, multiplier: 1 }, computedAt: "", presetVersion: "", weights: {}, memberCount: 1, lifecycle: "developing", topics: [],
      summary: "", confidence: 0.5, bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} }, otherHeadlines: [], storyScores: null, rights: null, attribution: "BBC News",
    });
    const cur = [base("a"), base("b", 50)];
    const next = [base("a"), base("b", 55), base("c")];
    const diff = diffFeedItems(cur, next);
    expect(diff.newItems.map((i) => i.clusterId)).toEqual(["c"]);
    expect(diff.updatedItems.map((i) => i.clusterId)).toEqual(["b"]);
    expect(diff.totalChanged).toBe(2);
    expect(diffFeedItems(cur, cur).totalChanged).toBe(0);
    expect(maskOutletName(0)).toBe("Outlet A");
    expect(maskOutletName(2)).toBe("Outlet C");
  });

  it("steps text size within allowed bounds (PRJ-6021)", () => {
    expect(isTextSize("large")).toBe(true);
    expect(isTextSize("huge")).toBe(false);
    expect(textSizeStep("normal", -1)).toBe("normal");
    expect(textSizeStep("normal", 1)).toBe("large");
    expect(textSizeStep("large", 1)).toBe("xlarge");
    expect(textSizeStep("xlarge", 1)).toBe("xxlarge");
    expect(textSizeStep("xxlarge", 1)).toBe("xxlarge");
    expect(textSizeStep("xxlarge", -1)).toBe("xlarge");
    expect(TEXT_SIZE_LABELS.xxlarge).toBe("150%");
  });

  it("groups by time/cluster/source/topic, sorts chronologically and warns on echo chambers (PRJ-5942/5965/5962)", () => {
    const make = (id: string, source: string, topic: string, publishedAt: string | null, rank = 1): FeedItem => ({
      rank, clusterId: id, storyId: `st_${id}`, headline: `Headline ${id}`, sourceName: source, url: `https://example/${id}`, publishedAt,
      preset: "balanced", composite: 50, scores: { bias: 0, biasConfidence: 0.25, biasSpread: 0, virality: 40, memeability: 50, freshness: 80, risk: 5, diversity: 0 },
      explanation: "", contributions: [], riskAdjustment: { included: true, multiplier: 1 }, computedAt: "", presetVersion: "", weights: {}, memberCount: 1, lifecycle: "developing", topics: [topic],
      summary: "", confidence: 0.5, bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} }, otherHeadlines: [], storyScores: null, rights: null, attribution: source,
    });
    const now = Date.parse("2026-12-28T12:00:00Z");
    const items = [make("a", "BBC News", "politics", "2026-12-28T11:30:00Z", 2), make("b", "The Guardian", "world", "2026-12-27T11:30:00Z", 1), make("c", "NPR", "politics", "2026-12-20T11:30:00Z", 3), make("d", "BBC News", "politics", null, 4)];
    const byTime = groupFeedItems(items, "time", now);
    expect(byTime.map((g) => g.key)).toEqual(["last-hour", "this-week", "older"]);
    expect(byTime[0].items.map((i) => i.clusterId)).toEqual(["a"]);
    expect(groupFeedItems(items, "source")[0].label).toBe("BBC News");
    expect(groupFeedItems(items, "source")[0].items.length).toBe(2);
    expect(groupFeedItems(items, "topic").map((g) => g.key)).toEqual(["politics", "world"]);
    expect(groupFeedItems(items, "cluster").length).toBe(4);
    expect(groupFeedItems(items, "none")[0].items.length).toBe(4);
    expect(chronologicalSort(items).map((i) => i.clusterId)).toEqual(["a", "b", "c", "d"]);
    // diversity warning: all BBC in view -> warn; balanced 3 sources -> null
    expect(diversityWarning([items[0], items[3], make("e", "BBC News", "weird", "2026-12-28T10:00:00Z")])?.topSource).toBe("BBC News");
    expect(diversityWarning([items[0], items[1], items[2]])).toBe(null);
    expect(diversityWarning(items.slice(0, 2))).toBe(null); // too few items to judge
  });

  it("highlights query terms for match explanations (PRJ-5986)", () => {
    expect(highlightParts("Cat mayor vetoes fish tax", ["cat", "tax"])).toEqual([
      { text: "Cat", hit: true },
      { text: " mayor vetoes fish ", hit: false },
      { text: "tax", hit: true },
    ]);
    expect(highlightParts("No match here", [])).toEqual([{ text: "No match here", hit: false }]);
    expect(highlightParts("BBC budget & BBC council", ["bbc", "budget"]).filter((p) => p.hit).map((p) => p.text)).toEqual(["BBC", "budget", "BBC"]);
    expect(highlightParts("Regex chars a.b", ["a.b"])).toEqual([{ text: "Regex chars ", hit: false }, { text: "a.b", hit: true }]);
    expect(buildFeedQuery({ preset: "balanced", q: "cat", sort: "spread", sourceId: "bbc-news,the-independent" })).toContain("sort=spread");
    expect(buildFeedQuery({ preset: "balanced", sourceId: "bbc-news,the-independent" })).toContain("sourceId=bbc-news%2Cthe-independent");
  });

  it("defines beat bundles and edits are detectable (PRJ-5988)", () => {
    expect(BEATS.map((b) => b.id)).toEqual(["politics", "tech", "sport", "local", "weird"]);
    const local = findBeat("local")!;
    expect(local.preset).toBe("deep-dive");
    expect(local.sourceId!.split(",")).toEqual(["bbc-news", "the-independent", "evening-standard", "metro"]);
    expect(findBeat("weird")!.topic).toBe("weird");
    expect(findBeat("weird")!.preset).toBe("meme-hunt");
    expect(findBeat("nope")).toBeUndefined();
  });

  it("exports and previews portable bundles with duplicate handling (PRJ-5998)", () => {
    const current = { savedIds: ["cl_a", "cl_b"], searchHistory: ["cat"], hiddenSources: ["The Sun"] };
    const bundle = buildPortableBundle({ savedIds: ["cl_a", "cl_b", "cl_c"], searchHistory: ["cat", "budget"], hiddenSources: ["The Sun", "Metro"] }, new Date("2026-12-28T12:00:00Z"));
    expect(bundle.version).toBe(2);
    expect(bundle.savedClusterIds).toEqual(["cl_a", "cl_b", "cl_c"]);
    const preview = previewPortableImport(bundle, current);
    expect(preview.newSavedIds).toEqual(["cl_c"]);
    expect(preview.duplicateSavedIds).toEqual(["cl_a", "cl_b"]);
    expect(preview.newSearchHistory).toEqual(["budget"]);
    expect(preview.duplicateSearchHistory).toEqual(["cat"]);
    expect(preview.newHiddenSources).toEqual(["Metro"]);
    expect(preview.duplicateHiddenSources).toEqual(["The Sun"]);
    const merged = applyPortableImport(preview, current);
    expect(merged.savedIds).toEqual(["cl_a", "cl_b", "cl_c"]);
    expect(merged.searchHistory).toEqual(["budget", "cat"]);
    expect(merged.hiddenSources).toEqual(["The Sun", "Metro"]);
    // legacy array + invalid entries
    const legacy = previewPortableImport(["cl_a", "cl_d", 42, ""], current);
    expect(legacy.newSavedIds).toEqual(["cl_d"]);
    expect(legacy.duplicateSavedIds).toEqual(["cl_a"]);
    expect(legacy.invalidCount).toBe(2);
    // round-trip export -> import preserves everything
    const empty = { savedIds: [] as string[], searchHistory: [] as string[], hiddenSources: [] as string[] };
    const round = previewPortableImport(JSON.parse(JSON.stringify(bundle)), empty);
    expect(applyPortableImport(round, empty)).toEqual({ savedIds: ["cl_a", "cl_b", "cl_c"], searchHistory: ["cat", "budget"], hiddenSources: ["The Sun", "Metro"] });
  });

  it("keeps ranking changelog consistent with current and previous profiles (PRJ-5966)", () => {
    const entry = RANKING_CHANGELOG[0];
    expect(entry.version).toBe("presets-v1");
    expect(entry.changes.length).toBeGreaterThan(0);
    for (const ch of entry.changes) {
      expect(previousProfileWeights(ch.preset)![ch.field]).toBe(ch.before);
      expect((PRESETS[ch.preset].weights as Record<string, number>)[ch.field]).toBe(ch.after);
    }
    expect(PREVIOUS_RANKING_PROFILE.weightsByPreset.balanced!.freshness).toBe(0.35);
    expect(previousProfileWeights("balanced")!.memeability).toBe(0.15);
    expect(previousProfileWeights("breaking")).toBeNull();
    expect(previousProfileWeights("does-not-exist")).toBeNull();
  });

  it("normalises custom slider weights", () => {
    const w = slidersToWeights({ freshness: 0.3, virality: 0.25, memeability: 0.2, diversity: 0.15, riskInverse: 0.05 }, { freshness: 50, memeability: 150, riskInverse: -10 });
    expect(w.freshness).toBe(0.5);
    expect(w.memeability).toBe(1);
    expect(w.riskInverse).toBe(0);
    expect(w.virality).toBe(0.25);
  });
});
