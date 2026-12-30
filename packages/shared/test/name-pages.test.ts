import { describe, expect, it } from "vitest";
import { buildNameIndex, findNames, nameSlug, ordinaryWords } from "../src/index";

const index = (titles: string[]) => buildNameIndex(titles.map((title, i) => ({ id: `s${i}`, title })));

describe("names in headlines (PRJ-5987)", () => {
  it("gives a bare surname to a full name only when reports use the two together", () => {
    const { entries } = index(["Donald Trump arrives in Cuba. Trump speaks to crowds", "Donald Trump signs order. Trump leaves", "Markets fall after Trump speech"]);
    expect(entries.get("donald-trump")).toMatchObject({ name: "Donald Trump", storyIds: ["s0", "s1", "s2"], alsoWritten: ["Trump"] });
    expect(entries.has("trump")).toBe(false);
  });

  it("keeps two people with one surname apart and leaves the bare surname unclaimed", () => {
    const { entries, byLastWord } = index(["Ruth Jones wins seat. Jones thanks voters", "David Jones leaves club. Jones says goodbye", "Fans cheer Jones"]);
    expect(entries.get("ruth-jones")!.storyIds).toEqual(["s0"]);
    expect(entries.get("david-jones")!.storyIds).toEqual(["s1"]);
    expect(entries.get("jones")!.storyIds).toContain("s2");
    expect(byLastWord.get("jones")).toEqual(expect.arrayContaining(["ruth-jones", "david-jones"]));
  });

  it("keeps whole names with small words and fixed phrases, and skips contractions", () => {
    const names = (t: string) => findNames(t, ordinaryWords([t])).map((n) => n.text);
    expect(names("Pressure grows on Roberto De Zerbi in South Africa")).toEqual(expect.arrayContaining(["Roberto De Zerbi", "South Africa"]));
    expect(names("The mayor said I've had enough")).not.toContain("I've");
  });

  it("makes plain addresses", () => {
    expect(nameSlug("  Beyoncé O'Neil ")).toBe("beyonce-oneil");
  });
});
