import { describe, expect, it } from "vitest";
import type { Story } from "@biaslens/shared";
import { canonicalClaims } from "../src/index";

let n = 0;
const story = (sourceId: string, title: string, over: Partial<Story> = {}) =>
  ({ id: `st_${String(++n).padStart(3, "0")}`, sourceId, title, excerpt: null, author: null, publishedAt: `2026-12-28T10:${String(n % 60).padStart(2, "0")}:00Z`, fetchedAt: "2026-12-28T12:00:00Z", ...over }) as unknown as Story;
const claimsOf = (...titles: string[]) => canonicalClaims({ stories: titles.map((t, i) => story(["bbc-news", "sky-news", "npr", "al-jazeera-english"][i]!, t)) }).claims;

const SAME = [
  ["Minister resigns over tunnel contract", "Transport minister quits over tunnel contract"],
  ["Storm kills three people in Cornwall", "At least three killed in Cornwall storm"],
  ["Bank of England raises interest rates to 4%", "The Bank of England has raised interest rates to 4 per cent"],
  ["Water firm bosses get £5m payout after leak", "Water firm bosses got £5 million payout after leak"],
  ["US launches air strikes on Port Aldan", "The United States has launched air strikes on Port Aldan"],
];
const DISTINCT = [
  ["Bank of England raises interest rates to 4%", "Bank of England has cut interest rates to 4%"],
  ["Storm kills three people in Cornwall", "Storm kills nine people in Cornwall"],
  ["Storm kills three people in Cornwall", "Storm has injured three people in Cornwall"],
  ["Minister resigns over tunnel contract", "Minister will resign over tunnel contract"],
  ["Council approved the harbour tunnel plan", "Council has not approved the harbour tunnel plan"],
  ["Arden Council sues Welby Council over harbour tunnel", "Welby Council sues Arden Council over harbour tunnel"],
  ["Police arrested a man in Leeds over the fire", "Police arrested a man in Hull over the fire"],
];

describe("one claim, many outlets (PRJ-5654)", () => {
  it.each(SAME)("joins: %s / %s", (a, b) => {
    const claims = claimsOf(a!, b!);
    expect(claims.map((c) => c.text)).toHaveLength(1);
    expect(claims[0]).toMatchObject({ mentionCount: 2, outletCount: 2, independentMentions: 2, firstSource: { sourceId: "bbc-news" } });
  });

  it("reads one claim from every headline used below", () => {
    for (const t of [...SAME, ...DISTINCT].flat()) expect(claimsOf(t!), t).toHaveLength(1);
  });

  it.each(DISTINCT)("keeps apart: %s / %s", (a, b) => {
    expect(claimsOf(a!, b!)).toHaveLength(2);
  });

  it("counts a wire story carried by many outlets once", () => {
    const outlets = ["bbc-news", "sky-news", "npr", "al-jazeera-english", "the-guardian", "the-hindu"];
    const copy = canonicalClaims({ stories: outlets.map((o) => story(o, "The index closed up seven points for a third successive gain")) }).claims;
    expect(copy).toHaveLength(1);
    expect(copy[0]).toMatchObject({ outletCount: 6, independentMentions: 1 });
    // Reworded, but crediting the same agency.
    const credited = canonicalClaims({ stories: [story("bbc-news", "Minister resigns over tunnel contract", { author: "Reuters" }), story("sky-news", "Transport minister quits over tunnel contract", { author: "Reuters" })] }).claims;
    expect(credited[0]).toMatchObject({ outletCount: 2, independentMentions: 1 });
  });

  it("does not count one outlet twice, or satire at all", () => {
    const [own] = canonicalClaims({ stories: [story("bbc-news", "Minister resigns over tunnel contract"), story("bbc-news", "Transport minister quits over tunnel contract")] }).claims;
    expect(own).toMatchObject({ mentionCount: 2, outletCount: 1, independentMentions: 1 });
    const [joke] = canonicalClaims({ stories: [story("bbc-news", "Minister resigns over tunnel contract"), story("the-onion", "Minister resigns over tunnel contract", { satire: { isSatire: true } } as never)] }).claims;
    expect(joke!.independentMentions).toBe(1);
  });

  it("says when everyone is quoting one person", () => {
    expect(claimsOf("Tunnel is safe for cars, says Burnham", "Tunnel is safe for cars, says Andy Burnham")[0]).toMatchObject({ outletCount: 2, soleSpeaker: "Andy Burnham" });
    expect(claimsOf("Tunnel is safe for cars, says Burnham", "Tunnel is safe for cars, says Miliband")[0]!.soleSpeaker).toBeNull();
  });

  it("gives the same answer in any order, and nothing for no stories", () => {
    const list = SAME.flat().map((t, i) => story(["bbc-news", "sky-news", "npr"][i % 3]!, t!));
    expect(canonicalClaims({ stories: [...list].reverse() })).toEqual(canonicalClaims({ stories: list }));
    expect(canonicalClaims({ stories: [] }).claims).toEqual([]);
  });
});
