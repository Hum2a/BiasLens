import { describe, expect, it } from "vitest";
import { startsAtEdge, swipeDirection } from "./swipe";

describe("card swipes (PRJ-6014)", () => {
  it("needs a long, mostly sideways movement", () => {
    expect(swipeDirection(90, 10)).toBe("right");
    expect(swipeDirection(-90, 10)).toBe("left");
    expect(swipeDirection(60, 0)).toBeNull();
    expect(swipeDirection(90, 60)).toBeNull();
    expect(swipeDirection(0, 300)).toBeNull();
  });

  it("leaves the phone's own edge swipes alone", () => {
    expect([5, 180, 350].map((x) => startsAtEdge(x, 360))).toEqual([true, false, true]);
  });
});
