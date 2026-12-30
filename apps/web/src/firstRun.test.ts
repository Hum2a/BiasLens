import { matchesTopic } from "@biaslens/core";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETUP, readSetup } from "./firstRun";

const TOPICS = ["politics", "tech", "sport"];

describe("feed setup (PRJ-6032)", () => {
  it("reads back what was saved", () => {
    const saved = { topics: ["politics", "sport"], preset: "meme-hunt", memes: false, followedOnly: true };
    expect(readSetup(JSON.stringify(saved), TOPICS)).toEqual(saved);
  });
  it("falls back to the defaults on nothing, damage or choices that no longer exist", () => {
    for (const raw of [null, "", "{oops", "3", "[]"]) expect(readSetup(raw, TOPICS)).toEqual(DEFAULT_SETUP);
    expect(readSetup(JSON.stringify({ topics: ["gone", "tech"], preset: "gone" }), TOPICS)).toEqual({ ...DEFAULT_SETUP, topics: ["tech"] });
  });
  it("matches a story with any of the chosen topics", () => {
    expect(["tech", "Politics,TECH", " sport , tech ", ","].map((t) => matchesTopic(["tech"], t))).toEqual([true, true, true, true]);
    expect(matchesTopic(["tech"], "politics,sport")).toBe(false);
  });
});
