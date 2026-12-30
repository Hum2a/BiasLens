import { describe, expect, it } from "vitest";
import seeds from "../../../data/outlet-bias-seeds.json";
import { OUTLET_BIAS_SEEDS, biasSeedFor } from "../src/seeds";

describe("outlet bias seeds kept from the old build (PRJ-6131)", () => {
  it("are unique, within the scale, and match their left/centre/right label", () => {
    expect(new Set(OUTLET_BIAS_SEEDS.map((o) => o.id)).size).toBe(OUTLET_BIAS_SEEDS.length);
    for (const o of OUTLET_BIAS_SEEDS) {
      expect(Math.abs(o.score), o.id).toBeLessThanOrEqual(100);
      expect(o.score === 0 ? "center" : o.score < 0 ? "left" : "right", o.id).toBe(o.seed);
    }
  });

  it("stay a low-confidence starting point, and unknown outlets get none", () => {
    expect(seeds.confidence).toBe(0.25);
    expect(biasSeedFor(OUTLET_BIAS_SEEDS[0].id)).toMatchObject({ score: OUTLET_BIAS_SEEDS[0].score, confidence: 0.25 });
    expect(biasSeedFor("not-an-outlet", "Not An Outlet")).toMatchObject({ score: 0, confidence: 0, source: "none" });
  });
});
