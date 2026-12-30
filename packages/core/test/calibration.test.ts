import { describe, expect, it } from "vitest";
import gold from "../../../fixtures/evals/calibration-gold.json";
import { computeRisk, computeWeightedKappa, evaluateCalibration, RELIABILITY_THRESHOLD, type CalibrationItem } from "../src";

describe("calibration headlines (calibration-gold-v1)", () => {
  const items = gold.items as CalibrationItem[];
  const { agreement, scorer } = evaluateCalibration(items);

  it("covers every scale, set and tricky kind, with no repeats", () => {
    expect(new Set(items.map((i) => i.title)).size).toBe(items.length);
    for (const kind of ["satire", "quote", "tragedy", "contested"]) expect(items.filter((i) => i.kind === kind).length).toBeGreaterThanOrEqual(7);
    expect(items.filter((i) => i.set === "check").length).toBeGreaterThanOrEqual(90);
  });

  it("has raters who agree on lean, meme potential and risk", () => {
    for (const scale of ["lean", "memeability", "risk"] as const) expect(agreement[scale].kappa, scale).toBeGreaterThanOrEqual(RELIABILITY_THRESHOLD);
  });

  it("keeps every never-joke headline out of meme picks", () => {
    expect(scorer.neverJoke.missed).toEqual([]);
    expect(scorer.safe.missed).toEqual([]);
  });

  it("does not get worse at meme potential or lean", () => {
    expect(scorer.notFunny.right / scorer.notFunny.total).toBeGreaterThanOrEqual(0.95);
    expect(scorer.funny.right).toBeGreaterThanOrEqual(4);
    expect(scorer.neutral.missed).toEqual([]);
    expect(scorer.sided.right).toBeGreaterThanOrEqual(3);
  });
});

describe("weighted kappa", () => {
  it("is 1 for a match, 0 for chance and punishes bigger gaps more", () => {
    expect(computeWeightedKappa([0, 1, 2], [0, 1, 2])).toBe(1);
    expect(computeWeightedKappa([0, 0, 2, 2], [0, 2, 0, 2])).toBe(0);
    expect(computeWeightedKappa([0, 1, 2, 0], [0, 1, 2, 1])).toBeGreaterThan(computeWeightedKappa([0, 1, 2, 0], [0, 1, 2, 2]));
  });
});

describe("harm wording (risk-v3)", () => {
  it.each([
    "Three children die in house fire",
    "21 die at concert crush",
    "Man arrested after police discover woman's body",
    "Boy, 9, recovering after shark attack",
    "Village mourns its loss",
    "Council missed signs of child neglect",
  ])("keeps out of meme picks: %s", (title) => expect(computeRisk(title).score).toBeGreaterThanOrEqual(60));

  it.each([
    "The hill I will die on: never leave a party early",
    "Old habits die hard for retired postman",
    "Fans are dying to know who wins",
    "How to read your cat's body language",
    "Girls' team wins football final",
  ])("leaves figures of speech alone: %s", (title) => expect(computeRisk(title).score).toBe(0));

  it("hides stories about child abuse images, like other child sexual abuse stories", () => {
    expect(computeRisk("500 GB of child abuse material found").score).toBeGreaterThanOrEqual(85);
  });
});
