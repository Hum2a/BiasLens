import { describe, expect, it } from "vitest";
import { findHeadlineContrast } from "../src/headlineContrast";

const s = (sourceId: string, title: string) => ({ sourceId, title });

describe("headline contrast (PRJ-5970)", () => {
  it("pairs two outlets that give one event a very different tone, warmer first", () => {
    const found = findHeadlineContrast([
      s("guardian", "Serbia’s student movement faces ideological reckoning after presidential election"),
      s("bbc", "Serbia's student-led movement declares victory in presidential election"),
    ]);
    expect(found?.warmer.story.sourceId).toBe("bbc");
    expect(found?.colder.story.sourceId).toBe("guardian");
    expect(found?.warmer.words).toContain("victory");
    expect(found?.contrast).toBeGreaterThanOrEqual(15);
  });

  it("does not pair one outlet with itself", () => {
    expect(findHeadlineContrast([s("bbc", "Serbia's student movement declares victory in presidential election"), s("bbc", "Serbia’s student movement faces crisis after presidential election")])).toBeNull();
  });

  it("does not pair headlines that share only a name or two", () => {
    expect(findHeadlineContrast([
      s("standard", "Arsenal: New footage reveals ‘foul on William Saliba’ before Crystal Palace goal"),
      s("metro", "Ian Wright slams three ‘not great’ Arsenal stars after Crystal Palace draw"),
    ])).toBeNull();
  });

  it("leaves out opinion pieces and headlines with the same tone", () => {
    expect(findHeadlineContrast([
      s("guardian", "Serbia’s student election victory is a disaster for the movement | A Writer"),
      s("bbc", "Serbia's student movement declares victory in election"),
    ])).toBeNull();
    expect(findHeadlineContrast([s("a", "Two F-16 fighter jets collide at airport in Arizona"), s("b", "Two F-16 fighter jets collide at US airport in Arizona")])).toBeNull();
  });
});
