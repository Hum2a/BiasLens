import { describe, expect, it } from "vitest";
import {
  ADAPTIVE_CADENCE_VERSION,
  DEFAULT_ADAPTIVE_CADENCE_POLICY,
  resolveAdaptiveCadence,
  resolveAdaptiveCadencePolicy,
  FETCH_QUEUE_VERSION,
  orderFairQueue,
  selectDueFeeds,
} from "../src/index";
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";

const base = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const NOW = new Date("2026-12-28T12:30:00Z");

describe("Adaptive polling cadence by source velocity (PRJ-5507)", () => {
  it("classifies velocity bands, clamps cadence and supports bounded env policy overrides", () => {
    expect(ADAPTIVE_CADENCE_VERSION).toBe("adaptive-cadence-v1");
    const feed = { cadenceMinutes: 10 };
    const high = resolveAdaptiveCadence(feed, { feedId: "f", itemsPerHour: 120 });
    expect(high).toMatchObject({ baseCadenceMinutes: 10, effectiveCadenceMinutes: 5, band: "high", reason: "high_velocity_faster", factor: 0.5, itemsPerHour: 120 });
    expect(high.version).toBe(ADAPTIVE_CADENCE_VERSION);
    const normal = resolveAdaptiveCadence(feed, { feedId: "f", itemsPerHour: 30 });
    expect(normal).toMatchObject({ effectiveCadenceMinutes: 10, band: "normal", reason: "normal_velocity_unchanged", factor: 1 });
    const low = resolveAdaptiveCadence(feed, { feedId: "f", itemsPerHour: 3 });
    expect(low).toMatchObject({ effectiveCadenceMinutes: 20, band: "low", reason: "low_velocity_slower", factor: 2 });
    const idle = resolveAdaptiveCadence(feed, { feedId: "f", itemsPerHour: 0 });
    expect(idle).toMatchObject({ effectiveCadenceMinutes: 20, band: "idle", reason: "idle_source_slower" });
    const unknown = resolveAdaptiveCadence(feed, { feedId: "f" });
    expect(unknown).toMatchObject({ effectiveCadenceMinutes: 10, band: "unknown", reason: "no_velocity_signal", itemsPerHour: null });
    const failed = resolveAdaptiveCadence(feed, { feedId: "f", itemsPerHour: 120, consecutiveFailures: 2 });
    expect(failed).toMatchObject({ effectiveCadenceMinutes: 10, band: "normal", reason: "failure_backoff_uses_base_cadence", factor: 1 });
    // Latest poll signal fallback: lastItems over cadence normalised to items/hour.
    expect(resolveAdaptiveCadence(feed, { feedId: "f", lastItems: 8, lastSuccessAt: NOW.toISOString() })).toMatchObject({ itemsPerHour: 48, band: "normal", effectiveCadenceMinutes: 10 });
    expect(resolveAdaptiveCadence(feed, { feedId: "f", lastItems: 0, lastSuccessAt: NOW.toISOString() })).toMatchObject({ itemsPerHour: 0, band: "idle", effectiveCadenceMinutes: 20 });
    expect(resolveAdaptiveCadence(feed, { feedId: "f", lastItems: 15, lastSuccessAt: NOW.toISOString() })).toMatchObject({ itemsPerHour: 90, band: "high", effectiveCadenceMinutes: 5 });
    // min/max clamps
    expect(resolveAdaptiveCadence({ cadenceMinutes: 3 }, { feedId: "f", itemsPerHour: 30 })).toMatchObject({ baseCadenceMinutes: 3, effectiveCadenceMinutes: 5, band: "normal" });
    expect(resolveAdaptiveCadence({ cadenceMinutes: 200 }, { feedId: "f", itemsPerHour: 1 })).toMatchObject({ effectiveCadenceMinutes: 240, band: "low" });
    expect(resolveAdaptiveCadence({ cadenceMinutes: 10 }, { feedId: "f", itemsPerHour: 999 }, { ...DEFAULT_ADAPTIVE_CADENCE_POLICY, minMinutes: 7 })).toMatchObject({ effectiveCadenceMinutes: 7, band: "high" });

    const custom = resolveAdaptiveCadencePolicy({
      FEED_ADAPTIVE_MIN_MINUTES: "2",
      FEED_ADAPTIVE_MAX_MINUTES: "90",
      FEED_ADAPTIVE_HIGH_ITEMS_PER_HOUR: "50",
      FEED_ADAPTIVE_LOW_ITEMS_PER_HOUR: "4",
      FEED_ADAPTIVE_FAST_FACTOR: "0.4",
      FEED_ADAPTIVE_SLOW_FACTOR: "3",
      FEED_ADAPTIVE_IDLE_FACTOR: "4",
    });
    expect(custom).toMatchObject({ version: ADAPTIVE_CADENCE_VERSION, minMinutes: 2, maxMinutes: 90, highItemsPerHour: 50, lowItemsPerHour: 4, fastFactor: 0.4, slowFactor: 3, idleFactor: 4 });
    const clamped = resolveAdaptiveCadencePolicy({ FEED_ADAPTIVE_MIN_MINUTES: "-5", FEED_ADAPTIVE_FAST_FACTOR: "9", FEED_ADAPTIVE_MAX_MINUTES: "99999" });
    expect(clamped.minMinutes).toBe(1);
    expect(clamped.fastFactor).toBe(1);
    expect(clamped.maxMinutes).toBe(1440);
    const bad = resolveAdaptiveCadencePolicy({ FEED_ADAPTIVE_MIN_MINUTES: "abc", FEED_ADAPTIVE_MAX_MINUTES: "2", FEED_ADAPTIVE_LOW_ITEMS_PER_HOUR: "999" });
    expect(bad.minMinutes).toBe(5);
    expect(bad.maxMinutes).toBeGreaterThanOrEqual(bad.minMinutes);
    expect(bad.lowItemsPerHour).toBeLessThanOrEqual(bad.highItemsPerHour);
  });

  it("applies adaptive cadence in selectDueFeeds only when enabled and exposes decision metadata", () => {
    const registry: SourceRegistry = { ...SOURCE_REGISTRY_SEED, feeds: [{ ...base, id: "adaptive-feed", cadenceMinutes: 10, priority: 1 }] };
    const lastSuccessAt = "2026-12-28T12:00:00.000Z";
    const highStates = { "adaptive-feed": { feedId: "adaptive-feed", lastSuccessAt, itemsPerHour: 120 } };
    // Default off: due at 12:10 as before.
    expect(selectDueFeeds(registry, highStates, new Date("2026-12-28T12:05:00Z")).length).toBe(0);
    expect(selectDueFeeds(registry, highStates, new Date("2026-12-28T12:10:00Z")).length).toBe(1);
    // Enabled: high velocity due at +5 min with metadata.
    expect(selectDueFeeds(registry, highStates, new Date("2026-12-28T12:04:00Z"), { adaptiveCadence: true }).length).toBe(0);
    const due = selectDueFeeds(registry, highStates, new Date("2026-12-28T12:05:00Z"), { adaptiveCadence: true });
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ baseCadenceMinutes: 10, effectiveCadenceMinutes: 5, cadenceBand: "high", cadenceReason: "high_velocity_faster", itemsPerHour: 120 });
    // Low velocity: waits 20 min instead of 10.
    const lowStates = { "adaptive-feed": { feedId: "adaptive-feed", lastSuccessAt, itemsPerHour: 2 } };
    expect(selectDueFeeds(registry, lowStates, new Date("2026-12-28T12:19:00Z"), { adaptiveCadence: true }).length).toBe(0);
    const lowDue = selectDueFeeds(registry, lowStates, new Date("2026-12-28T12:20:00Z"), { adaptiveCadence: true });
    expect(lowDue[0]).toMatchObject({ effectiveCadenceMinutes: 20, cadenceBand: "low" });
    // Policy override changes threshold/effective cadence.
    const customPolicy = resolveAdaptiveCadencePolicy({ FEED_ADAPTIVE_HIGH_ITEMS_PER_HOUR: "200" });
    expect(selectDueFeeds(registry, highStates, new Date("2026-12-28T12:09:00Z"), { adaptiveCadence: true, adaptivePolicy: customPolicy }).length).toBe(0);
    expect(selectDueFeeds(registry, highStates, new Date("2026-12-28T12:10:00Z"), { adaptiveCadence: true, adaptivePolicy: customPolicy }).length).toBe(1);
  });
});

describe("Global fetcher queue fairness across sources (PRJ-5509)", () => {
  it("round-robins across sources, respects optional per-source caps and reports stats", () => {
    expect(FETCH_QUEUE_VERSION).toBe("fair-fetch-queue-v1");
    const mk = (id: string, sourceId: string, priority = 1, overdueMs = 0) => ({ feed: { id, sourceId, priority }, overdueMs });
    const items = [
      mk("a1", "src-a", 1, 100), mk("a2", "src-a", 1, 90), mk("a3", "src-a", 1, 80), mk("a4", "src-a", 1, 70), mk("a5", "src-a", 1, 60),
      mk("b1", "src-b", 1, 50),
      mk("c1", "src-c", 2, 40),
    ];
    const fair = orderFairQueue(items, { maxFeeds: 4 });
    // Round 1: a1, b1, c1 (sources ordered by next priority/overdue/id); round 2: a2 -> source A gets 2, B/C get 1 each.
    expect(fair.items.map((i) => i.feed.id)).toEqual(["a1", "b1", "c1", "a2"]);
    expect(fair.stats).toMatchObject({ version: FETCH_QUEUE_VERSION, totalDue: 7, selected: 4, sources: 3, sourcesWithSelected: 3, rounds: 2, selectedBySource: { "src-a": 2, "src-b": 1, "src-c": 1 }, skippedByMaxFeeds: 3, skippedByMaxPerSource: 0 });
    // maxPerSource caps A to 1; B/C one each, rest skipped.
    const capped = orderFairQueue(items, { maxFeeds: 10, maxPerSource: 1 });
    expect(capped.items.map((i) => i.feed.id)).toEqual(["a1", "b1", "c1"]);
    expect(capped.stats).toMatchObject({ selected: 3, selectedBySource: { "src-a": 1, "src-b": 1, "src-c": 1 }, skippedByMaxPerSource: 4, skippedByMaxFeeds: 0 });
    // Without maxFeeds all items selected; deterministic order.
    const all = orderFairQueue(items);
    expect(all.items).toHaveLength(7);
    expect(all.items.slice(0, 3).map((i) => i.feed.id)).toEqual(["a1", "b1", "c1"]);
    // Next-round source ordering uses the next feed's priority: a2 priority 5 waits behind b1 priority 1.
    const mixed = orderFairQueue([mk("a1", "src-a", 1, 100), mk("a2", "src-a", 5, 90), mk("b1", "src-b", 1, 50)], { maxFeeds: 3 });
    expect(mixed.items.map((i) => i.feed.id)).toEqual(["a1", "b1", "a2"]);
    expect(orderFairQueue([], { maxFeeds: 5 }).stats).toMatchObject({ totalDue: 0, selected: 0, sources: 0 });
  });

  it("wires fair queue into selectDueFeeds with optional per-source caps", () => {
    const basePub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
    const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;
    const registry: SourceRegistry = {
      ...SOURCE_REGISTRY_SEED,
      publishers: [basePub, guardianPub],
      feeds: [
        { ...base, id: "a1", sourceId: "bbc-news", cadenceMinutes: 10, priority: 1, url: "https://a.example/1.xml" },
        { ...base, id: "a2", sourceId: "bbc-news", cadenceMinutes: 10, priority: 1, url: "https://a.example/2.xml" },
        { ...base, id: "a3", sourceId: "bbc-news", cadenceMinutes: 10, priority: 1, url: "https://a.example/3.xml" },
        { ...base, id: "b1", sourceId: "the-guardian", cadenceMinutes: 10, priority: 1, url: "https://b.example/1.xml" },
      ],
    };
    const now = new Date("2026-12-28T12:00:00Z");
    const states = Object.fromEntries(registry.feeds.map((f) => [f.id, { feedId: f.id, lastSuccessAt: now.toISOString() }]));
    // Legacy priority order would pick a1,a2 for maxFeeds=2 when all overdue equally; fair picks from both sources.
    const fair = selectDueFeeds(registry, states, new Date("2026-12-28T12:30:00Z"), { maxFeeds: 2, fairAcrossSources: true });
    expect(fair.map((d) => d.feed.sourceId)).toEqual(["bbc-news", "the-guardian"]);
    expect(fair.map((d) => d.feed.id)).toEqual(["a1", "b1"]);
    const legacy = selectDueFeeds(registry, states, new Date("2026-12-28T12:30:00Z"), { maxFeeds: 2 });
    expect(legacy.map((d) => d.feed.id)).toEqual(["a1", "a2"]);
    const capped = selectDueFeeds(registry, states, new Date("2026-12-28T12:30:00Z"), { maxFeeds: 10, fairAcrossSources: true, maxPerSource: 1 });
    expect(capped.map((d) => d.feed.id)).toEqual(["a1", "b1"]);
  });
});
