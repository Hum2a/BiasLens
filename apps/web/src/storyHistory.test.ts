import { describe, expect, it } from "vitest";
import { coverageAt, describeState, utcLabel, type CoverageEvent } from "./storyHistory";

const ev = (at: string, sourceId: string, wording: number | null, kind: CoverageEvent["kind"] = "report"): CoverageEvent => ({ at, kind, storyId: `${sourceId}-${at}`, sourceId, sourceName: sourceId, url: "", headline: "h", was: null, reasons: [], firstFromOutlet: true, wording });

describe("story history (PRJ-5950)", () => {
  const events = [ev("2026-12-30T08:00:00.000Z", "a", -20), ev("2026-12-30T09:00:00.000Z", "b", 10), ev("2026-12-30T09:30:00.000Z", "b", 10, "headline_edit"), ev("2026-12-30T10:00:00.000Z", "b", null)];
  it("shows the story as it stood at a time", () => {
    expect(coverageAt(events, "2026-12-30T08:30:00.000Z")).toEqual({ reports: 1, outlets: 1, wording: { low: -20, middle: -20, high: -20 } });
    expect(coverageAt(events, "2026-12-30T10:00:00.000Z")).toEqual({ reports: 3, outlets: 2, wording: { low: -20, middle: -5, high: 10 } });
  });
  it("says it in words, without inventing a score", () => {
    expect(describeState(coverageAt(events, "2026-12-30T10:00:00.000Z"))).toBe("3 reports from 2 outlets. Headline wording from −20 to +10, middle −5.");
    expect(describeState({ reports: 1, outlets: 1, wording: null })).toBe("1 report from 1 outlet.");
    expect(utcLabel("2026-12-30T08:05:00.000Z")).toBe("2026-12-30 08:05 UTC");
  });
});
