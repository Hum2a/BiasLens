import { describe, expect, it } from "vitest";
import { wordingDrift } from "../src/index";

const story = (publishedAt: string, score: number, extra = {}) => ({ publishedAt, fetchedAt: publishedAt, scores: { bias: { score } }, ...extra }) as any;

describe("Headline wording over time (PRJ-5976)", () => {
  it("widens the band when there are few headlines", () => {
    const { period, points } = wordingDrift([story("2026-12-28T09:00:00Z", 10), ...Array.from({ length: 50 }, () => story("2026-12-29T09:00:00Z", 10))]);
    expect(period).toBe("day");
    expect(points.map((p) => p.headlines)).toEqual([1, 50]);
    expect(points[0]!.high - points[0]!.low).toBeGreaterThan(4 * (points[1]!.high - points[1]!.low));
    expect(points[0]!.mean).toBe(10);
  });
  it("moves to weeks from Monday once there are over four weeks", () => {
    const { period, points } = wordingDrift([story("2026-11-25T09:00:00Z", -4), story("2026-12-28T00:00:00Z", 2), story("2027-01-03T23:59:00Z", 4)]);
    expect(period).toBe("week");
    expect(points.map((p) => [p.from, p.to, p.mean])).toEqual([["2026-11-23", "2026-11-29", -4], ["2026-12-28", "2027-01-03", 3]]);
  });
  it("skips unscored stories, copies and bad dates, and stays on the scale", () => {
    expect(wordingDrift([story("nonsense", 5), { ...story("2026-12-28T00:00:00Z", 5), scores: null }, story("2026-12-28T00:00:00Z", 5, { duplicateOf: "x" })]).points).toEqual([]);
    const [p] = wordingDrift([story("2026-12-28T00:00:00Z", 95)]).points;
    expect(p!.high).toBe(100);
  });
});
