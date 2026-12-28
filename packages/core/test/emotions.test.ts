import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { computeEmotions, EMOTIONS, EMOTION_UNCERTAINTY_CAP, scoreStory } from "../src/index";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const calibration = JSON.parse(readFileSync(path.join(root, "fixtures/evals/emotion-calibration.json"), "utf8"));

describe("dominant emotion classification (PRJ-5750)", () => {
  it("returns all six subscale scores and evidence on every headline", () => {
    const p = computeEmotions("Furious MPs slam minister in shameful scandal", "Backlash grows as calls for action intensify");
    expect(Object.keys(p.scores).sort()).toEqual([...EMOTIONS].sort());
    for (const e of EMOTIONS) expect(p.scores[e]).toBeGreaterThanOrEqual(0);
    expect(p.dominant).toBe("outrage");
    expect(p.confidence).toBeGreaterThan(0.5);
    expect(p.evidence.length).toBeGreaterThan(0);
    expect(p.evidence.some((e) => e.emotion === "outrage")).toBe(true);
    expect(p.rubricVersion).toBe("emotions-v1");
    const neutral = computeEmotions("Council publishes annual road maintenance budget", null);
    expect(neutral.dominant).toBeNull();
    expect(neutral.confidence).toBe(0);
    expect(Object.values(neutral.scores).every((v) => v === 0)).toBe(true);
  });

  it("meets precision/recall thresholds on the labelled calibration set", () => {
    const samples = calibration.samples as { id: string; label: string; title: string }[];
    const labels = [...EMOTIONS, "neutral"] as const;
    const tp: Record<string, number> = Object.fromEntries(labels.map((l) => [l, 0]));
    const fp: Record<string, number> = Object.fromEntries(labels.map((l) => [l, 0]));
    const fn: Record<string, number> = Object.fromEntries(labels.map((l) => [l, 0]));
    let correct = 0;
    for (const s of samples) {
      const pred = computeEmotions(s.title, null).dominant ?? "neutral";
      if (pred === s.label) correct++;
      for (const l of labels) {
        if (pred === l && s.label === l) tp[l]++;
        else if (pred === l && s.label !== l) fp[l]++;
        else if (pred !== l && s.label === l) fn[l]++;
      }
    }
    const accuracy = correct / samples.length;
    expect(accuracy).toBeGreaterThanOrEqual(0.9);
    for (const l of labels) {
      const precision = tp[l] + fp[l] > 0 ? tp[l] / (tp[l] + fp[l]) : 1;
      const recall = tp[l] + fn[l] > 0 ? tp[l] / (tp[l] + fn[l]) : 1;
      expect(precision, `${l} precision`).toBeGreaterThanOrEqual(0.75);
      expect(recall, `${l} recall`).toBeGreaterThanOrEqual(0.75);
    }
  });

  it("caps emotional intensity when factual uncertainty is high and wires emotion into scoring", () => {
    const strong = "Disgusting vile repulsive rotten filth: sickening grotesque nauseating scandal sparks outrage";
    const plain = computeEmotions(strong, null, { factualUncertaintyHigh: false });
    const capped = computeEmotions(strong, null, { factualUncertaintyHigh: true });
    expect(Math.max(...Object.values(plain.scores))).toBeGreaterThan(EMOTION_UNCERTAINTY_CAP);
    expect(Math.max(...Object.values(capped.scores))).toBe(EMOTION_UNCERTAINTY_CAP);
    expect(capped.cappedForUncertainty).toBe(true);
    expect(plain.cappedForUncertainty).toBe(false);
    // Scoring attaches the emotion profile; uncertainty flag (alleged) caps it there too (PRJ-5753 interaction)
    const scoredPlain = scoreStory({ title: strong, sourceId: "bbc-news", publishedAt: "2026-12-28T11:00:00Z", fetchedAt: "2026-12-28T12:00:00Z", topics: ["general"], language: "en" }, new Date("2026-12-28T12:30:00Z"));
    const scoredUncertain = scoreStory({ title: `Alleged ${strong}`, sourceId: "bbc-news", publishedAt: "2026-12-28T11:00:00Z", fetchedAt: "2026-12-28T12:00:00Z", topics: ["general"], language: "en" }, new Date("2026-12-28T12:30:00Z"));
    expect(scoredPlain.emotions).toBeTruthy();
    expect(scoredPlain.emotions!.dominant).toBe("disgust");
    expect(Object.keys(scoredPlain.emotions!.scores).length).toBe(6);
    expect(scoredUncertain.emotions!.cappedForUncertainty).toBe(true);
    expect(Math.max(...Object.values(scoredUncertain.emotions!.scores))).toBeLessThanOrEqual(50);
    expect(scoredPlain.emotions!.cappedForUncertainty).toBe(false);
  });
});
