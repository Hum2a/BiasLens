import type { Story, StoryCluster } from "@biaslens/shared";

/**
 * Bump when a change here moves which stories match, or their order.
 * v2: matches whole words and the starts of words (v1 matched letters anywhere, so "rat" found "strategy").
 */
export const SEARCH_VERSION = "search-v2";

export type MatchField = "headline" | "summary" | "topic" | "source";

export interface MatchExplanation {
  terms: string[];
  fields: { field: MatchField; terms: string[] }[];
  score: number;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Lowercase words with accents and punctuation removed, so "Pokémon" and "pokemon" match. */
export function searchWords(text: string): string[] {
  return plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** The words of a search. Every one of them must match (PRJ-5986). */
export function queryTerms(q: string | undefined): string[] {
  return [...new Set(searchWords(q ?? "").filter((t) => t.length >= 2))].slice(0, 12);
}

const singular = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** 1 for the same word (or its plural), less for the start of a longer word, 0 for no match. */
function wordQuality(term: string, words: Set<string>): number {
  if (words.has(term)) return 1;
  const one = singular(term);
  if (words.has(one) || words.has(`${one}s`)) return 1;
  if (term.length < 3) return 0; // "uk" must not find "ukulele".
  for (const w of words) if (w.startsWith(term)) return 0.6;
  return 0;
}

const FIELDS: { field: MatchField; weight: number }[] = [
  { field: "headline", weight: 3 },
  { field: "summary", weight: 1.5 },
  { field: "topic", weight: 2 },
  { field: "source", weight: 1 },
];

/** The parts of a story group and its stories that a search reads. */
export type SearchGroup = Pick<StoryCluster, "id" | "representativeHeadline" | "summary" | "topics" | "sourceIds">;
export type SearchMember = Pick<Story, "title" | "excerpt">;

/** A group's text as plain letters, to keep between searches. Outlet names are left out, because they come from the registry. */
export const searchLetters = (cluster: SearchGroup, members: SearchMember[]) => plain(Object.values(fieldTexts(cluster, members)).join(" "));

/** False when a group cannot match, which is quick to tell. True only means it is worth a proper look. */
export function mayMatch(letters: string, cluster: SearchGroup, q: string, names?: Record<string, string>): boolean {
  let outlets: string | undefined;
  return queryTerms(q).every((t) => letters.includes(singular(t)) || (outlets ??= plain(cluster.sourceIds.map((id) => names?.[id] ?? "").join(" "))).includes(singular(t)));
}

function fieldTexts(cluster: SearchGroup, members: SearchMember[], names?: Record<string, string>): Record<MatchField, string> {
  return {
    headline: [cluster.representativeHeadline, ...members.map((m) => m.title)].join(" "),
    summary: [cluster.summary, ...members.map((m) => m.excerpt ?? "")].join(" "),
    topic: cluster.topics.join(" "),
    source: cluster.sourceIds.map((id) => `${id} ${names?.[id] ?? ""}`).join(" "),
  };
}

/** Why a story group matches a search: the words found, where, and a relevance score. Null when any word is missing. */
export function explainClusterMatch(cluster: SearchGroup, members: SearchMember[], q: string | undefined, sourceNameBySource?: Record<string, string>): MatchExplanation | null {
  const terms = queryTerms(q);
  if (terms.length === 0) return null;
  const texts = fieldTexts(cluster, members, sourceNameBySource);
  // Splitting text into words is the slow part, so groups that do not contain the letters of every term are skipped first.
  const letters = plain(Object.values(texts).join(" "));
  if (!terms.every((t) => letters.includes(singular(t)))) return null;
  const words = FIELDS.map((f) => ({ ...f, words: new Set(searchWords(texts[f.field])), found: [] as string[] }));
  const shown = new Set(searchWords(cluster.representativeHeadline));
  let score = 0;
  for (const term of terms) {
    let best = 0;
    for (const f of words) {
      const quality = wordQuality(term, f.words);
      if (!quality) continue;
      f.found.push(term);
      best = Math.max(best, f.weight * quality);
    }
    if (!best) return null;
    score += best + 0.5 * wordQuality(term, shown); // The headline people see counts a little more than the other outlets'.
  }
  if (terms.length > 1) {
    const phrase = ` ${searchWords(q ?? "").join(" ")} `;
    if ([texts.headline, texts.summary].some((t) => ` ${searchWords(t).join(" ")} `.includes(phrase))) score += 2;
  }
  return { terms, fields: words.filter((f) => f.found.length).map((f) => ({ field: f.field, terms: f.found })), score: Math.round(score * 100) / 100 };
}

/** True when one letter added, removed, changed or swapped with its neighbour turns `a` into `b`. */
export function oneTypoApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

/**
 * Fixes likely typing mistakes, for a search that found nothing. A word of 4 letters or more that is in no story
 * becomes the most common headline word one mistake away. Null when there is nothing to fix.
 */
export function correctQuery<C extends SearchGroup>(q: string, clusters: C[], members: (c: C) => SearchMember[], sourceNameBySource?: Record<string, string>): string | null {
  const headline = new Map<string, number>();
  const all = new Set<string>();
  for (const c of clusters) {
    const texts = fieldTexts(c, members(c), sourceNameBySource);
    for (const w of new Set(searchWords(texts.headline))) headline.set(w, (headline.get(w) ?? 0) + 1);
    for (const t of Object.values(texts)) for (const w of searchWords(t)) all.add(w);
  }
  let changed = false;
  const fixed = queryTerms(q).map((term) => {
    if (term.length < 4 || wordQuality(term, all)) return term;
    let best: string | null = null;
    for (const [w, n] of headline) {
      if (w.length < 4 || !oneTypoApart(term, w)) continue;
      const lead = best === null ? 1 : n - headline.get(best)!;
      if (lead > 0 || (lead === 0 && w < best!)) best = w;
    }
    if (!best) return term;
    changed = true;
    return best;
  });
  return changed ? fixed.join(" ") : null;
}
