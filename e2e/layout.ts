import type { Page } from "@playwright/test";

/** Text or controls that stick out of the screen, unless they sit in a box that scrolls by itself. */
export const sticksOut = (page: Page) =>
  page.evaluate(() => {
    const wide = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > wide + 1) out.push(`page is ${document.documentElement.scrollWidth}px wide`);
    for (const el of document.querySelectorAll<HTMLElement>("a, button, input, select, textarea, summary, p, h1, h2, h3, h4, li, label")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || r.right <= wide + 1) continue;
      let box = el.parentElement;
      while (box && !/auto|scroll/.test(getComputedStyle(box).overflowX)) box = box.parentElement;
      if (!box || box === document.body || box === document.documentElement) out.push(`${el.tagName} "${(el.textContent ?? "").trim().slice(0, 40)}" ends at ${Math.round(r.right)}px`);
    }
    return out.slice(0, 8);
  });

/** Text cut off by a box of fixed size. */
export const cutOff = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("a, button, p, h1, h2, h3, h4, li, label, summary, span, strong, td, th, dd, dt")) {
      const s = getComputedStyle(el);
      if (!el.checkVisibility({ visibilityProperty: true }) || !(el.textContent ?? "").trim() || el.clientHeight < 2 || el.clientWidth < 2) continue;
      if (/hidden|clip/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 3) out.push(`${el.tagName}.${el.className} "${el.textContent!.trim().slice(0, 40)}" needs ${el.scrollHeight}px, has ${el.clientHeight}px`);
      else if (/hidden|clip/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 3) out.push(`${el.tagName}.${el.className} "${el.textContent!.trim().slice(0, 40)}" needs ${el.scrollWidth}px across, has ${el.clientWidth}px`);
    }
    return out.slice(0, 8);
  });
