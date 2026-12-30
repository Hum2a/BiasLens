import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { angleGroups, computeValenceArousal, coverageAngle, detectIrony, withToneCheck } from "@biaslens/core";
import { createSandbox } from "../src/sandbox";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../../fixtures/evals/${name}.json`, import.meta.url), "utf8"));

describe("angles within a story (PRJ-5636)", () => {
  const items: { set: string; title: string; url: string; angle: string }[] = read("coverage-angle").items;

  it.each(["tuning", "check", "blind"])("gets at least 80%% right on the %s set", (set) => {
    const of = items.filter((i) => i.set === set);
    expect(of).toHaveLength(100);
    expect(of.filter((i) => coverageAngle({ title: i.title, canonicalUrl: i.url }).angle === i.angle).length).toBeGreaterThanOrEqual(set === "tuning" ? 92 : 88);
  });

  it("finds most of the pieces that are not plain news", () => {
    const of = items.filter((i) => i.set !== "tuning" && i.angle !== "news");
    const found = of.filter((i) => coverageAngle({ title: i.title, canonicalUrl: i.url }).angle === i.angle).length;
    expect(found / of.length).toBeGreaterThanOrEqual(0.7);
  });

  it("says what decided it, and nothing for plain news", () => {
    expect(coverageAngle({ title: "Why has the US struck Cuba and what do we know so far?" })).toMatchObject({ angle: "explainer", because: expect.any(String) });
    expect(coverageAngle({ title: "Man charged after fatal shooting", canonicalUrl: "not a url" })).toEqual({ angle: "news", because: null });
  });

  it("lists each angle with its count and the headline with the most meme potential", () => {
    const s = (id: string, title: string, meme?: number) => ({ id, title, sourceId: "x", fetchedAt: "2026-12-30T00:00:00Z", ...(meme === undefined ? {} : { scores: { memeability: { score: meme } } }) });
    const g = angleGroups([s("a", "World leaders condemn strikes", 10), s("b", "Tributes paid to pilot", 40), s("c", "Two arrested in Leeds"), s("d", "Crowds protest in London", 20)]);
    expect(g.map((x) => [x.angle, x.count, x.best.storyId, x.best.memeability])).toEqual([["reaction", 3, "b", 40], ["news", 1, "c", null]]);
  });
});

describe("headlines that do not mean what they say (PRJ-5684)", () => {
  const items: { title: string; ironic: boolean; noCue?: boolean }[] = read("irony").items;
  const likely = (title: string) => detectIrony({ title }).level === "likely";

  it("never flags a sincere headline, and finds sarcasm that has a telling phrase", () => {
    expect(items.filter((i) => !i.ironic && likely(i.title)).map((i) => i.title)).toEqual([]);
    expect(items.filter((i) => i.ironic && !i.noCue && !likely(i.title)).map((i) => i.title)).toEqual([]);
  });

  it("marks the tone unreliable and cuts its confidence, but never flips it", () => {
    const title = "Oh great, a brilliant win for the sewage companies";
    const tone = computeValenceArousal(title);
    const checked = withToneCheck(tone, detectIrony({ title }));
    expect(checked).toMatchObject({ reliable: false, confidence: 0.2, valence: tone.valence, label: tone.label });
    expect(withToneCheck(tone, detectIrony({ title: "Bridge reopens" }))).toEqual(tone);
  });

  it("only hints at irony when the evidence is weak, and always marks satire", () => {
    expect(detectIrony({ title: "A ‘genius’ plan for the high street" })).toMatchObject({ level: "possible", toneReliable: true });
    expect(detectIrony({ title: "Yet another storm heads for Scotland" }).level).toBe("none");
    expect(detectIrony({ title: "Man buys bread", satire: { isSatire: true } }).toneReliable).toBe(false);
  });
});

it("both reach the story bundle", async () => {
  const { store, req } = await createSandbox();
  const story = (await store.listStories({})).find((s) => s.clusterId)!;
  await store.upsertStoriesAndClusters([{ ...story, title: "Cat becomes mayor. What could possibly go wrong?" }], []);
  const b = (await req("GET", `/api/v1/clusters/${story.clusterId}/bundle`)).json;
  const total = b.coverageAngles.angles.reduce((n: number, a: { count: number }) => n + a.count, 0);
  expect(total).toBe(b.members.total);
  expect(b.members.items.every((m: { coverageAngle: string }) => m.coverageAngle)).toBe(true);
  const f = (await req("GET", `/api/v1/stories/${story.id}/intelligence-features`)).json;
  expect(f).toMatchObject({ irony: { level: "likely" }, valenceArousal: { reliable: false }, emotionRanking: { reliable: false } });
});
