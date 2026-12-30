import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EFFECTS } from "./effects";
import { cardPositions, MOTIONS, playMoves } from "./motion";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
const token = (text: string, name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(text)?.[1];

/** Just enough of a list of cards: places before and after an update. */
function list(tops: Record<string, number>) {
  const cards = Object.entries(tops).map(([story, top]) => {
    const card = {
      dataset: { story } as Record<string, string>,
      style: { values: {} as Record<string, string>, setProperty(k: string, v: string) { this.values[k] = v; } },
      removeAttribute: () => { delete card.dataset.motion; },
      getBoundingClientRect: () => ({ top, bottom: top + 100, height: 100 }),
    };
    return card;
  });
  return { cards, el: { querySelectorAll: () => cards } as unknown as Element };
}

describe("motion (PRJ-6013)", () => {
  it("keeps every movement registered, at most 320 ms, and as documented", () => {
    const times: Record<string, string | undefined> = { insert: token(css, "motion-quick"), expand: token(css, "motion-quick"), reorder: token(css, "motion-move") };
    for (const m of MOTIONS) {
      expect(m.ms).toBeLessThanOrEqual(320);
      expect(times[m.id]).toBe(`${m.ms}ms`);
      expect(EFFECTS.find((e) => e.id === m.id)?.moves).toBe(true);
    }
  });

  it("moves with opacity and transform only, so nothing is pushed", () => {
    for (const m of MOTIONS) {
      const frames = new RegExp(`@keyframes ${m.id} \\{([\\s\\S]*?)\\n\\}`).exec(css)![1]!;
      expect([...frames.matchAll(/([a-z-]+):/g)].map((x) => x[1]).filter((p) => p !== "opacity" && p !== "transform")).toEqual([]);
    }
  });

  it("uses the playground's timing unchanged (PRJ-6009)", () => {
    const snapshot = readFileSync(new URL("../../../docs/design/playground/tokens.css", import.meta.url), "utf8");
    expect(token(css, "motion-quick")).toBe(token(snapshot, "motion-duration"));
    expect(token(css, "motion-ease")).toBe(token(snapshot, "motion-ease"));
  });

  it("slides cards seen before and after, fades in new ones, and leaves the rest still", () => {
    const before = cardPositions(list({ a: 0, b: 120, far: 5000, leaving: 240, same: 360 }).el);
    const { cards, el } = list({ b: 0, a: 120, fresh: 240, same: 360, far: 480, leaving: 4000 });
    playMoves(el, before, 800);
    expect(Object.fromEntries(cards.map((c) => [c.dataset.story, c.dataset.motion]))).toEqual({ b: "reorder", a: "reorder", fresh: "insert", same: undefined, far: undefined, leaving: undefined });
    expect(cards[0]!.style.values["--from-y"]).toBe("120px");
    playMoves(el, cardPositions(el), 800);
    expect(cards.every((c) => c.dataset.motion === undefined)).toBe(true);
    playMoves(null, new Map(), 800);
  });
});
