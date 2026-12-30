import { describe, expect, it } from "vitest";
import { settledPoint, storyAngles } from "../src/index";

const from = (titles: string[], bias: number[] = []) => titles.map((title, i) => ({ id: `s${i}`, sourceId: `o${i}`, title, bias: bias[i] ?? null }));

describe("how varied the coverage is (PRJ-6195)", () => {
  const wire = from(Array(6).fill("Storm closes three airports in northern Spain"));
  it("scores one repeated account low however many outlets carry it", () => {
    expect(storyAngles(wire, 1)).toMatchObject({ outlets: 6, separateOrigins: 1, level: "same_account", score: 0, different: [] });
    expect(storyAngles(from(["Airports shut as storm hits", "Thousands stranded by gales", "Rail lines flood in the north"]), 1).score).toBeLessThanOrEqual(25);
  });
  it("scores separate newsrooms with different emphasis high and says what each adds", () => {
    const a = storyAngles(from(["Minister defends hospital closure plan", "Hospital closure plan: minister speaks", "Nurses march over staffing at rural wards", "Patients face 90-mile trips after hospital closure"], [-30, 0, 5, 25]), 4);
    expect(a.level).toBe("varied");
    expect(a.different[0]).toMatchObject({ storyId: "s2" });
    expect(a.different[0]!.onlyHere).toContain("nurses");
  });
  it("counts one headline an outlet, and gives one outlet no score", () => {
    const same = from(["A quake hits Chile", "Rescue teams dig in Chile"]).map((s) => ({ ...s, sourceId: "o0" }));
    expect(storyAngles(same)).toMatchObject({ score: null, level: "one_outlet", outlets: 1 });
  });
  it("states settled points only where the headline is about them", () => {
    expect(settledPoint(["Climate change linked to extreme weather"])?.source).toBe("NASA");
    expect(settledPoint(["Minister repeats claim that vaccines cause autism"])?.url).toContain("who.int");
    for (const t of ["New vaccine rollout begins", "Political climate changes in Spain", "Tobacco firm shares rise", "HIV clinic opens", "The evolution of the iPhone", "Moon landing planned for 2028"]) expect(settledPoint([t]), t).toBeNull();
  });
});
