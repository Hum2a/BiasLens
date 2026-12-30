/** Swipe actions on story cards (PRJ-6014). Every swipe has a button that does the same thing. */
import { useEffect, useRef, type RefObject } from "react";

/** How far a finger must travel before letting go does something. */
export const SWIPE_PX = 80;
/** Phones use swipes from the screen edge to go back, so leave those alone. */
const EDGE_PX = 24;
const MAX_SHIFT_PX = 120;

/** Which way a finger has swiped, or null if it is too short or mostly up and down. */
export function swipeDirection(dx: number, dy: number): "right" | "left" | null {
  if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 2) return null;
  return dx > 0 ? "right" : "left";
}

export function startsAtEdge(x: number, width: number): boolean {
  return x < EDGE_PX || x > width - EDGE_PX;
}

export interface SwipeAction {
  label: string;
  run: () => void;
}

/** The card follows the finger and shows what letting go will do. Dragging back cancels. */
export function useSwipe(card: RefObject<HTMLElement | null>, right: SwipeAction | null, left: SwipeAction | null) {
  const actions = useRef({ right, left });
  actions.current = { right, left };
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    let start: { id: number; x: number; y: number } | null = null;
    const actionFor = (e: PointerEvent) => {
      const way = start && swipeDirection(e.clientX - start.x, e.clientY - start.y);
      return way ? actions.current[way] : null;
    };
    const reset = () => {
      start = null;
      el.style.translate = "";
      delete el.dataset.swipe;
    };
    const down = (e: PointerEvent) => {
      if (start) return reset(); // a second finger means zooming, not swiping
      if (e.pointerType !== "touch" || startsAtEdge(e.clientX, window.innerWidth) || (e.target as Element).closest("input, select, textarea")) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      el.style.translate = Math.abs(dx) > 10 ? `${Math.max(-MAX_SHIFT_PX, Math.min(MAX_SHIFT_PX, dx))}px` : "";
      const action = actionFor(e);
      if (action) el.dataset.swipe = action.label;
      else delete el.dataset.swipe;
    };
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const action = actionFor(e);
      reset();
      action?.run();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", reset);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", reset);
    };
  }, [card]);
}
