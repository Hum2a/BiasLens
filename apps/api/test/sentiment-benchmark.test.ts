import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateTone, scoreSentiment, TONE_MARGIN_OVER_VADER, type Tone, type ToneCase } from "@biaslens/core";

const { SentimentIntensityAnalyzer: vader } = createRequire(import.meta.url)("vader-sentiment");
const gold = JSON.parse(readFileSync(path.resolve(__dirname, "../../../fixtures/evals/sentiment-headlines.json"), "utf8")) as { sets: { tuning: ToneCase[]; check: ToneCase[] } };

describe("Headline sentiment against VADER (PRJ-5679)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("beats VADER by the agreed margin on held-out headlines", () => {
    const { check } = gold.sets;
    const ours = evaluateTone(check, check.map((c) => scoreSentiment(c.title).label));
    const theirs = evaluateTone(check, check.map((c): Tone => {
      const s = vader.polarity_scores(c.title).compound;
      return s >= 0.05 ? "positive" : s <= -0.05 ? "negative" : "neutral";
    }));
    expect(ours.macroF1).toBeGreaterThanOrEqual(0.6);
    expect(ours.macroF1 - theirs.macroF1).toBeGreaterThanOrEqual(TONE_MARGIN_OVER_VADER);
  });

  it("scores the same with no model or network available", () => {
    const before = gold.sets.tuning.map((c) => scoreSentiment(c.title));
    const blocked = vi.fn(() => { throw new Error("offline"); });
    vi.stubGlobal("fetch", blocked);
    expect(gold.sets.tuning.map((c) => scoreSentiment(c.title))).toEqual(before);
    expect(blocked).not.toHaveBeenCalled();
  });

  it("does not treat guides, previews or negated words as news", () => {
    expect(scoreSentiment("The best Boxing Day deals still live").label).toBe("neutral");
    expect(scoreSentiment("Chelsea XI vs Fulham: predicted lineup, injury latest").label).toBe("neutral");
    expect(scoreSentiment("Three killed in motorway crash").label).toBe("negative");
    expect(scoreSentiment("Why were three people killed in a crash?").label).toBe("negative");
    expect(scoreSentiment("Rescued hikers celebrate").label).toBe("positive");
    expect(scoreSentiment("Minister says plan is not a success").label).not.toBe("positive");
    expect(scoreSentiment("").label).toBe("neutral");
    expect(scoreSentiment(null).score).toBe(0);
  });
});
