import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EvidenceBody, signalText, type Evidence } from "../src/evidence";
import { ContrastCard, type Contrast } from "../src/headlineContrasts";

const line = (id: string, sourceName: string) => ({ storyId: id, sourceName, headline: `Headline ${id}`, url: `https://example.com/${id}` });
const data: Evidence = {
  clusterId: "cl_1",
  headline: line("a", "BBC News"),
  grouping: { rule: "same-event-v2", confidence: 0.8, note: "Note.", items: [{ ...line("a", "BBC News"), match: 71, closest: line("b", "Metro"), sharedNames: ["Vatican"], sharedWords: ["puppy"] }, { ...line("b", "Metro"), match: 71, closest: line("a", "BBC News"), sharedNames: ["Vatican"], sharedWords: ["puppy"] }] },
  scores: { rule: "scores-v9", computedAt: "2026-12-30T06:00:00.000Z", items: [{ name: "Risk", score: 84, confidence: 0.7, signals: [{ type: "graphic_violence", term: "killed", value: 1, evidence: null }] }] },
  flags: [],
  history: [{ at: "2026-12-30T08:00:00.000Z", by: "person", what: "Changed the topics", reason: "Wrong topic", state: "revoked" }],
};

describe("evidence panel (PRJ-6003)", () => {
  it("says why a look-alike story was kept separate (PRJ-5632)", () => {
    const keptApart = [{ ...line("c", "Metro"), clusterId: "cl_2", rule: "storm_name" as const, ours: ["Bram"], theirs: ["Chandra"] }];
    expect(renderToStaticMarkup(<EvidenceBody data={{ ...data, grouping: { ...data.grouping, keptApart } }} />)).toContain("Worded alike, but about a different storm: Bram here, Chandra there.");
    expect(renderToStaticMarkup(<EvidenceBody data={data} />)).not.toContain("kept separate");
  });

  it("says how varied the coverage is and what the evidence shows (PRJ-6195)", () => {
    const variety = { score: 21, level: "same_account" as const, outlets: 6, separateOrigins: 1, parts: { wording: 0.2 }, different: [{ ...line("d", "Metro"), onlyHere: ["nurses", "march"] }], settled: { statement: "Vaccines do not cause autism.", source: "World Health Organization", url: "https://www.who.int/x" }, note: "Note." };
    const html = renderToStaticMarkup(<EvidenceBody data={{ ...data, variety }} />);
    for (const text of ["21 out of 100: mostly one account repeated", "6 outlets, all sharing one owner", "20% of the main words", "Only this headline mentions: nurses, march.", "Vaccines do not cause autism.", 'href="https://www.who.int/x"']) expect(html).toContain(text);
    expect(renderToStaticMarkup(<EvidenceBody data={{ ...data, variety: { ...variety, score: null, settled: null } }} />)).not.toContain("How varied");
  });

  it("links every headline and shows names, words, signals, rule versions and past changes", () => {
    const html = renderToStaticMarkup(<EvidenceBody data={data} />);
    for (const text of ["71% match with Metro", "Same names: Vatican", "Same words: puppy", "graphic violence: killed", "same-event-v2", "scores-v9", "Changed the topics", "revoked", "Wrong topic"]) expect(html).toContain(text);
    expect(html).toContain('href="https://example.com/b"');
  });

  it("says plainly when no person has checked a story", () => {
    expect(renderToStaticMarkup(<EvidenceBody data={{ ...data, history: [] }} />)).toContain("no person has checked it");
    expect(signalText({ type: "burst_velocity", term: null, value: 1.234 })).toBe("burst velocity 1.23");
  });
});

describe("contrast cards (PRJ-5970)", () => {
  const side = (id: string) => ({ ...line(id, "BBC News"), tone: 20, toneWords: id === "a" ? ["victory"] : [] });
  const card: Contrast = { clusterId: "cl_1", page: "/?cluster=cl_1", contrast: 30, sharedWords: [], warmer: side("a"), colder: side("b"), risk: { score: 0, serious: false, terms: [] }, format: { name: "Two panels", panels: [] } };
  it("links to the comparison and explains the gap", () => {
    const html = renderToStaticMarkup(<ContrastCard item={card} />);
    for (const text of ['href="/?cluster=cl_1"', "Tone words: victory", "No strong tone words", "30 of 100, clearly different", "Format idea"]) expect(html).toContain(text);
  });
  it("suggests no format for a serious subject", () => {
    const html = renderToStaticMarkup(<ContrastCard item={{ ...card, format: null, risk: { score: 80, serious: true, terms: ["died"] } }} />);
    expect(html).toContain("Serious subject");
    expect(html).not.toContain("Format idea");
  });
});
