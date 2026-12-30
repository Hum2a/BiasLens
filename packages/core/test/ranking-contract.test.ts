import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RANK_FACTORS, RankRequestSchema, type PresetName, type Story, type StoryCluster } from "@biaslens/shared";
import { rankClusters, scoreStory } from "../src/index";

const NOW = new Date("2026-12-28T12:30:00Z");
const DOC = readFileSync(new URL("../../../docs/architecture/RANKING_CONTRACT.md", import.meta.url), "utf8");
const PRESETS_SHOWN: PresetName[] = ["balanced", "breaking", "meme-hunt"];

type Scores = NonNullable<StoryCluster["scores"]>;
function group(key: string, scores: Partial<Scores> | null): { cluster: StoryCluster; story: Story } {
  const id = key.toLowerCase().repeat(12);
  const title = `Council meeting ${key} held on Monday`;
  const at = "2026-12-28T11:00:00.000Z";
  const scored = scoreStory({ title, sourceId: "bbc-news", publishedAt: at, topics: ["politics"] }, NOW);
  for (const k of ["bias", "virality", "memeability", "freshness"] as const) scored[k].confidence = 0.5;
  const story = {
    id: `st_${id}`, sourceId: "bbc-news", feedId: "f", title, excerpt: null, url: `https://bbc.co.uk/${key}`, canonicalUrl: `https://bbc.co.uk/${key}`,
    publishedAt: at, fetchedAt: at, language: "en", topics: ["politics"], entities: [], clusterId: `cl_${id}`, lifecycle: "active", scores: scored,
  } as unknown as Story;
  const cluster = {
    id: `cl_${id}`, representativeHeadline: title, representativeArticleId: story.id, articleIds: [story.id], sourceIds: ["bbc-news"], firstSeenAt: at, lastSeenAt: at,
    topics: ["politics"], bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} }, lifecycle: "developing", confidence: 0.5, summary: "",
    ...(scores ? { scores } : {}),
  } as unknown as StoryCluster;
  return { cluster, story };
}
const rank = (groups: ReturnType<typeof group>[], preset: PresetName = "balanced", weights?: Record<string, number>) =>
  rankClusters({ clusters: groups.map((g) => g.cluster), storiesById: new Map(groups.map((g) => [g.story.id, g.story])), preset, weights, now: NOW });

const rows = [...DOC.matchAll(/^\| ([A-E]) \|(.+)\|\s*$/gm)].map((m) => {
  const [freshness, virality, memeability, risk, diversity, ...expected] = m[2].split("|").map((c) => c.trim());
  return { key: m[1], scores: { freshness: +freshness, virality: +virality, memeability: +memeability, risk: +risk, diversity: +diversity }, expected };
});
const letter = (clusterId: string) => clusterId.slice(3, 4).toUpperCase();

describe("ranking contract", () => {
  it.each(PRESETS_SHOWN)("gives the scores and order the document shows for %s", (preset) => {
    expect(rows).toHaveLength(5);
    const col = PRESETS_SHOWN.indexOf(preset);
    const r = rank(rows.map((x) => group(x.key, x.scores)), preset);
    const listed = rows.filter((x) => x.expected[col] !== "left out");
    expect(Object.fromEntries(r.items.map((i) => [letter(i.clusterId), i.composite]))).toEqual(Object.fromEntries(listed.map((x) => [x.key, Number(x.expected[col])])));
    const order = DOC.replace(/\r/g, "").match(new RegExp(`^- \`${preset}\`: (.+)$`, "m"))![1].split(", ");
    expect(r.items.map((i) => letter(i.clusterId))).toEqual(order);
    expect(r.excludedCount).toBe(1);
  });

  it("names the factors the document lists", () => {
    expect(DOC.match(/^Factors: (.+?)\./m)![1].match(/`(\w+)`/g)!.map((f) => f.slice(1, -1))).toEqual([...RANK_FACTORS]);
  });

  it("leaves out groups with a missing or impossible score, and counts them", () => {
    const good = { freshness: 50, virality: 50, memeability: 50, risk: 5, diversity: 0 };
    const { risk: _risk, ...noRisk } = good;
    const r = rank([group("a", good), group("b", null), group("c", { ...good, virality: 140 }), group("d", { ...good, memeability: Number.NaN }), group("e", noRisk)]);
    expect(r.items.map((i) => letter(i.clusterId))).toEqual(["A"]);
    expect(r.invalidCount).toBe(4);
  });

  it("keeps the key for the same input in any order, and changes it when the scores, weights or preset do", () => {
    const make = () => rows.map((x) => group(x.key, x.scores));
    const key = rank(make()).rankingKey;
    expect(rank(make().reverse()).rankingKey).toBe(key);
    const changed = make();
    changed[0].cluster.scores!.freshness = 10;
    expect(new Set([key, rank(changed).rankingKey, rank(make(), "breaking").rankingKey, rank(make(), "balanced", { virality: 1 }).rankingKey]).size).toBe(4);
  });

  it("refuses weights it does not know or that are out of range", () => {
    expect(RankRequestSchema.safeParse({ weights: { memeability: 0.5 } }).success).toBe(true);
    const typo = RankRequestSchema.safeParse({ weights: { memability: 0.5 } });
    expect(typo.success).toBe(false);
    expect(typo.error!.issues[0].path).toEqual(["weights", "memability"]);
    expect(RankRequestSchema.safeParse({ weights: { memeability: 1.5 } }).success).toBe(false);
  });
});
