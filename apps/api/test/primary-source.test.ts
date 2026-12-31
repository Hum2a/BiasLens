import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findPrimarySources, type OfficialItem } from "@biaslens/core";
import { createSandbox } from "../src/sandbox";

const gold = JSON.parse(readFileSync(new URL("../../../fixtures/evals/primary-source.json", import.meta.url), "utf8")) as { official: OfficialItem[]; items: { title: string; excerpt: string; publishedAt: string; expect: string | null }[] };

describe("the official publication behind a report (PRJ-5663)", () => {
  it("finds the source of every seeded claim, with few irrelevant ones", () => {
    const results = gold.items.map((i) => ({ i, found: findPrimarySources(i, gold.official).found.map((f) => f.storyId) }));
    expect(results.filter((r) => r.i.expect && !r.found.includes(r.i.expect)).map((r) => r.i.title)).toEqual([]);
    const all = results.flatMap((r) => r.found.map((f) => f === r.i.expect));
    expect(all.filter((right) => !right).length / all.length).toBeLessThanOrEqual(0.1);
  });

  const cuba = gold.official.find((o) => o.title.includes("von der Leyen on Cuba"))!;
  const at = cuba.publishedAt!;

  it("needs the report to name the body, not only share its subject", () => {
    expect(findPrimarySources({ title: "Havana quiet after US military strikes on Cuba", excerpt: "Calls for restraint grow", publishedAt: at }, [cuba]).found).toEqual([]);
    expect(findPrimarySources({ title: "EU urges restraint after US military strikes on Cuba", publishedAt: at }, [cuba]).found).toMatchObject([{ body: "European Commission", url: cuba.url, because: { names: true } }]);
  });

  it("links minutes to a report about them, and does not join two stories because both name the president", () => {
    const minutes = { id: "m", sourceId: "federal-reserve", title: "Minutes of the Federal Open Market Committee, December 8-9, 2026", excerpt: "", url: "https://www.federalreserve.gov/m", publishedAt: at };
    expect(findPrimarySources({ title: "Fed officials see further rate rises, minutes show", publishedAt: at }, [minutes]).found).toHaveLength(1);
    const farm = { id: "f", sourceId: "white-house", title: "What they are saying: President Trump signs historic farm bill into law", excerpt: "Farmers, sales and trade with China welcomed by the industry", url: "https://www.whitehouse.gov/f", publishedAt: at };
    expect(findPrimarySources({ title: "Trump signs bill banning Chinese car sales in US until at least 2042", excerpt: "The car industry says trade with China will suffer", publishedAt: at }, [farm]).found).toEqual([]);
  });

  it("ignores publications from the wrong time", () => {
    const report = (days: number) => ({ title: "EU urges restraint after US military strikes on Cuba", publishedAt: new Date(Date.parse(at) + days * 86_400_000).toISOString() });
    expect([-4, -2, 6, 8].map((d) => findPrimarySources(report(d), [cuba]).found.length)).toEqual([0, 1, 1, 0]);
  });

  it("says which named bodies had nothing, and how many items were compared", () => {
    expect(findPrimarySources({ title: "ONS says rents rose 5%", publishedAt: at }, [])).toMatchObject({ found: [], compared: 0, namedButNotFound: [{ body: "Office for National Statistics", site: "https://www.ons.gov.uk/" }] });
    expect(findPrimarySources({ title: "Who won the final? The WHO is not involved", publishedAt: at }, []).namedButNotFound).toHaveLength(1);
    expect(findPrimarySources({ title: "Rents rose", sourceId: "ons" }, [cuba])).toMatchObject({ isPrimary: true, found: [] });
  });

  it("is in the evidence pack and keeps within the size asked for", async () => {
    const { store, req } = await createSandbox();
    const base = (await store.listStories()).find((s) => s.clusterId)!;
    const story = { ...base, title: "NHS England opens specialist gambling clinics for women", excerpt: "Thousands with problem gambling will benefit" };
    const release = { ...base, id: "st_official1", sourceId: "nhs-england", title: "Thousands set to benefit from new NHS-funded specialist problem gambling support", excerpt: "Women are among those set to benefit", url: "https://www.england.nhs.uk/a", canonicalUrl: "https://www.england.nhs.uk/a", clusterId: null, duplicateOf: null };
    await store.upsertStoriesAndClusters([story, release], []);
    const pack = (await req("GET", `/api/v1/stories/${story.id}/evidence-pack?budgetTokens=1200`)).json;
    expect(pack.primarySources).toMatchObject({ compared: 1, found: [{ storyId: "st_official1", url: "https://www.england.nhs.uk/a" }] });
    expect(JSON.stringify({ ...pack, appliedOverrides: undefined }).length / 4).toBeLessThan(1230);
  });
});
