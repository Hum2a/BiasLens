import { describe, expect, it } from "vitest";
import { accuracyText, inboxKey, indexAfterRemoval } from "./review";

describe("review inbox keys (PRJ-6001)", () => {
  it("maps keys to moves and decisions, and leaves browser shortcuts alone", () => {
    expect(inboxKey({ key: "j" })).toEqual({ type: "move", by: 1 });
    expect(inboxKey({ key: "ArrowUp" })).toEqual({ type: "move", by: -1 });
    expect(inboxKey({ key: "A" })).toEqual({ type: "decide", decision: "approve" });
    expect(inboxKey({ key: "o" })).toEqual({ type: "decide", decision: "overturn" });
    expect(inboxKey({ key: "a", ctrlKey: true })).toBeNull();
    expect(inboxKey({ key: "c", metaKey: true })).toBeNull();
    expect(inboxKey({ key: "u" })).toEqual({ type: "undo" });
    expect(inboxKey({ key: "x" })).toBeNull();
  });

  it("keeps the place in the list as items leave", () => {
    expect(indexAfterRemoval(0, 20)).toBe(0);
    expect(indexAfterRemoval(19, 20)).toBe(18);
    expect(indexAfterRemoval(0, 1)).toBe(0);
  });

  it("does not claim accuracy before anything is reviewed", () => {
    const base = { scorer: "lean-scorer", kind: "lean" as const, decided: 0, approved: 0, corrected: 0, overturned: 0, accuracy: null, early: true, lastDecidedAt: null };
    expect(accuracyText(base)).toBe("No calls reviewed yet");
    expect(accuracyText({ ...base, decided: 4, approved: 3, accuracy: 0.75 })).toBe("75% left unchanged, from 4 reviewed (early figure)");
  });
});
