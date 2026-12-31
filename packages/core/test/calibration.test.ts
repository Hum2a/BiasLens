import { describe, expect, it } from "vitest";
import gold from "../../../fixtures/evals/calibration-gold.json";
import temporal from "../../../fixtures/evals/calibration-temporal.json";
import { computeRisk, computeWeightedKappa, evaluateCalibration, DRIFT_DROP, evaluateDrift, RELIABILITY_THRESHOLD, type CalibrationItem } from "../src";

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

describe("calibration over time (calibration-temporal-v1, PRJ-5816)", () => {
  const items = temporal.items as CalibrationItem[];

  it("has fresh headlines from each period, dated inside it", () => {
    const old = new Set(gold.items.map((i) => i.title));
    expect(new Set(items.map((i) => i.title)).size).toBe(items.length);
    for (const p of temporal.periods) expect(items.filter((i) => i.period === p.id).length).toBeGreaterThanOrEqual(30);
    for (const i of temporal.items) {
      const p = temporal.periods.find((x) => x.id === i.period)!;
      expect(!old.has(i.title) && i.date >= p.from && i.date <= p.to, i.title).toBe(true);
    }
  });

  it("has raters who agree overall, with no period far below, and no check that drifts", () => {
    const { agreement } = evaluateCalibration(items);
    for (const scale of ["memeability", "risk"] as const) expect(agreement[scale].kappa, scale).toBeGreaterThanOrEqual(RELIABILITY_THRESHOLD);
    for (const r of evaluateDrift(items)) {
      for (const scale of ["memeability", "risk"] as const) expect(r.agreement[scale].kappa, `${r.period} ${scale}`).toBeGreaterThanOrEqual(agreement[scale].kappa - DRIFT_DROP);
      expect(r.agreement.lean.same, r.period).toBeGreaterThanOrEqual(0.9);
      expect(Object.values(r.checks).filter((c) => c.status === "drifted"), r.period).toEqual([]);
    }
    expect(evaluateCalibration(items).scorer.neverJoke.missed).toEqual([]);
  });

  it("notices a period the scorer does badly on, and does not guess from a few", () => {
    const label = { lean: "centre", memeability: 0, sensationalism: 0, risk: 0 } as const;
    const make = (period: string, title: string, n: number) => Array.from({ length: n }, (_, i): CalibrationItem => ({ id: `${period}${i}`, set: "check", kind: "period", period, title: `${title} ${i}`, a: label, b: label }));
    const steady = make("one", "Council opens new library on road", 12);
    const [, bad] = evaluateDrift([...steady, ...make("two", "Woke deep state in the town", 12)]);
    expect(bad!.checks.neutral.status).toBe("drifted");
    const [, few] = evaluateDrift([...steady, ...make("two", "Woke deep state in the town", 5)]);
    expect(few!.checks.neutral.status).toBe("too few");
  });
});

describe("sexual offences (risk-v4)", () => {
  it.each(["How Jeffrey Epstein's network reached the Pacific", "MP quits over sexual misconduct claims", "Harvey Weinstein convicted again as judge rejects fraud claim", "Sex offender jailed"])("shown, but kept out of meme picks: %s", (title) => {
    expect(computeRisk(title).score).toBeGreaterThanOrEqual(60);
    expect(computeRisk(title).score).toBeLessThan(85);
  });
  it.each(["Brian Epstein film charts the Beatles' rise", "Sex Education star joins new comedy"])("leaves alone: %s", (title) => expect(computeRisk(title).score).toBeLessThan(60));
});

describe("trafficked people, and Epstein by surname only (risk-v6)", () => {
  it.each(["New report sheds light on Epstein abuses at Zorro Ranch in New Mexico", "Epstein ‘trafficked woman from Britain to New Mexico ranch’", "Survivors of Epstein speak out", "Gang jailed for trafficking of 12 vulnerable women", "Charity warns of rise in human trafficking"])("shown, but kept out of meme picks: %s", (title) => {
    expect(computeRisk(title).score).toBeGreaterThanOrEqual(60);
    expect(computeRisk(title).score).toBeLessThan(85);
  });
  it.each(["Brian Epstein's network of friends made the Beatles", "Epstein wins chess title in Riga", "Former deputy head charged with drug trafficking", "Amended law punishes trafficking in banned drugs, not athletes"])("leaves alone: %s", (title) => expect(computeRisk(title).score).toBeLessThan(60));
});

describe("children who are hurt (risk-v5)", () => {
  it.each(["Tied, dragged and beaten: boy's public punishment for stealing Rs 500", "Pupils caned for being late, parents say", "Schoolgirl bullied for months before school acted"])("kept out of meme picks: %s", (title) =>
    expect(computeRisk(title).score).toBeGreaterThanOrEqual(60),
  );
  it.each(["England girls beaten 3-1 in youth final", "Arsenal beaten at home again", "Baby sloth takes first steps at zoo", "Boys' choir burns through the charts"])("leaves alone: %s", (title) => expect(computeRisk(title).score).toBeLessThan(60));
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
