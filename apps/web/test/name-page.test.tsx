import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NameBody, nameFromHash, namesFollowed, readFollowedNames, toggleName, type NameCoverage } from "../src/namePage";
import { groupHits } from "../src/search";

const lean = { median: -12, spread: 20, basis: "outlet" as const };
const found: NameCoverage = {
  status: "found", slug: "ruth-jones", name: "Ruth Jones", alsoWritten: [], mixed: false, reports: 3, outlets: 2, lean,
  days: [{ day: "2026-12-29", reports: 3, outlets: 2 }], groupTotal: 1,
  groups: [{ clusterId: "c1", page: "/?cluster=c1", headline: "Ruth Jones wins", url: "https://example.com/a", sourceName: "Example", reports: 3, outlets: 2, newestAt: "2026-12-29T10:00:00.000Z", lean }],
  related: [], notThese: [{ slug: "david-jones", name: "David Jones", reports: 4 }], note: "Found by rule.",
};
const show = (data: NameCoverage, followed = false) => renderToStaticMarkup(<NameBody data={data} followed={followed} onFollow={() => {}} />);

describe("name page (PRJ-5987)", () => {
  it("shows who else it could be, the shared spectrum and a follow button", () => {
    const html = show(found);
    expect(html).toContain("Not to be confused with");
    expect(html).toContain('href="#name=david-jones"');
    expect(html).toContain('class="spectrum ');
    expect(html).toContain("not from these headlines");
    expect(html).toMatch(/aria-pressed="false"[^>]*>Follow Ruth Jones/);
    expect(html).not.toContain("may be about different ones");
    expect(show({ ...found, mixed: true })).toContain("may be about different ones");
    expect(show(found, true)).toMatch(/aria-pressed="true"[^>]*>Following Ruth Jones/);
  });

  it("says who a linked name is, and nothing for one we could not place", () => {
    const entity = { status: "linked" as const, description: "British politician", url: "https://www.wikidata.org/wiki/Q1" };
    expect(show({ ...found, entity })).toContain("British politician.");
    expect(show({ ...found, entity: { ...entity, status: "provisional", url: null } })).not.toContain("Wikidata");
  });

  it("asks which one is meant", () => {
    expect(show({ status: "choose", slug: "jones", choices: [{ slug: "ruth-jones", name: "Ruth Jones", reports: 3 }] })).toContain("Which one do you mean?");
  });

  it("follows and unfollows, survives broken storage and matches whole names only", () => {
    const ruth = { slug: "ruth-jones", name: "Ruth Jones", also: ["Jones"] };
    expect(toggleName(toggleName([], ruth), ruth)).toEqual([]);
    expect(readFollowedNames("{oops")).toEqual([]);
    expect(readFollowedNames('[{"slug":"a","name":"A"},{"x":1}]')).toEqual([{ slug: "a", name: "A", also: [] }]);
    expect(namesFollowed(["Jones’s win stuns rivals"], [ruth])).toBe(true);
    expect(namesFollowed(["Dow Joneses fall"], [ruth])).toBe(false);
  });

  it("reads the name from the address and lists names in search", () => {
    expect(nameFromHash("#name=ruth-jones")).toBe("ruth-jones");
    expect(nameFromHash("#name=<b>")).toBeNull();
    expect(nameFromHash("#sources")).toBeNull();
    expect(groupHits("ruth", [], [], [], [{ slug: "ruth-jones", name: "Ruth Jones", reports: 3 }])[0]).toMatchObject({ label: "People, places and organisations", hits: [{ kind: "name", id: "ruth-jones" }] });
  });
});
