import { describe, expect, it } from "vitest";
import gold from "../../../fixtures/evals/calibration-gold.json";
import temporal from "../../../fixtures/evals/calibration-temporal.json";
import { labelIssues, pickForLabelling, type CalibrationItem, type Scale } from "../src";

const goldItems = gold.items as CalibrationItem[];
const weekItems = temporal.items as CalibrationItem[];
const pool = weekItems.map((i) => ({ id: i.id, title: i.title, source: i.source! }));

describe("choosing headlines to label (PRJ-5818)", () => {
  it("gives the same picks for the same input, in any order, and never one already labelled or picked", () => {
    const a = pickForLabelling(pool, goldItems, 32, "r1");
    expect(pickForLabelling([...pool].reverse(), goldItems, 32, "r1")).toEqual(a);
    expect(new Set(a.map((p) => p.title)).size).toBe(32);
    const first = weekItems.filter((i) => a.some((p) => p.id === i.id));
    expect(pickForLabelling(pool, [...goldItems, ...first], 32, "r1").filter((p) => a.some((q) => q.id === p.id))).toEqual([]);
  });

  it("keeps about a third random, and no outlet over a sixth of the batch", () => {
    const picks = pickForLabelling(pool, goldItems, 48, "r1");
    expect(picks.filter((p) => p.reason === "random").length).toBeGreaterThanOrEqual(15);
    const bySource = picks.reduce<Record<string, number>>((n, p) => ({ ...n, [p.source]: (n[p.source] ?? 0) + 1 }), {});
    expect(Math.max(...Object.values(bySource))).toBeLessThanOrEqual(8);
  });

  it("finds problems on the scale each reason is for more often than chance", { timeout: 60_000 }, () => {
    const loose = pool.map((p) => ({ ...p, source: p.id }));
    const has = (id: string, scale: Scale) => {
      const { unsure, wrong } = labelIssues(weekItems.find((i) => i.id === id)!);
      return unsure.includes(scale) || wrong.includes(scale);
    };
    const target = { risk_near_cutoff: "risk", meme_near_cutoff: "memeability", wording_unclear: "sensationalism" } as const;
    const picks = Array.from({ length: 200 }, (_, k) => pickForLabelling(loose, goldItems, 32, `s${k}`)).flat();
    for (const [reason, scale] of Object.entries(target)) {
      const mine = picks.filter((p) => p.reason === reason);
      const found = mine.filter((p) => has(p.id, scale)).length / mine.length;
      expect(found, reason).toBeGreaterThan((weekItems.filter((i) => has(i.id, scale)).length / weekItems.length) * 1.15);
    }
  });

  it("tells rater disagreement apart from a scorer mistake", () => {
    const l = { lean: "centre", memeability: 0, sensationalism: 0, risk: 0 } as const;
    const item = (title: string, a: object, b: object) => ({ id: "x", set: "check", kind: "x", title, a: { ...l, ...a }, b: { ...l, ...b } }) as CalibrationItem;
    expect(labelIssues(item("Council opens new library", {}, {}))).toEqual({ unsure: [], wrong: [] });
    expect(labelIssues(item("Council opens new library", {}, { risk: 1 })).unsure).toEqual(["risk"]);
    expect(labelIssues(item("Council opens new library", { risk: 2 }, { risk: 2 })).wrong).toEqual(["risk"]);
    expect(labelIssues(item("Council opens new library", { risk: 1 }, { risk: 1 })).wrong).toEqual([]);
  });

  it("returns what there is when the pool is small", () => {
    expect(pickForLabelling(pool.slice(0, 5).map((p) => ({ ...p, source: p.id })), goldItems, 20, "r1")).toHaveLength(5);
    expect(pickForLabelling([], [], 20, "r1")).toEqual([]);
  });
});
