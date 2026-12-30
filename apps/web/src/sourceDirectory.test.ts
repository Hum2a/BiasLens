import { describe, expect, it } from "vitest";
import { filterOutlets, filtersHash, NO_FILTERS, placeOnMap, readFilters, type DirectoryOutlet } from "./sourceDirectory";

const outlet = (name: string, over: Partial<DirectoryOutlet> = {}): DirectoryOutlet => ({ id: name.toLowerCase(), name, active: true, lean: null, ownership: "Someone", ownershipType: "commercial", region: "GB", language: "en", verticals: ["politics"], ...over });
const all = [outlet("Beta", { region: "US" }), outlet("Alpha", { verticals: ["sport"] }), outlet("Gamma", { ownershipType: "public" }), outlet("Old", { active: false })];
const none = { followed: [], muted: [] };
const names = (f: Partial<typeof NO_FILTERS>, prefs: { followed: string[]; muted: string[] } = none) => filterOutlets(all, { ...NO_FILTERS, ...f }, prefs).map((o) => o.name);

describe("outlet directory (PRJ-5978)", () => {
  it("combines filters", () => {
    expect(names({})).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(names({ country: "GB" })).toEqual(["Alpha", "Gamma"]);
    expect(names({ country: "GB", topic: "politics" })).toEqual(["Gamma"]);
    expect(names({ country: "GB", topic: "politics", q: "beta" })).toEqual([]);
    expect(names({ show: "off" })).toEqual(["Old"]);
  });
  it("follows the same settings as the headlines", () => {
    expect(names({ show: "followed" }, { followed: ["Beta"], muted: ["Alpha"] })).toEqual(["Beta"]);
    expect(names({ show: "muted" }, { followed: ["Beta"], muted: ["Alpha"] })).toEqual(["Alpha"]);
  });
  it("keeps filters in the address", () => {
    const f = { ...NO_FILTERS, q: "a & b", country: "GB", show: "muted" as const };
    expect(readFilters(filtersHash(f))).toEqual(f);
    expect(filtersHash(NO_FILTERS)).toBe("#sources");
    expect(readFilters("#sources?show=nonsense")).toEqual(NO_FILTERS);
  });
  it("maps only outlets with an estimate, without overlap", () => {
    const placed = placeOnMap([outlet("A", { lean: -40 }), outlet("B", { lean: -38 }), outlet("C", { lean: 60 }), outlet("D")]);
    expect(placed.map((p) => [p.outlet.name, p.x, p.row])).toEqual([["A", 30, 0], ["B", 31, 1], ["C", 80, 0]]);
  });
});
