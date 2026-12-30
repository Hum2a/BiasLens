import { describe, expect, it } from "vitest";
import type { Story, StoryCluster } from "@biaslens/shared";
import { correctQuery, explainClusterMatch, oneTypoApart, queryTerms } from "../src/index";

const NAMES = { "bbc-news": "BBC News", "sky-news": "Sky News" };
/** Invented headlines: [id, headline, excerpt, topic, another outlet's headline]. */
const ROWS: [string, string, string, string, string?][] = [
  ["vote", "Trump signs tariff order on steel", "The order starts in March.", "politics", "New steel tariffs announced"],
  ["trumpet", "Trumpet player breaks busking record", "Crowds gathered in Leeds.", "culture"],
  ["cats", "Village elects cat as mayor", "The cat won by 40 votes.", "weird"],
  ["league", "Premier League fixtures moved for storm", "Three matches are off.", "sport"],
  ["storm", "Storm Elin closes bridges in Wales", "Winds reached 90mph.", "weather", "Premier warns of storm damage"],
  ["game", "Pokémon tournament sells out in minutes", "Fans queued overnight.", "gaming"],
  ["plan", "Council drops parking strategy", "Drivers had complained.", "local"],
  ["uke", "Ukulele orchestra tours schools", "Forty schools signed up.", "culture"],
  ["uk", "UK inflation falls to 2%", "The fall was larger than expected.", "business"],
  ["steel", "Prices rise again", "Steel makers blame the tariff order.", "business"],
];
const members = new Map(ROWS.map(([id, title, excerpt, , other]) => [id, [{ title, excerpt }, ...(other ? [{ title: other }] : [])] as Story[]]));
const clusters = ROWS.map(([id, title, excerpt, topic]) => ({ id, representativeHeadline: title, summary: excerpt, topics: [topic], sourceIds: [id === "uk" ? "bbc-news" : "sky-news"] }) as StoryCluster);
const membersOf = (c: StoryCluster) => members.get(c.id)!;
const search = (q: string) =>
  clusters
    .map((c) => ({ id: c.id, match: explainClusterMatch(c, membersOf(c), q, NAMES) }))
    .filter((x) => x.match)
    .sort((a, b) => b.match!.score - a.match!.score)
    .map((x) => x.id);

describe("search matching (PRJ-6092)", () => {
  it.each([
    ["trump", ["vote", "trumpet"]],
    ["cat", ["cats"]],
    ["cats", ["cats"]],
    ["rat", []],
    ["uk", ["uk"]],
    ["pokemon", ["game"]],
    ["premier league", ["league"]],
    ["storm wales", ["storm"]],
    ["steel tariffs", ["vote", "steel"]],
    ["weird", ["cats"]],
    ["bbc", ["uk"]],
    ["cat inflation", []],
  ])("%s finds %j, best first", (q, want) => expect(search(q)).toEqual(want));

  it("says which words were found where", () => {
    const c = clusters.find((x) => x.id === "steel")!;
    expect(explainClusterMatch(c, membersOf(c), "prices tariff")).toMatchObject({ terms: ["prices", "tariff"], fields: [{ field: "headline", terms: ["prices"] }, { field: "summary", terms: ["tariff"] }] });
  });

  it("fixes one typing mistake, and leaves real or unknown words alone", () => {
    const fix = (q: string) => correctQuery(q, clusters, membersOf, NAMES);
    expect(fix("trmp")).toBe("trump");
    expect(fix("premier leauge")).toBe("premier league");
    expect(fix("trump")).toBeNull();
    expect(fix("zzzqqqxy")).toBeNull();
    expect(fix("ukx")).toBeNull();
  });

  it("knows one typing mistake from two", () => {
    for (const [a, b] of [["storm", "strom"], ["storm", "stom"], ["storm", "stormy"], ["storm", "stork"]]) expect(oneTypoApart(a, b), `${a} ${b}`).toBe(true);
    for (const [a, b] of [["storm", "storm"], ["storm", "stomp"], ["storm", "st"], ["storm", "mrots"]]) expect(oneTypoApart(a, b), `${a} ${b}`).toBe(false);
  });

  it("reads searches in any script and keeps at most 12 words", () => {
    expect(queryTerms("Выборы в 東京, São-Paulo!")).toEqual(["выборы", "東京", "sao", "paulo"]);
    expect(queryTerms(Array.from({ length: 30 }, (_, i) => `w${i}`).join(" "))).toHaveLength(12);
  });
});
