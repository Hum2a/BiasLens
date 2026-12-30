import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Story } from "@biaslens/shared";
import { computeBias, computeBiasDistribution, computeLeanAxes, detectSatire, scoreStory } from "../src/index";

const root = new URL("../../../", import.meta.url);
const items = JSON.parse(readFileSync(new URL("fixtures/evals/lean-calibration.json", root), "utf8")).items as { id: string; title: string; excerpt: string; framingTarget: number; trustTarget: number; satire?: boolean }[];

describe("quoted speech and satire in lean (PRJ-5741)", () => {
  it.each(items.filter((i) => /^(quote|satire)/.test(i.id)).map((i) => [i.id, i] as const))("%s: framing and trust are the outlet's own", (_id, i) => {
    const a = computeLeanAxes(i.title, i.excerpt, { satire: i.satire });
    expect(Math.sign(a.framingLean.score)).toBe(Math.sign(i.framingTarget));
    expect(Math.sign(a.institutionalTrust.score)).toBe(Math.sign(i.trustTarget));
  });

  it("still says what a quoted story is about", () => {
    expect(computeLeanAxes("Minister promises 'tax cuts' for all").topicLean.score).toBeGreaterThan(0);
  });

  it("gives satire no lean, whatever its words or outlet, and says why", () => {
    const input = { title: "Woke bureaucrats waste millions on nanny state", sourceId: "the-guardian" };
    expect(computeBias(input).score).not.toBe(0);
    const satire = scoreStory({ ...input, satire: true }).bias;
    expect(satire).toMatchObject({ score: 0, confidence: 0.15 });
    expect(satire.signals.map((s) => s.type)).toEqual(["satire_gate"]);
  });

  it("leaves satire out of a group's spread", () => {
    const m = (sourceId: string, score: number, isSatire = false) => ({ sourceId, scores: { bias: { score } }, satire: { isSatire } }) as unknown as Story;
    expect(computeBiasDistribution([m("a", 40), m("b", 40), m("onion", 0, true)])).toMatchObject({ median: 40, min: 40 });
    expect(computeBiasDistribution([m("onion", 0, true)]).median).toBe(0);
  });

  it("does not take news about satire, or common phrases, for satire", () => {
    for (const title of ["Man who stole bus jailed", "Best satire of the year", "Parody song tops chart", "Satire festival opens in Leeds"]) {
      const r = detectSatire({ title, sourceId: "bbc-news" });
      expect([title, r.isSatire, r.borderline]).toEqual([title, false, false]);
    }
    expect(detectSatire({ title: "Satire: buses to be replaced by horses", sourceId: "bbc-news" }).isSatire).toBe(true);
  });
});
