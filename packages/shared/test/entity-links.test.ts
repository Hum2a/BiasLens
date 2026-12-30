import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildNameIndex, currentHolders, ENTITY_TABLE, findNames, linkEntity, linkJobTitles, ordinaryWords } from "../src/index";

const gold = JSON.parse(readFileSync(new URL("../../../fixtures/evals/entity-links.json", import.meta.url), "utf8")) as { items: { title: string; country: string; names: Record<string, string | null> }[] };

/** The agreed bar: a wrong link is worse than none. */
export const BAR = { precision: 0.95, recall: 0.9 };

describe("linking names to records (PRJ-5689)", () => {
  it("meets the bar on labelled headlines with same-name traps", () => {
    let right = 0, wrong = 0, due = 0;
    const misses: string[] = [];
    for (const { title, names } of gold.items) {
      const all = [...new Set([...Object.keys(names), ...findNames(title, ordinaryWords([title])).map((n) => n.text)])];
      for (const [name, id] of Object.entries(names)) {
        const link = linkEntity(name, title, all);
        const got = link.status === "linked" ? link.id : null;
        if (id) due++;
        if (got && got === id) right++;
        else if (got) wrong++;
        if (got !== id) misses.push(`${name} in "${title}": ${got} instead of ${id}`);
      }
    }
    const precision = right / (right + wrong), recall = right / due;
    if (process.env.SHOW) console.log({ right, wrong, due, precision, recall }, misses);
    expect(precision, misses.join("\n")).toBeGreaterThanOrEqual(BAR.precision);
    expect(recall, misses.join("\n")).toBeGreaterThanOrEqual(BAR.recall);
  });

  it("has one ID per record and words to tell shared names apart", () => {
    expect(new Set(ENTITY_TABLE.map((r) => r[0])).size).toBe(ENTITY_TABLE.length);
    for (const [id, name, , , , shared, context] of ENTITY_TABLE) {
      expect(id, name).toMatch(/^Q\d+$/);
      if (shared.length) expect(context.length, name).toBeGreaterThan(0);
    }
  });

  it("counts other spellings as one name and keeps an unknown one under our own ID", () => {
    const { entries } = buildNameIndex(["Burnham visits UK port. Andy Burnham speaks", "Britain backs plan by Andy Burnham", "Crowds greet Ruth Quillfeather"].map((title, i) => ({ id: `s${i}`, title })));
    expect(entries.get("united-kingdom")).toMatchObject({ storyIds: ["s0", "s1"], entity: { id: "Q145" } });
    expect(entries.get("andy-burnham")!.entity).toMatchObject({ id: "Q269909", status: "linked", country: "GB" });
    expect(entries.get("ruth-quillfeather")!.entity).toMatchObject({ id: "bl:ruth-quillfeather", status: "provisional", confidence: 0 });
  });

  it("reads a job title from what reports say, by country, and not for a former holder", () => {
    const holders = currentHolders([
      { id: "a", text: "Prime Minister Andy Burnham opens rail line" }, { id: "b", text: "PM Andy Burnham meets nurses" },
      { id: "c", text: "Former prime minister Keir Starmer writes memoir" },
      { id: "d", text: "PM Narendra Modi in Goa" }, { id: "e", text: "Prime Minister Narendra Modi speaks" },
    ]);
    const who = (text: string, country: string) => linkJobTitles({ id: "x", text, country }, holders).map((l) => l.name);
    expect(who("PM faces questions over trains", "GB")).toEqual(["Andy Burnham"]);
    expect(who("PM launches scheme for farmers", "IN")).toEqual(["Narendra Modi"]);
    expect(who("PM of Israel under pressure", "GB")).toEqual([]);
    expect(who("Former prime minister dies aged 90", "GB")).toEqual([]);
    expect(who("PM launches scheme", "NZ")).toEqual([]);
  });
});
