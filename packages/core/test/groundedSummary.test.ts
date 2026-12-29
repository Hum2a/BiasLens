import { describe, expect, it } from "vitest";
import { composeClusterSummary, groundSummary } from "../src";

const story = (id: string, sourceId: string, title: string, excerpt: string | null = null) => ({ id, sourceId, title, excerpt });
const members = [
  story("st_a", "bbc", "Council approves £1.5m flood wall in Leeds", "The wall will be 3 metres high. Residents had not been consulted, a campaign group said."),
  story("st_b", "sky", "Mayor claims rival hid tax records"),
  story("st_c", "itv", "France beats Spain in final"),
];
const names = { bbc: "BBC News", sky: "Sky News", itv: "ITV and Friends" };
const ground = (text: string) => groundSummary(text, members, names);

describe("grounded summaries (PRJ-5646)", () => {
  it("cites the exact span for each sentence", () => {
    const g = ground("BBC News and Sky News report: Council approves £1.5m flood wall in Leeds. The wall will be 3 metres high.");
    expect(g).toMatchObject({ coverage: 1, withheld: [] });
    expect(g.sentences.map((s) => s.citation.field)).toEqual(["headline", "excerpt"]);
    for (const { citation: c } of g.sentences) {
      const m = members.find((x) => x.id === c.storyId)!;
      expect((c.field === "headline" ? m.title : m.excerpt!).slice(c.start, c.end)).toBe(c.quote);
    }
  });

  it("accepts light rewording", () => {
    expect(ground("The council approves a £1.5m flood wall in Leeds.").sentences[0].match).toBe("reworded");
  });

  it.each([
    ["invented number", "Council approves £9.5m flood wall in Leeds.", "number"],
    ["invented name", "Council approves £1.5m flood wall in Leeds, Boris Johnson.", "name"],
    ["invented detail", "Council approves £1.5m flood wall after fierce protests and arrests in Leeds.", "wording"],
    ["flipped negation", "Residents had been consulted, a campaign group said.", "negation"],
    ["one changed word", "Council approves £1.5m flood wall in Bradford", "wording"],
    ["reversed roles", "Spain beats France in final.", "order"],
    ["claim turned into fact", "Rival hid tax records.", "claimed"],
    ["detail joined from two stories", "Council approves flood wall and rival hid tax records.", ""],
    ["nothing to do with the story", "Aliens land in Paris.", ""],
  ])("withholds: %s", (_name, text, reason) => {
    const g = ground(text);
    expect(g.text).toBeNull();
    expect(g.withheld[0].reasons.join(" ")).toContain(reason);
  });

  it("keeps grounded sentences and drops the rest", () => {
    const g = ground("BBC News report: Council approves £1.5m flood wall in Leeds. The mayor resigned in tears.");
    expect(g.text).toBe("BBC News report: Council approves £1.5m flood wall in Leeds.");
    expect(g.coverage).toBe(0.5);
  });

  it("drops credit to an outlet that has no story here", () => {
    const g = ground("Reuters and BBC News report: France beats Spain in final");
    expect(g.text).toBe("France beats Spain in final");
    expect(g.withheld[0].reasons[0]).toContain("Reuters");
    expect(ground("BBC News and others report: France beats Spain in final").text).toContain("BBC News and others report:");
  });

  it("always grounds the summaries we write ourselves", () => {
    for (const title of ["U.S. army deploys. What next?", "‘No way’: fans react", "Report: Labour report: chaos", "Why Dr. Who left"]) {
      const own = [story("st_x", "itv", title), story("st_y", "bbc", "Other headline")];
      expect(groundSummary(composeClusterSummary(["ITV and Friends", "BBC News"], title), own, names)).toMatchObject({ coverage: 1, withheld: [] });
    }
  });

  it("handles empty input", () => {
    expect(groundSummary(null, members).text).toBeNull();
    expect(groundSummary("Something", []).text).toBeNull();
  });
});
