import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateNameTone, nameTone, wholeHeadline, type NameToneItem } from "../src/index";

const { items } = JSON.parse(readFileSync(new URL("../../../fixtures/evals/name-tone.json", import.meta.url), "utf8")) as { items: NameToneItem[] };
const light = (t: string, n: string) => nameTone(t, n).light;

describe("the light a headline puts a name in (PRJ-5682)", () => {
  it.each(["tuning", "unseen"] as const)("is right when it says good or bad (%s set)", (set) => {
    const mine = items.filter((x) => x.set === set);
    const r = evaluateNameTone(mine);
    expect(r.precision).toBeGreaterThanOrEqual(0.9);
    expect(r.recall).toBeGreaterThanOrEqual(0.7);
    expect(r.accuracy).toBeGreaterThan(evaluateNameTone(mine, wholeHeadline).accuracy + 0.2);
  });

  it("tells the winner from the loser in one headline", () => {
    expect(nameTone("Leeds thrash Hull to move into top four", "Leeds")).toEqual({ light: "good", because: "thrash" });
    expect(nameTone("Leeds thrash Hull to move into top four", "Hull")).toEqual({ light: "bad", because: "thrash" });
  });

  it("does not count victims, denials, hopes or a namesake", () => {
    expect(light("4 from Odisha crushed under boulder", "Odisha")).toBe("neither");
    expect(light("UN condemns attack on Cuba", "Cuba")).toBe("neither");
    expect(light("Minister not accused of fraud, court told", "Minister")).toBe("neither");
    expect(light("If Rahul wins in 2029, we will celebrate", "Rahul")).toBe("neither");
    expect(light("Critics tell us they condemn the plan", "US")).toBe("neither");
    expect(light("A year of failures | Emma Wilkins", "Emma Wilkins")).toBe("neither");
    expect(light("Senator slams rivals", "")).toBe("neither");
  });
});
