import { describe, expect, it } from "vitest";
import type { Story } from "@biaslens/shared";
import { readFigures, storyConsensus } from "../src";

const story = (id: string, sourceId: string, title: string, hour = 10, excerpt: string | null = null) =>
  ({ id, sourceId, title, excerpt, author: null, publishedAt: `2026-12-28T${hour}:00:00Z`, fetchedAt: "2026-12-28T12:00:00Z" }) as unknown as Story;
const figures = (t: string) => readFigures(t).map((f) => [f.metric, f.value]);

describe("agreed and disputed points (PRJ-5645)", () => {
  it("reads counts of people and nothing else", () => {
    expect(figures("At least 41 killed in truck crash")).toEqual([["deaths", 41]]);
    expect(figures("Storm kills three, two others injured")).toEqual([["deaths", 3], ["injured", 2]]);
    expect(figures("Death toll rises to 1,204")).toEqual([["deaths", 1204]]);
    expect(figures("4 days after nine people killed")).toEqual([["deaths", 9]]);
    for (const t of ["Man, 79, dies", "Storm left two behind", "Disease kills 20% of fish", "Killed 3 years ago"]) expect(figures(t), t).toEqual([]);
  });

  it("shows both counts with who gave them, and keeps the point out of agreed", () => {
    const r = storyConsensus({
      stories: [
        story("a", "bbc-news", "One killed and five injured in temple shooting"),
        story("b", "al-jazeera-english", "One killed and six people injured in temple shooting", 11),
        story("c", "the-guardian", "One killed and others injured in temple shooting", 12),
        story("d", "npr", "Others injured in temple shooting", 12),
      ],
    });
    expect(r.disputed).toHaveLength(1);
    expect(r.disputed[0]).toMatchObject({ kind: "figure", about: "injured", latest: 6, values: [{ value: 5, outlets: [{ sourceId: "bbc-news" }] }, { value: 6, outlets: [{ sourceId: "al-jazeera-english" }] }] });
    expect(r.agreed.map((a) => a.statement)).toContain("1 person killed");
    expect(r.agreed.filter((a) => /injur|five|six|5|6/i.test(a.statement))).toEqual([]);
  });

  it("counts an outlet's newest figure only, and does not call one outlet's word agreement", () => {
    const r = storyConsensus({ stories: [story("a", "bbc-news", "Ferry sinks: 3 dead"), story("b", "bbc-news", "Ferry sinks: 7 dead", 12)] });
    expect(r).toMatchObject({ agreed: [], disputed: [] });
  });

  it("lists a denied claim with both sides", () => {
    const r = storyConsensus({
      stories: [story("a", "bbc-news", "Council approved the harbour tunnel plan"), story("b", "npr", "Harbour tunnel plan approved by council in late vote", 11), story("c", "sky-news", "Council has not approved the harbour tunnel plan", 12)],
    });
    const claim = r.disputed.find((d) => d.kind === "claim")!;
    expect(claim).toMatchObject({ saysSo: [{ sourceId: "bbc-news" }, { sourceId: "npr" }] });
    expect(claim.kind === "claim" && claim.saysNot.map((s) => s.sourceId)).toContain("sky-news");
    expect(r.agreed.map((a) => a.statement).join()).not.toMatch(/approved/);
  });
});
