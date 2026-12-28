import { describe, expect, it } from "vitest";
import { ICON_GALLERY, ICON_PATHS } from "./icons";
import { ATTRIBUTION_BADGES, attributionMeta } from "./lib";

describe("icon and attribution systems (PRJ-6005, PRJ-6011)", () => {
  it("defines a consistent stroke-icon set with custom spectrum/cluster/memeability glyphs", () => {
    const names = Object.keys(ICON_PATHS);
    expect(names).toContain("spectrum");
    expect(names).toContain("cluster");
    expect(names).toContain("meme");
    for (const [name, paths] of Object.entries(ICON_PATHS)) {
      expect(paths.length, name).toBeGreaterThan(0);
      for (const d of paths) {
        expect(typeof d).toBe("string");
        expect(d.length, name).toBeGreaterThan(4);
        expect(/[a-zA-Z]/.test(d), name).toBe(true);
      }
    }
    // Gallery lists only defined icons, with text labels and no emoji glyphs.
    for (const item of ICON_GALLERY) {
      expect(ICON_PATHS[item.name], item.name).toBeTruthy();
      expect(item.label.length).toBeGreaterThan(2);
      expect(/[\u{1F300}-\u{1FAFF}]/u.test(item.label)).toBe(false);
    }
    expect(ICON_GALLERY.some((i) => i.group === "Custom BiasLens" && i.name === "spectrum")).toBe(true);
    expect(ICON_GALLERY.some((i) => i.name === "cluster")).toBe(true);
    expect(ICON_GALLERY.some((i) => i.name === "meme")).toBe(true);
    expect(new Set(ICON_GALLERY.map((i) => i.name)).size).toBe(ICON_GALLERY.length);
  });

  it("defines attribution badges with distinct shapes and text labels (not colour-only)", () => {
    expect(ATTRIBUTION_BADGES.map((b) => b.kind)).toEqual(["agent", "human", "human-verified", "imported"]);
    expect(new Set(ATTRIBUTION_BADGES.map((b) => b.shape)).size).toBe(4);
    expect(new Set(ATTRIBUTION_BADGES.map((b) => b.label)).size).toBe(4);
    for (const b of ATTRIBUTION_BADGES) {
      expect(b.label.length).toBeGreaterThan(2);
      expect(b.description.length).toBeGreaterThan(10);
      expect(attributionMeta(b.kind).shape).toBe(b.shape);
    }
    expect(attributionMeta("human-verified").label).toBe("Human-verified");
  });
});
