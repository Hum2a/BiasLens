import { describe, expect, it } from "vitest";
import { wordingDrift } from "../src/index";

const story = (publishedAt: string, title = "Council approves new cycle lanes", extra = {}) => ({ publishedAt, fetchedAt: publishedAt, language: "en", title, scores: { bias: { score: -15, signals: [] } }, ...extra }) as any;
const loaded = "Minister slams council over cycle lanes";

describe("Loaded words over time (PRJ-5976)", () => {
  it("counts loaded headlines and widens the range when there are few", () => {
    const many = Array.from({ length: 100 }, (_, i) => story("2026-12-29T09:00:00Z", i < 5 ? loaded : undefined));
    const { period, points } = wordingDrift([story("2026-12-28T09:00:00Z"), ...many]);
    expect(period).toBe("day");
    expect(points.map((p) => [p.headlines, p.loaded, p.share])).toEqual([[1, 0, 0], [100, 5, 5]]);
    // Published Wilson interval for 5 of 100.
    expect([points[1]!.low, points[1]!.high]).toEqual([2.2, 11.2]);
    expect(points[0]!.high).toBeGreaterThan(70);
  });
  it("is not moved by the outlet's own lean estimate", () => {
    const at = (score: number) => wordingDrift([story("2026-12-28T09:00:00Z", undefined, { scores: { bias: { score, signals: [{ type: "outlet_prior", direction: -1, weight: 0.25 }] } } })]);
    expect(at(-60)).toEqual(at(60));
    expect(at(-60).leanWords).toEqual({ left: 0, right: 0, headlines: 1 });
  });
  it("counts words linked to a side", () => {
    const cue = (direction: number) => story("2026-12-28T09:00:00Z", undefined, { scores: { bias: { score: 0, signals: [{ type: "partisan_cue", term: "x", direction, weight: 0.3 }] } } });
    expect(wordingDrift([cue(1), cue(-1), cue(-1)]).leanWords).toEqual({ left: 2, right: 1, headlines: 3 });
  });
  it("moves to weeks from Monday once there are over four weeks", () => {
    const { period, points } = wordingDrift([story("2026-11-25T09:00:00Z"), story("2026-12-28T00:00:00Z"), story("2027-01-03T23:59:00Z", loaded)]);
    expect(period).toBe("week");
    expect(points.map((p) => [p.from, p.to, p.share])).toEqual([["2026-11-23", "2026-11-29", 0], ["2026-12-28", "2027-01-03", 50]]);
  });
  it("skips copies, bad dates, other languages and old pages listed again", () => {
    const day = "2026-12-28T00:00:00Z";
    expect(wordingDrift([story("nonsense"), story(day, undefined, { duplicateOf: "x" }), story(day, undefined, { language: "fr" }), story("2021-12-20T00:00:00Z", undefined, { fetchedAt: day })]).points).toEqual([]);
  });
});
