import { describe, expect, it } from "vitest";
import type { ClaimReviewRecord } from "@biaslens/shared";
import { computeMisinformationRisk, extractClaims, matchFactChecks, usableClaims, type FactCheckMatch } from "../src";
import fixture from "../../../fixtures/evals/fact-check-match-eval.json";

const now = new Date("2026-12-29T12:00:00Z");
const review = (claimReviewed: string, over: Partial<ClaimReviewRecord> = {}): ClaimReviewRecord => ({
  version: "claim-review-v1", reviewId: "cr_a1", recordId: "crv_1_a1", logicalVersion: 1, sourceId: "full-fact", sourceName: "Full Fact",
  url: "https://example.org/check", claimReviewed, originalRating: "False", normalizedVerdict: "false", ratingRule: "test", ratingConfidence: 0.9,
  reviewDate: "2026-11-01T00:00:00.000Z", publisherName: null, itemReviewedName: null, claimUrl: null,
  provenance: { version: "claim-review-v1", sourceId: "full-fact", fetchedAt: now.toISOString(), contentHash: "x" }, supersedes: null, fetchedAt: now.toISOString(), ...over,
});
const match = (claim: string, r: ClaimReviewRecord[]) => matchFactChecks([{ claimId: "c", text: claim }], r, { now });

describe("fact-check matching (PRJ-5662)", () => {
  it.each(fixture.pairs)("$claim / $review -> $expected", ({ claim, review: text, expected }) => {
    const band = match(claim, [review(text)])[0]?.band ?? "none";
    expect(band).toBe(expected === "missed" ? "none" : expected);
  });

  it("sends old or undated fact-checks to a person", () => {
    const text = "Vaccines contain tracking microchips";
    expect(match(text, [review(text, { reviewDate: "2024-01-01T00:00:00.000Z" })])[0].band).toBe("review");
    expect(match(text, [review(text, { reviewDate: null })])[0].band).toBe("review");
  });

  it("uses only the latest version of a fact-check", () => {
    const text = "Vaccines contain tracking microchips";
    const old = review(text);
    const updated = review(text, { recordId: "crv_2_a1", logicalVersion: 2, normalizedVerdict: "missing_context", originalRating: "Misleading" });
    expect(match(text, [old, updated])).toMatchObject([{ verdict: "missing_context" }]);
  });
});

describe("misinformation risk (PRJ-5672)", () => {
  const assess = (title: string, over: Partial<Parameters<typeof computeMisinformationRisk>[0]> = {}) =>
    computeMisinformationRisk({ story: { title, excerpt: null }, claims: usableClaims(extractClaims({ title })), independentOrigins: 3, reliabilityTier: 1, factCheckMatches: [], factChecksCompared: 0, now, ...over });
  const falseMatch = (band: "match" | "review") => ({ ...(match("Vaccines contain tracking microchips", [review("Vaccines contain tracking microchips")])[0] as FactCheckMatch), band });

  it("adds up its listed contributions", () => {
    const risk = assess("Banker accused of stealing £2m from charity", { independentOrigins: 1, reliabilityTier: 4 });
    expect(risk.contributions.map((c) => c.feature).sort()).toEqual(["corroboration", "source_reliability", "unproven_allegation"]);
    expect(risk.score).toBe(risk.contributions.reduce((s, c) => s + c.points, 0));
    expect(assess("Council approves new cycle lane").score).toBe(0);
  });

  it("acts on confirmed fact-check matches only", () => {
    const title = "Vaccines contain tracking microchips";
    expect(assess(title, { factCheckMatches: [falseMatch("match")] }).contributions.find((c) => c.feature === "fact_check")?.points).toBe(60);
    expect(assess(title, { factCheckMatches: [falseMatch("review")] }).contributions.some((c) => c.feature === "fact_check")).toBe(false);
  });

  it("does not punish a story that debunks the claim", () => {
    const risk = assess("Fact check: Vaccines contain tracking microchips is a false claim", { factCheckMatches: [falseMatch("match")] });
    expect(risk.band).toBe("low");
  });

  it("counts retractions above corrections", () => {
    expect(assess("Factory closes", { corrections: [{ type: "correction" }, { type: "retraction" }] }).band).toBe("high");
    expect(assess("Factory closes", { corrections: [{ type: "correction" }] }).score).toBe(15);
  });

  it("scores left, right and neutral wording the same", () => {
    const titles = ["Ministers slash benefits for families", "Ministers crack down on illegal immigrants", "Ministers change benefits for families"];
    expect(new Set(titles.map((t) => assess(t, { independentOrigins: 1, reliabilityTier: 3 }).score)).size).toBe(1);
  });
});
