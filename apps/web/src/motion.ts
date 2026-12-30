/**
 * How things move when the feed changes (PRJ-6013). The movement itself is CSS, listed in effects.ts, so reduced
 * motion and the operator switch stop it. This file only measures where cards were and marks the ones that moved.
 */
export const MOTIONS = [
  { id: "insert", ms: 180, when: "A story joins the feed", still: "A “New” label stays on the card until the next update" },
  { id: "reorder", ms: 280, when: "Stories change places in an update", still: "Cards appear in their new places at once" },
  { id: "expand", ms: 180, when: "A comparison opens", still: "The comparison appears at once" },
] as const;

const cards = (list: Element) => [...list.querySelectorAll<HTMLElement>("[data-story]")];

/** Where each card is now. Call just before the feed changes. */
export function cardPositions(list: Element | null): Map<string, number> {
  return new Map(list ? cards(list).map((c) => [c.dataset.story!, c.getBoundingClientRect().top]) : []);
}

/** Starts the movement from the old places. Cards off screen before or after do not slide, so nothing races past. */
export function playMoves(list: Element | null, before: Map<string, number>, viewport = window.innerHeight): void {
  if (!list) return;
  const all = cards(list);
  for (const c of all) c.removeAttribute("data-motion");
  // Measuring after clearing the marks also lets a second update restart the movement.
  const now = all.map((c) => c.getBoundingClientRect());
  all.forEach((card, i) => {
    const { top, bottom, height } = now[i]!;
    if (bottom < 0 || top > viewport) return;
    const old = before.get(card.dataset.story!);
    if (old === undefined) card.dataset.motion = "insert";
    else if (old !== top && old + height > 0 && old < viewport) {
      card.style.setProperty("--from-y", `${old - top}px`);
      card.dataset.motion = "reorder";
    }
  });
}
