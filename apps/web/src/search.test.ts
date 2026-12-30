import { describe, expect, it } from "vitest";
import { groupHits, isSearchShortcut, moveActive, type StoryRow } from "./search";

const row = (id: string, outlets: number, median = 0): StoryRow => ({ story: { title: `Title ${id}`, sourceName: "BBC News" }, cluster: { id, sourceIds: Array.from({ length: outlets }, (_, i) => `s${i}`), bias: { median } } });
const outlets = [{ id: "the-guardian", name: "The Guardian" }, { id: "bbc-news", name: "BBC News" }];

describe("search window (PRJ-5983)", () => {
  it("groups results under labels, stories first, and leaves out empty groups", () => {
    const groups = groupHits("bus", [row("one", 1, 12), row("many", 3, -30)], outlets, ["business", "sport"]);
    expect(groups.map((g) => [g.label, g.hits.map((h) => h.id)])).toEqual([
      ["Stories covered by several outlets", ["many"]],
      ["Headlines from one outlet", ["one"]],
      ["Topics", ["business"]],
    ]);
    expect(groups[0].hits[0]).toMatchObject({ detail: "3 outlets", biasText: "-30 moderately left-leaning" });
    expect(groups[1].hits[0]).toMatchObject({ detail: "BBC News", biasText: "+12 slightly right-leaning" });
  });

  it("matches outlets and topics from the start of a word", () => {
    const ids = (q: string) => groupHits(q, [], outlets, ["sport"]).flatMap((g) => g.hits.map((h) => h.id));
    expect(ids("guard")).toEqual(["the-guardian"]);
    expect(ids("  BBC ")).toEqual(["bbc-news"]);
    expect(ids("port")).toEqual([]);
    expect(ids("b")).toEqual([]);
    expect(ids("...")).toEqual([]);
  });

  it("wraps around when moving through results", () => {
    expect(moveActive(0, "ArrowUp", 3)).toBe(2);
    expect(moveActive(2, "ArrowDown", 3)).toBe(0);
    expect(moveActive(5, "ArrowDown", 0)).toBe(0);
  });

  it("opens on Ctrl+K or Command+K only", () => {
    const k = { key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(isSearchShortcut(k)).toBe(false);
    expect(isSearchShortcut({ ...k, ctrlKey: true })).toBe(true);
    expect(isSearchShortcut({ ...k, key: "K", metaKey: true })).toBe(true);
    expect(isSearchShortcut({ ...k, ctrlKey: true, shiftKey: true })).toBe(false);
  });
});
