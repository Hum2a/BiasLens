import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Story } from "@biaslens/shared";
import { canonicalClaims, denials } from "../src/index";

interface Case { claim: string; mention: string; stance: string; deniedBy?: string }
const evalSet = JSON.parse(readFileSync(new URL("../../../fixtures/evals/claim-stance.json", import.meta.url), "utf8")) as { cases: Case[]; unseen: Case[] };
const story = (id: string, sourceId: string, title: string, hour = 10) =>
  ({ id, sourceId, title, excerpt: null, author: null, publishedAt: `2026-12-28T${hour}:00:00Z`, fetchedAt: "2026-12-28T12:00:00Z" }) as unknown as Story;

function stanceOf(c: Case): string {
  const claim = canonicalClaims({ stories: [story("a", "bbc-news", c.claim), story("b", "npr", c.mention, 11)] }).claims.find((x) => x.mentions.some((m) => m.storyId === "a"));
  const denial = claim?.denials.find((d) => d.storyId === "b");
  const got = denial ? (denial.deniedBy ? "reports" : "refutes") : (claim?.mentions.find((m) => m.storyId === "b")?.stance ?? "none");
  return got === "reports" ? `reports${denial ? " denial" : ""}` : got;
}
const wanted = (c: Case) => (c.stance === "reports" ? `reports${c.deniedBy ? " denial" : ""}` : c.stance);

describe("who supports or denies a claim (PRJ-5656)", () => {
  it.each(["cases", "unseen"] as const)("is right on at least 85%% of labelled pairs, and never invents a denial: %s", (set) => {
    const list = evalSet[set];
    expect(list.filter((c) => stanceOf(c) === wanted(c)).length / list.length).toBeGreaterThanOrEqual(0.85);
    expect(list.filter((c) => stanceOf(c) === "refutes" && c.stance !== "refutes")).toEqual([]);
  });

  it("does not let a dispute look like agreement", () => {
    const { claims } = canonicalClaims({
      stories: [
        story("a", "bbc-news", "Council approved the harbour tunnel plan"),
        story("b", "npr", "Harbour tunnel plan approved by council in late vote", 11),
        story("c", "sky-news", "Council has not approved the harbour tunnel plan", 12),
        story("d", "al-jazeera-english", "Council denies approving the harbour tunnel plan", 13),
        story("e", "the-hindu", "Council approved the harbour tunnel plan, says opposition leader", 14),
      ],
    });
    const claim = claims.find((c) => c.mentions.some((m) => m.storyId === "a"))!;
    expect(claim).toMatchObject({ outletCount: 3, stances: { supports: 2, refutes: 1, reports: 2, unclear: 0 }, independentSupport: 2, disputed: true });
    expect(claim.denials.map((d) => [d.sourceId, d.deniedBy])).toEqual([["sky-news", null], ["al-jazeera-english", "Council"]]);
  });

  it("calls an outlet that says both unclear, and counts it once", () => {
    const { claims } = canonicalClaims({ stories: [story("a", "bbc-news", "Council approved the harbour tunnel plan"), story("b", "bbc-news", "Council has not approved the harbour tunnel plan", 11)] });
    expect(claims.find((c) => !c.negated)!.stances).toEqual({ supports: 0, refutes: 0, reports: 0, unclear: 1 });
  });

  it("does not read being refused something as a denial of a claim", () => {
    const { claims } = canonicalClaims({ stories: [story("a", "bbc-news", "Sheikh Hasina denied entry into Bangladesh"), story("b", "npr", "Lorry driver who murdered teenager denied parole", 11)] });
    expect(claims.filter((c) => c.disputed)).toEqual([]);
    expect(denials("Storm kills three people in Cornwall")).toEqual([]);
  });

  it("stays fast on long odd text", () => {
    const started = performance.now();
    denials(`${"claims that ".repeat(400)}deny`);
    denials("no evidence ".repeat(24));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
