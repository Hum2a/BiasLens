import { describe, expect, it } from "vitest";
import { PRESETS, PREVIOUS_RANKING_PROFILE, RANKING_CHANGELOG } from "@biaslens/shared";
import { ALERT_INTERVALS_MS, SAVED_ALERT_THRESHOLDS, QUEUE_COLUMNS, addToCollection, applyPortableImport, assignQueueCard, biasPlainLabel, biasSpectrumAria, biasToPercent, buildFeedQuery, buildPortableBundle, buildSavedChangeDigest, chronologicalSort, collectionShareUrl, collectionSpectrum, confidenceLabel, describeLean, createCollection, createSavedSearch, decodeCollectionShare, describeSavedSearch, detectSavedItemChanges, diffFeedItems, diversityWarning, dueSavedSearchAlerts, encodeCollectionShare, findBeat, formatNumber, formatRelativeTime, groupFeedItems, highlightParts, isTextSize, lifecycleLabel, localeDirection, maskOutletName, markSavedSearchAlertRun, memeabilityCalibration, moveQueueCard, nextFocusIndex, normalizeQueueBoard, normalizeReadingQueue, previousProfileWeights, previewPortableImport, queueBoardStats, queueCardAgeTint, readingQueueStats, removeFromCollection, removeSavedSearch, reorderReadingQueue, restoreSavedSearch, riskTier, savedSearchAlertPreview, savedSearchMatchesItems, savedSearchQuery, setCollectionVisibility, setSavedSearchAlert, slidersToWeights, snapshotSavedItem, textSizeStep, updateCollectionNote, BEATS, TEXT_SIZE_LABELS, type FeedItem } from "./lib";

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
    expect(describeLean(0, "none", 0.2)).toEqual({ value: "not found", label: "no lean found", basis: "no words pointed left or right, which is not the same as centre" });
    expect(describeLean(-15, "outlet", 0.28).basis).toBe("our estimate of the outlet, not of this headline");
    expect(describeLean(26, "words", 0.5)).toEqual({ value: "+26", label: "moderately right-leaning", basis: "medium confidence" });
    expect(describeLean(0, undefined, 0.2).label).toBe("near centre");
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
    expect(entry.version).toBe("presets-v2");
    expect(entry.changes.length).toBeGreaterThan(0);
    for (const ch of entry.changes) {
      expect(previousProfileWeights(ch.preset)![ch.field]).toBe(ch.before);
      expect((PRESETS[ch.preset].weights as Record<string, number>)[ch.field]).toBe(ch.after);
    }
    expect(PREVIOUS_RANKING_PROFILE.version).toBe("presets-v1");
    expect(PREVIOUS_RANKING_PROFILE.weightsByPreset["meme-hunt"]!.memeability).toBe(0.45);
    expect(previousProfileWeights("safe-viral")!.virality).toBe(0.25);
    // Balanced did not change in presets-v2, so it has no previous profile to restore.
    expect(previousProfileWeights("balanced")).toBeNull();
    expect(previousProfileWeights("does-not-exist")).toBeNull();
  });

  it("maintains reading queue order, reorder and progress stats (PRJ-5993)", () => {
    expect(normalizeReadingQueue(["a", "b", "c"], ["c", "z", "a", "a"])).toEqual(["c", "a", "b"]);
    expect(normalizeReadingQueue([], ["a"])).toEqual([]);
    expect(reorderReadingQueue(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(reorderReadingQueue(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(reorderReadingQueue(["a", "b"], "a", -1)).toEqual(["a", "b"]);
    expect(reorderReadingQueue(["a", "b"], "c", 1)).toEqual(["a", "b"]);
    const s = readingQueueStats(["a", "b", "c", "d"], ["a", "c"]);
    expect(s).toEqual({ total: 4, read: 2, unread: 2, percent: 50, estimatedMinutes: 3, resumeId: "b" });
    expect(readingQueueStats([], [])).toEqual({ total: 0, read: 0, unread: 0, percent: 0, estimatedMinutes: 0, resumeId: null });
    expect(readingQueueStats(["a"], ["a"]).resumeId).toBeNull();
  });

  it("saves searches as named views with exact query reproduction and undo (PRJ-5985)", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    const input = { preset: "deep-dive", q: "budget", topic: "politics", sourceId: "bbc-news,the-guardian", minMeme: 30, hideRisky: true, sort: "recency", groupBy: "time" as const, chronological: false, weights: { diversity: 0.4 } };
    const s = createSavedSearch("  UK budget  ", input, now, "ss_test");
    expect(s.name).toBe("UK budget");
    expect(s.id).toBe("ss_test");
    expect(s.alerts).toEqual({ enabled: false, frequency: "daily", lastRunAt: null });
    const q = savedSearchQuery(s);
    expect(q).toContain("preset=deep-dive");
    expect(q).toContain("q=budget");
    expect(q).toContain("topic=politics");
    expect(q).toContain("sourceId=bbc-news%2Cthe-guardian");
    expect(q).toContain("minMeme=30");
    expect(q).toContain("maxRisk=59");
    expect(q).toContain("sort=recency");
    expect(q).toContain("weights=");
    expect(describeSavedSearch(s)).toContain("UK budget".replace("UK budget", "budget"));
    expect(describeSavedSearch(s)).toContain("group time");
    // remove + restore undo
    const { list, removed } = removeSavedSearch([s], "ss_test");
    expect(list).toEqual([]);
    expect(removed!.index).toBe(0);
    expect(restoreSavedSearch(removed!, list)).toEqual([s]);
    expect(restoreSavedSearch(removed!, [s])).toEqual([s]); // no duplicate
    // alert opt-in: off by default; preview before enabling; due after interval
    expect(dueSavedSearchAlerts([s], new Date(now.getTime() + 2 * ALERT_INTERVALS_MS.daily))).toEqual([]);
    const enabled = setSavedSearchAlert(s, true, "daily", now);
    expect(enabled.alerts.enabled).toBe(true);
    expect(enabled.alerts.lastRunAt).toBe(now.toISOString());
    expect(dueSavedSearchAlerts([enabled], new Date(now.getTime() + 23 * 3600_000))).toEqual([]);
    const dueAt = new Date(now.getTime() + 24 * 3600_000);
    expect(dueSavedSearchAlerts([enabled], dueAt).length).toBe(1);
    const ran = markSavedSearchAlertRun(enabled, dueAt);
    expect(dueSavedSearchAlerts([ran], new Date(dueAt.getTime() + 1000))).toEqual([]);
    expect(setSavedSearchAlert(enabled, false).alerts.enabled).toBe(false);
  });

  it("previews saved-search alert matches from current feed items (PRJ-5985)", () => {
    const make = (id: string, headline: string, topic: string, m: number, risk: number, source = "BBC News"): FeedItem => ({
      rank: 1, clusterId: `cl_${id}`, storyId: `st_${id}`, headline, sourceName: source, url: `https://x.test/${id}`, publishedAt: null,
      preset: "balanced", composite: 50, scores: { bias: 0, biasConfidence: 0.3, biasSpread: 0, virality: 30, memeability: m, freshness: 80, risk, diversity: 0 },
      explanation: "", contributions: [], riskAdjustment: { included: true, multiplier: 1 }, computedAt: "", presetVersion: "", weights: {}, memberCount: 1, lifecycle: "developing", topics: [topic],
      summary: "", confidence: 0.5, bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} }, otherHeadlines: [], storyScores: null, rights: null, attribution: source,
    });
    const items = [make("1", "Budget deal reached", "politics", 80, 10), make("2", "Budget row continues", "politics", 40, 10), make("3", "Budget risk story", "politics", 90, 70), make("4", "Cricket result", "sport", 90, 10)];
    const now = new Date("2026-12-28T12:00:00Z");
    const s = setSavedSearchAlert(createSavedSearch("Budget", { preset: "balanced", q: "budget", topic: "politics", sourceId: "", minMeme: 50, hideRisky: true, sort: "", groupBy: "none", chronological: false }, now, "ss_a"), false);
    expect(savedSearchMatchesItems(s, items).map((i) => i.clusterId)).toEqual(["cl_1"]);
    const preview = savedSearchAlertPreview(s, items);
    expect(preview.matchCount).toBe(1);
    expect(preview.topMatches[0].headline).toBe("Budget deal reached");
    expect(preview.summary).toContain("1 matching story");
    const noTopic = { ...s, topic: "" };
    expect(savedSearchMatchesItems(noTopic, items).map((i) => i.clusterId)).toEqual(["cl_1"]); // item 2 below minMeme, item 3 hidden risk, item 4 no "budget"
    expect(savedSearchMatchesItems({ ...noTopic, minMeme: 30 }, items).map((i) => i.clusterId)).toEqual(["cl_1", "cl_2"]); // hideRisky still excludes item 3
  });

  it("detects saved-item changes with explained thresholds and batches digest (PRJ-5997)", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    const make = (opts: { headline?: string; sources?: number; memberCount?: number; median?: number; spread?: number } = {}): FeedItem => {
      const { headline = "Cat mayor", sources = 2, memberCount = 2, median = 0, spread = 10 } = opts;
      return {
        rank: 1, clusterId: "cl_cat", storyId: "st_cat", headline, sourceName: "BBC News", url: "https://x.test/cat", publishedAt: null,
        preset: "balanced", composite: 50, scores: { bias: median, biasConfidence: 0.5, biasSpread: spread, virality: 30, memeability: 70, freshness: 80, risk: 20, diversity: 0 },
        explanation: "", contributions: [], riskAdjustment: { included: true, multiplier: 1 }, computedAt: "", presetVersion: "", weights: {}, memberCount, lifecycle: "developing", topics: ["weird"],
        summary: "", confidence: 0.5, bias: { median, min: median, max: median, spread, bySource: {} },
        otherHeadlines: Array.from({ length: Math.max(0, sources - 1) }, (_, i) => ({ storyId: `st_${i}`, sourceId: `s${i}`, sourceName: `Src ${i}`, headline: "", url: "", publishedAt: null, bias: null })),
        storyScores: null, rights: null, attribution: "BBC News",
      };
    };
    const base = snapshotSavedItem(make(), now.toISOString());
    expect(detectSavedItemChanges(undefined, make())).toBeNull();
    expect(detectSavedItemChanges(base, make(), now.toISOString())).toBeNull();
    // new outlet
    const grew = detectSavedItemChanges(base, make({ sources: 3, memberCount: 3 }), now.toISOString())!;
    expect(grew.changes.map((c) => c.type)).toEqual(["new_source"]);
    expect(grew.changes[0].summary).toContain("2 → 3");
    // correction
    const corrected = detectSavedItemChanges(base, make({ headline: "Cat mayor resigns" }), now.toISOString())!;
    expect(corrected.changes[0].type).toBe("correction");
    expect(corrected.changes[0].before).toBe("Cat mayor");
    expect(corrected.changes[0].after).toBe("Cat mayor resigns");
    // spectrum shift threshold: 7 below, 8 at/above
    expect(detectSavedItemChanges(base, make({ median: 7 }))).toBeNull();
    const shift = detectSavedItemChanges(base, make({ median: -8 }), now.toISOString())!;
    expect(shift.changes[0].type).toBe("spectrum_shift");
    expect(shift.changes[0].summary).toContain(String(SAVED_ALERT_THRESHOLDS.spectrumMedianShift));
    expect(detectSavedItemChanges(base, make({ spread: 24 }))).toBeNull();
    const spreadShift = detectSavedItemChanges(base, make({ spread: 25 }), now.toISOString())!;
    expect(spreadShift.changes[0].type).toBe("spectrum_shift");
    expect(spreadShift.changes[0].summary).toContain("spread");
    // digest batching + opt-in filter
    const other = { ...grew, clusterId: "cl_other" };
    expect(buildSavedChangeDigest([grew, other], [], true).count).toBe(0);
    const d = buildSavedChangeDigest([grew, other], ["cl_cat"], true);
    expect(d.count).toBe(1);
    expect(d.mode).toBe("digest");
    expect(d.summary).toContain("batched digest");
    expect(buildSavedChangeDigest([grew, other], ["cl_cat", "cl_other"], false).mode).toBe("individual");
  });

  it("runs the meme queue board: columns, keyboard move rules, assignee, ageing, calibration (PRJ-5994, PRJ-5974)", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    expect(QUEUE_COLUMNS.map((c) => c.id)).toEqual(["candidate", "drafting", "posted", "dropped"]);
    let board = normalizeQueueBoard(["cl_a", "cl_b"], { cl_a: { clusterId: "cl_a", column: "drafting", assignee: "agent", postedUrl: null, dropReason: null, addedAt: "2026-12-28T08:00:00Z", updatedAt: "2026-12-28T08:00:00Z", memeability: 80, risk: 20 } }, { cl_b: { memeability: 40, risk: 65 } }, now);
    expect(Object.keys(board)).toEqual(["cl_a", "cl_b"]);
    expect(board.cl_b).toMatchObject({ column: "candidate", assignee: "unassigned", memeability: 40, risk: 65 });
    expect(normalizeQueueBoard(["cl_a"], board, {}, now).cl_b).toBeUndefined();
    // move between columns
    const r1 = moveQueueCard(board, "cl_b", "drafting", { now });
    expect(r1.error).toBeUndefined();
    board = r1.board;
    expect(board.cl_b.column).toBe("drafting");
    // dropping requires a reason
    const badDrop = moveQueueCard(board, "cl_b", "dropped", { now });
    expect(badDrop.error).toMatch(/reason/i);
    expect(badDrop.board.cl_b.column).toBe("drafting");
    const drop = moveQueueCard(board, "cl_b", "dropped", { reason: "  stale  ", now: new Date(now.getTime() + 1000) });
    expect(drop.error).toBeUndefined();
    expect(drop.board.cl_b).toMatchObject({ column: "dropped", dropReason: "stale" });
    // posted requires valid http(s) URL
    const noUrl = moveQueueCard(board, "cl_a", "posted", { now });
    expect(noUrl.error).toMatch(/link/i);
    const badUrl = moveQueueCard(board, "cl_a", "posted", { postedUrl: "javascript:alert(1)", now });
    expect(badUrl.error).toMatch(/link/i);
    const posted = moveQueueCard(board, "cl_a", "posted", { postedUrl: "https://meme.humza.website/p/1", now });
    expect(posted.error).toBeUndefined();
    expect(posted.board.cl_a.postedUrl).toBe("https://meme.humza.website/p/1");
    // moving back clears dropped reason
    expect(moveQueueCard(drop.board, "cl_b", "candidate", { now }).board.cl_b.dropReason).toBeNull();
    // assignee visible
    const assigned = assignQueueCard(posted.board, "cl_b", "human", now);
    expect(assigned.cl_b.assignee).toBe("human");
    const withDrop = moveQueueCard(posted.board, "cl_b", "dropped", { reason: "stale", now });
    expect(queueBoardStats(withDrop.board)).toEqual({ counts: { candidate: 0, drafting: 0, posted: 1, dropped: 1 }, total: 2, postedRate: 0.5 });
    // ageing tint thresholds
    expect(queueCardAgeTint({ updatedAt: "2026-12-28T11:00:00Z" }, now).level).toBe("fresh");
    expect(queueCardAgeTint({ updatedAt: "2026-12-28T08:00:00Z" }, now)).toMatchObject({ level: "aging", label: "Aging 4h" });
    expect(queueCardAgeTint({ updatedAt: "2026-12-27T22:00:00Z" }, now)).toMatchObject({ level: "stale", label: "Stale 14h" });
    expect(queueCardAgeTint({ updatedAt: "2026-12-26T12:00:00Z" }, now)).toMatchObject({ level: "cold", label: "Cold 2d" });
    // local memeability calibration posted vs dropped
    const cal = memeabilityCalibration({ a: { ...withDrop.board.cl_a, memeability: 80 }, b: { ...withDrop.board.cl_b, memeability: 40 } });
    expect(cal.postedCount).toBe(1);
    expect(cal.droppedCount).toBe(1);
    expect(cal.postedAvg).toBe(80);
    expect(cal.droppedAvg).toBe(40);
    expect(cal.delta).toBe(40);
    expect(cal.note).toContain("Local queue calibration");
    expect(memeabilityCalibration({}).note).toContain("Not enough");
  });

  it("curates collections with notes, explicit visibility, spectrum summary and public share link (PRJ-5995)", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    let col = createCollection("  Local elections  ", ["cl_1", "cl_2", "cl_1"], now, "col_test");
    expect(col.title).toBe("Local elections");
    expect(col.visibility).toBe("private"); // private by default
    expect(col.items.length).toBe(2);
    expect(collectionShareUrl(col)).toBeNull(); // no public link while private
    col = addToCollection(col, "cl_3", now);
    expect(col.items.length).toBe(3);
    expect(addToCollection(col, "cl_1", now)).toBe(col);
    col = updateCollectionNote(col, "cl_2", "Good compare example", now);
    expect(col.items.find((i) => i.clusterId === "cl_2")!.note).toBe("Good compare example");
    col = removeFromCollection(col, "cl_3", now);
    expect(col.items.length).toBe(2);
    const pub = setCollectionVisibility(col, "public", now);
    expect(pub.visibility).toBe("public");
    const url = collectionShareUrl(pub, "https://biaslens.humza.website")!;
    expect(url).toContain("?collection=");
    const token = url.split("?collection=")[1];
    expect(decodeCollectionShare(token)).toEqual(pub);
    expect(decodeCollectionShare(token)).toEqual({ ...pub, visibility: "public" });
    expect(decodeCollectionShare("not-a-valid-token")).toBeNull();
    expect(setCollectionVisibility(pub, "private").visibility).toBe("private");
    // spectrum computed from member clusters
    const mk = (id: string, median: number, spread: number, source: string): FeedItem => ({
      rank: 1, clusterId: id, storyId: `st_${id}`, headline: `H ${id}`, sourceName: source, url: `https://x.test/${id}`, publishedAt: null,
      preset: "balanced", composite: 50, scores: { bias: median, biasConfidence: 0.5, biasSpread: spread, virality: 30, memeability: 50, freshness: 80, risk: 10, diversity: 0 },
      explanation: "", contributions: [], riskAdjustment: { included: true, multiplier: 1 }, computedAt: "", presetVersion: "", weights: {}, memberCount: 1, lifecycle: "developing", topics: ["politics"],
      summary: "", confidence: 0.5, bias: { median, min: median, max: median, spread, bySource: {} }, otherHeadlines: [], storyScores: null, rights: null, attribution: source,
    });
    const spec = collectionSpectrum(col, [mk("cl_1", -20, 10, "BBC News"), mk("cl_2", 30, 30, "The Guardian")]);
    expect(spec.storyCount).toBe(2);
    expect(spec.outletCount).toBe(2);
    expect(spec.medianBias).toBe(5); // average of -20 and 30 = 5 -> balanced-ish
    expect(spec.minBias).toBe(-20);
    expect(spec.maxBias).toBe(30);
    expect(spec.avgSpread).toBe(20);
    expect(spec.left).toBe(1);
    expect(spec.right).toBe(1);
    expect(spec.centre).toBe(0);
    expect(spec.label).toContain("balanced coverage");
    expect(collectionSpectrum(col, [mk("cl_1", -30, 20, "BBC News"), mk("cl_2", -20, 20, "The Guardian")]).label).toContain("left-leaning coverage");
    expect(collectionSpectrum(col, []).storyCount).toBe(0);
  });

  it("normalises custom slider weights", () => {
    const w = slidersToWeights({ freshness: 0.3, virality: 0.25, memeability: 0.2, diversity: 0.15, riskInverse: 0.05 }, { freshness: 50, memeability: 150, riskInverse: -10 });
    expect(w.freshness).toBe(0.5);
    expect(w.memeability).toBe(1);
    expect(w.riskInverse).toBe(0);
    expect(w.virality).toBe(0.25);
  });
});
