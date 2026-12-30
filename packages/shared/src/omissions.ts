/** Names some outlets put in their headline or summary and others do not (PRJ-5949). */
import { findNames, ordinaryWords } from "./names";

export const OMISSIONS_VERSION = "omissions-v1";

export interface OmissionInput {
  storyId: string;
  sourceId: string;
  sourceName: string;
  title: string;
  excerpt: string | null;
  url: string;
}

export interface Omission {
  name: string;
  /** "clear" when several outlets use the name and the others gave enough text to judge. */
  confidence: "clear" | "less_certain";
  mentionedBy: { sourceId: string; sourceName: string; storyId: string; headline: string; url: string }[];
  notMentionedBy: { sourceId: string; sourceName: string; headline: string; url: string }[];
}

export function findOmissions(stories: OmissionInput[], limit = 12): Omission[] {
  const text = (s: OmissionInput) => `${s.title}. ${s.excerpt ?? ""}`;
  const ordinary = ordinaryWords(stories.map(text));
  const outlets = new Map<string, OmissionInput[]>();
  for (const s of stories) outlets.set(s.sourceId, [...(outlets.get(s.sourceId) ?? []), s]);
  if (outlets.size < 2) return [];
  const found = new Map<string, { spellings: Map<string, number>; by: Map<string, OmissionInput> }>();
  for (const s of stories) {
    for (const n of findNames(text(s), ordinary)) {
      const f = found.get(n.key) ?? { spellings: new Map(), by: new Map() };
      f.spellings.set(n.text, (f.spellings.get(n.text) ?? 0) + 1);
      if (!f.by.has(s.sourceId)) f.by.set(s.sourceId, s);
      found.set(n.key, f);
    }
  }
  // Check the plain text too, so "the Burnham plan" or a name inside a longer one still counts as a mention.
  const allText = new Map([...outlets].map(([id, list]) => [id, list.map(text).join(" ").toLowerCase()]));
  const view = (s: OmissionInput) => ({ sourceId: s.sourceId, sourceName: s.sourceName, headline: s.title, url: s.url });
  // "Cuban" says nothing that "Cuba" does not.
  const people = (key: string) => /(?:n|ish|ese|i)$/.test(key) && [...found.keys()].some((k) => k !== key && k.length >= 4 && k.length < key.length && key.startsWith(k.slice(0, Math.max(4, k.length - 1))));
  return [...found]
    .filter(([key]) => !people(key))
    .map(([key, f]) => {
      const missing = [...outlets].filter(([id]) => !f.by.has(id) && !allText.get(id)!.includes(key)).map(([, list]) => list);
      const enoughText = missing.length > 0 && missing.every((list) => list.length > 1 || (list[0].excerpt ?? "").length >= 60);
      const name = [...f.spellings].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0];
      return {
        name,
        confidence: f.by.size >= 3 && enoughText ? ("clear" as const) : ("less_certain" as const),
        mentionedBy: [...f.by.values()].map((s) => ({ ...view(s), storyId: s.storyId })),
        notMentionedBy: missing.map((list) => view(list[0])),
      };
    })
    .filter((o) => o.mentionedBy.length >= 2 && o.notMentionedBy.length > 0)
    .sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === "clear" ? -1 : 1) || b.mentionedBy.length - a.mentionedBy.length || a.name.localeCompare(b.name))
    .slice(0, limit);
}
