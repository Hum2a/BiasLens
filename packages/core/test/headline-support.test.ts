import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateHeadlineSupport, headlineSupport, type HeadlineSupportItem } from "../src/index";

const { items } = JSON.parse(readFileSync(new URL("../../../fixtures/evals/headline-support.json", import.meta.url), "utf8")) as { items: HeadlineSupportItem[] };

describe("headlines that say more than their summary (PRJ-5675)", () => {
  it.each(["tuning", "unseen"] as const)("meets the bar on the %s set and marks the right word", (set) => {
    const r = evaluateHeadlineSupport(items.filter((x) => x.set === set));
    expect(r.precision).toBeGreaterThanOrEqual(0.9);
    expect(r.recall).toBeGreaterThanOrEqual(0.8);
    expect(r.elementMatch).toBeGreaterThanOrEqual(0.9);
  });

  it("gives the word, its place and what the summary says", () => {
    const h = "Council scraps free parking";
    const { status, issues } = headlineSupport(h, "The council could scrap free parking next month.");
    expect(status).toBe("goes_further");
    expect(issues).toEqual([{ kind: "certainty", element: "scraps", start: 8, end: 14, summarySays: "The council could scrap free parking next month." }]);
    expect(h.slice(issues[0]!.start, issues[0]!.end)).toBe("scraps");
  });

  it("does not compare different things", () => {
    const quiet = (h: string, s: string) => expect(headlineSupport(h, s).issues).toEqual([]);
    quiet("Police identify 48 victims in fraud case", "36 victims belong to one town. Police identify more each day.");
    quiet("Club tells all staff to delete accounts", "The club acted after several fans shared the team news with staff.");
    quiet("Aftermath of strikes seen in Havana", "The aftermath of the strikes could be seen in Havana on Monday.");
    quiet("Resident won nearly $26,000 from landlord", "The resident was told to pay nearly $20,000 by the landlord.");
  });

  it("does not check without a summary or in another language", () => {
    expect(headlineSupport("Council scraps free parking", null).status).toBe("not_checked");
    expect(headlineSupport("Council scraps free parking", "The council could scrap free parking.", "cy").status).toBe("not_checked");
  });
});
