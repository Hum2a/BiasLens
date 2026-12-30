/**
 * Every visual effect the site ships (PRJ-6008). `effects.test.ts` fails CI if the styles or code use one that is not
 * listed here, goes over its size budget, or has no way to be switched off.
 *
 * To switch one off on the live site: POST /api/v1/admin/kill {"disabledEffects":["shimmer"]}. See docs/ops/EFFECTS.md.
 */
export interface Effect {
  id: string;
  what: string;
  source: string;
  licence: string;
  /** npm package it needs, if any. */
  package: string | null;
  /** Most CSS it may add, in bytes before compression. */
  maxCssBytes: number;
  /** Moving effects must also stop for readers who ask for reduced motion. */
  moves: boolean;
  /** What readers see when it is off. */
  fallback: string;
  /** App views that may use it. */
  views: readonly string[] | "all";
}

export const EFFECTS: readonly Effect[] = [
  {
    id: "shimmer",
    what: "Moving sheen on loading placeholders",
    source: "Written for BiasLens",
    licence: "Same as this repository",
    package: null,
    maxCssBytes: 500,
    moves: true,
    fallback: "Still grey placeholder",
    views: "all",
  },
  {
    id: "header-blur",
    what: "Blur behind the sticky page header",
    source: "Written for BiasLens",
    licence: "Same as this repository",
    package: null,
    maxCssBytes: 200,
    moves: false,
    fallback: "Nearly solid header background",
    views: "all",
  },
  {
    id: "insert",
    what: "A story fading in when it joins the feed",
    source: "Written for BiasLens, after live-blog-entry-insert in Hum2a/playground",
    licence: "MIT licence",
    package: null,
    maxCssBytes: 250,
    moves: true,
    fallback: "The card appears at once with a New label",
    views: "all",
  },
  {
    id: "reorder",
    what: "Cards sliding to their new places after an update",
    source: "Written for BiasLens, after lead-story-promotion in Hum2a/playground",
    licence: "MIT licence",
    package: null,
    maxCssBytes: 250,
    moves: true,
    fallback: "Cards appear in their new places at once",
    views: "all",
  },
  {
    id: "expand",
    what: "A comparison fading in when it opens",
    source: "Written for BiasLens, after article-open-from-teaser in Hum2a/playground",
    licence: "MIT licence",
    package: null,
    maxCssBytes: 250,
    moves: true,
    fallback: "The comparison appears at once",
    views: "all",
  },
];

/** Value for `data-effects-off` on the page root: effects switched off by an operator or not allowed on this view. */
export function effectsOff(view: string, disabled: readonly string[] = [], effects: readonly Effect[] = EFFECTS): string {
  return effects.filter((e) => disabled.includes(e.id) || disabled.includes("all") || (e.views !== "all" && !e.views.includes(view))).map((e) => e.id).join(" ");
}
