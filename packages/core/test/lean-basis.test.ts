import { describe, expect, it } from "vitest";
import { computeBias, leanBasis, wordingScore } from "../src/index";

const story = (sourceId: string, title: string) => ({ scores: { bias: computeBias({ title, sourceId }) } }) as any;
const plainBbc = story("bbc-news", "Council approves new cycle lanes");
const plainGuardian = story("the-guardian", "Council approves new cycle lanes");
const worded = story("bbc-news", "Minister attacks woke policing");

describe("what a lean number rests on", () => {
  it("tells wording, the outlet and nothing apart", () => {
    expect(leanBasis([plainBbc])).toBe("none");
    expect(leanBasis([plainGuardian])).toBe("outlet");
    expect(leanBasis([worded])).toBe("words");
    expect(leanBasis([plainBbc, plainGuardian])).toBe("outlet");
    expect(leanBasis([plainGuardian, worded])).toBe("words");
    expect(leanBasis([{ scores: null } as any])).toBe("none");
  });
  it("gives no wording score unless words point somewhere", () => {
    expect(wordingScore(plainBbc)).toBeNull();
    expect(plainGuardian.scores.bias.score).toBeLessThan(0);
    expect(wordingScore(plainGuardian)).toBeNull();
    expect(wordingScore(worded)).toBe(worded.scores.bias.score);
  });
});
