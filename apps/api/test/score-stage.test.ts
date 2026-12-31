import { describe, expect, it } from "vitest";
import { SANDBOX_NOW_ISO } from "../src/sandbox";
import { SOURCE_REGISTRY_SEED, RUBRIC_VERSION } from "@biaslens/shared";
import { RESCORES_PER_UPDATE, rankClusters, runPipeline, scoreStory, textScores } from "@biaslens/core";

const now = new Date(SANDBOX_NOW_ISO);
const { publishers, feeds } = SOURCE_REGISTRY_SEED;
const at = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
const item = (title: string, n: number, feed = feeds[0]) => ({ item: { title, url: `https://example.com/${n}`, excerpt: "A short note.", publishedAt: at(3) } as any, feed });
const down = () => { throw new Error("scorer down"); };
const rank = (r: ReturnType<typeof runPipeline>) => rankClusters({ clusters: r.clusters, storiesById: new Map(r.stories.map((s) => [s.id, s])), preset: "balanced", now }).items;

describe("scoring stage (PRJ-6080)", () => {
  it("shares one result between outlets running the same headline", () => {
    const a = scoreStory({ title: "Shocking badger crisis at the town hall", sourceId: "bbc-news", publishedAt: at(1) }, now);
    const b = scoreStory({ title: "Shocking badger crisis at the town hall", sourceId: "the-guardian", publishedAt: at(1) }, now);
    expect(b.risk.flags).toBe(a.risk.flags);
    expect(textScores("Shocking badger crisis at the town hall")).toBe(textScores("Shocking badger crisis at the town hall", null));
    // The outlet still counts towards its own lean estimate.
    expect(b.inputsHash).not.toBe(a.inputsHash);
    expect(a.bias.signals).not.toBe(b.bias.signals);
  });

  it("ranks stories when scoring fails, keeps their last scores and scores them again next time", () => {
    const first = runPipeline([item("Council approves tram line for city centre", 1)], { now, publishers, feeds });
    const old = first.stories[0];
    const outage = runPipeline([item("Council approves new tram line for city centre", 1), item("Marmalade festival halted by accordion shortage", 2)], { now, publishers, feeds, recent: first.stories, scorer: down });
    expect(outage.scoresStale).toBe(2);
    const [tram, festival] = outage.stories;
    expect(tram.scores).toEqual({ ...old.scores, stale: { reason: "scorer_failed", since: now.toISOString() } });
    // Never scored: ranked, but not as something safe to make a meme of.
    expect(festival.scores).toMatchObject({ memeability: { score: 0 }, risk: { flags: [{ type: "unscored" }] } });
    const ranked = rank(outage);
    expect(ranked).toHaveLength(2);
    expect(ranked.every((i) => i.staleScores?.reason === "scorer_failed" && /out of date/.test(i.explanation))).toBe(true);

    // The feeds no longer list them, and they are still put right.
    const healed = runPipeline([item("Snail race abandoned after photo finish", 3)], { now, publishers, feeds, recent: outage.stories });
    expect(healed.stories.map((s) => s.title).sort()).toEqual(["Council approves new tram line for city centre", "Marmalade festival halted by accordion shortage", "Snail race abandoned after photo finish"]);
    expect(healed.scoresStale).toBe(0);
    expect(rank(healed).some((i) => i.staleScores)).toBe(false);
    expect(healed.stories.find((s) => s.id === tram.id)?.clusterId).toBe(tram.clusterId);
  });

  it("scores a stored story again when the risk rules now see harm in it", () => {
    const first = runPipeline([item("Three children die in house fire", 1), item("Council approves new tram line for city centre", 2)], { now, publishers, feeds });
    const recent = first.stories.map((s) => ({ ...s, scores: { ...s.scores!, computedAt: "before", risk: { score: 0, confidence: 0.7, flags: [] } } }));
    const next = runPipeline([item("Snail race abandoned after photo finish", 3)], { now, publishers, feeds, recent }).stories;
    expect(next.find((s) => /children/.test(s.title))!.scores!.risk.score).toBeGreaterThanOrEqual(60);
    expect(next.find((s) => /tram/.test(s.title))?.scores?.computedAt ?? "before").toBe("before");
  });

  it("scores a story that has none before anything else waiting", () => {
    const many = Array.from({ length: RESCORES_PER_UPDATE + 6 }, (_, i) => item(`Report ${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${i} on topic number ${i * 7}`, i));
    const recent = runPipeline(many, { now, publishers, feeds }).stories.map((s) => ({ ...s, scores: { ...s.scores!, risk: { ...s.scores!.risk, score: 99 } } as typeof s.scores }));
    const last = recent[recent.length - 1];
    last.scores = undefined;
    const next = runPipeline([item("Snail race abandoned after photo finish", 9999)], { now, publishers, feeds, recent });
    expect(next.stories.find((s) => s.id === last.id)?.scores).toBeTruthy();
  });

  it("moves stories to a new rubric a few at a time, and flags the rest", () => {
    const many = Array.from({ length: RESCORES_PER_UPDATE + 5 }, (_, i) => item(`Report ${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${i} on topic number ${i * 7}`, i));
    const recent = runPipeline(many, { now, publishers, feeds }).stories.map((s) => ({ ...s, scores: { ...s.scores!, rubricVersion: "scores-v0" } }));
    const next = runPipeline(many, { now, publishers, feeds, recent });
    const left = next.stories.filter((s) => s.scores!.rubricVersion !== RUBRIC_VERSION);
    expect(next.stories).toHaveLength(recent.length);
    expect(left).toHaveLength(5);
    expect(rankClusters({ clusters: runPipeline(many.slice(0, 1), { now, publishers, feeds }).clusters, storiesById: new Map(recent.map((s) => [s.id, s])), preset: "balanced", now }).items[0].staleScores?.reason).toBe("older_rubric");
  });
});
