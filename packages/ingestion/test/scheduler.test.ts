import { describe, expect, it } from "vitest";
import { selectDueFeeds } from "../src/index";
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";

const base = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const registry: SourceRegistry = {
  ...SOURCE_REGISTRY_SEED,
  feeds: [
    { ...base, id: "a-p1-cadence10", cadenceMinutes: 10, priority: 1 },
    { ...base, id: "b-p1-cadence10", cadenceMinutes: 10, priority: 1 },
    { ...base, id: "c-p2-cadence15", cadenceMinutes: 15, priority: 2 },
    { ...base, id: "d-disabled", cadenceMinutes: 1, priority: 1, enabled: false },
  ],
};

describe("per-source scheduling fairness/cadence/priority (PRJ-6074)", () => {
  it("selects never-polled enabled feeds ordered by priority then id, capped by maxFeeds", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    const due = selectDueFeeds(registry, {}, now);
    expect(due.map((d) => d.feed.id)).toEqual(["a-p1-cadence10", "b-p1-cadence10", "c-p2-cadence15"]);
    const capped = selectDueFeeds(registry, {}, now, { maxFeeds: 2 });
    expect(capped.map((d) => d.feed.id)).toEqual(["a-p1-cadence10", "b-p1-cadence10"]);
  });

  it("respects per-feed cadence", () => {
    const states = {
      "a-p1-cadence10": { feedId: "a-p1-cadence10", lastSuccessAt: "2026-12-28T12:00:00.000Z" },
      "b-p1-cadence10": { feedId: "b-p1-cadence10", lastSuccessAt: "2026-12-28T12:00:00.000Z" },
      "c-p2-cadence15": { feedId: "c-p2-cadence15", lastSuccessAt: "2026-12-28T12:00:00.000Z" },
    };
    expect(selectDueFeeds(registry, states, new Date("2026-12-28T12:09:00Z")).map((d) => d.feed.id)).toEqual([]);
    expect(selectDueFeeds(registry, states, new Date("2026-12-28T12:10:00Z")).map((d) => d.feed.id)).toEqual(["a-p1-cadence10", "b-p1-cadence10"]);
    expect(selectDueFeeds(registry, states, new Date("2026-12-28T12:15:00Z")).map((d) => d.feed.id)).toEqual(["a-p1-cadence10", "b-p1-cadence10", "c-p2-cadence15"]);
  });

  it("applies exponential failure backoff (capped) and recovers on success timestamp", () => {
    const states = {
      "a-p1-cadence10": { feedId: "a-p1-cadence10", lastErrorAt: "2026-12-28T12:00:00.000Z", consecutiveFailures: 2 },
      "b-p1-cadence10": { feedId: "b-p1-cadence10", lastSuccessAt: "2026-12-28T12:00:00.000Z", consecutiveFailures: 0 },
      "c-p2-cadence15": { feedId: "c-p2-cadence15", lastSuccessAt: "2026-12-28T12:00:00.000Z" },
    };
    // a: cadence 10 + backoff 10*2^2=40 => 50 min; b: 10 min; c: 15 min
    expect(selectDueFeeds(registry, states, new Date("2026-12-28T12:10:00Z")).map((d) => d.feed.id)).toEqual(["b-p1-cadence10"]);
    expect(selectDueFeeds(registry, states, new Date("2026-12-28T12:15:00Z")).map((d) => d.feed.id)).toEqual(["b-p1-cadence10", "c-p2-cadence15"]);
    expect(selectDueFeeds(registry, states, new Date("2026-12-28T12:50:00Z")).map((d) => d.feed.id)).toEqual(["a-p1-cadence10", "b-p1-cadence10", "c-p2-cadence15"]);
    const highFail = selectDueFeeds(registry, { "a-p1-cadence10": { feedId: "a-p1-cadence10", lastErrorAt: "2026-12-28T12:00:00.000Z", consecutiveFailures: 9 } }, new Date("2026-12-28T12:30:00Z"), { maxBackoffMinutes: 60 });
    // backoff capped 60 => due at 12:70 = 13:10, not due at 12:30
    expect(highFail.map((d) => d.feed.id)).toEqual(["b-p1-cadence10", "c-p2-cadence15"]);
  });

  it("forceAll returns all enabled feeds deterministically", () => {
    const states = { "a-p1-cadence10": { feedId: "a-p1-cadence10", lastSuccessAt: "2026-12-28T12:00:00.000Z" } };
    const due = selectDueFeeds(registry, states, new Date("2026-12-28T12:00:30Z"), { forceAll: true });
    expect(due.length).toBe(3);
    expect(due.every((d) => d.feed.enabled)).toBe(true);
  });
});
