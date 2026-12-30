import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { evaluateFaithfulness, FAITHFULNESS_FLOOR, type FaithfulnessGold } from "../src";

it("stops nearly every misleading summary and few good ones (PRJ-5648)", () => {
  const gold = JSON.parse(readFileSync(new URL("../../../fixtures/evals/summary-faithfulness.json", import.meta.url), "utf8")) as FaithfulnessGold;
  const r = evaluateFaithfulness(gold.items);
  expect(r.wrong.filter((w) => !w.faithful)).toEqual([]);
  expect(r.badStopped).toBeGreaterThanOrEqual(FAITHFULNESS_FLOOR.badStopped);
  expect(r.goodStopped).toBeLessThanOrEqual(FAITHFULNESS_FLOOR.goodStopped);
});
