/**
 * Pages for people, places and organisations, found in headlines by rule and without AI (PRJ-5987).
 * A bare surname counts for a full name only when reports use the two together. Otherwise it stays its own entry.
 */
import { findNames, ordinaryWords } from "./names";

export const NAME_PAGES_VERSION = "name-pages-v1";

export interface NameStory {
  id: string;
  title: string;
  excerpt?: string | null;
}

export interface NameEntry {
  /** Goes in the page address: "donald-trump". */
  slug: string;
  name: string;
  storyIds: string[];
  /** Other ways the name was written in these stories. */
  alsoWritten: string[];
}

export interface NameIndex {
  entries: Map<string, NameEntry>;
  /** Last word of a name to every entry that ends in it. */
  byLastWord: Map<string, string[]>;
}

/** Share of the surname's explained uses that one full name needs before a bare surname counts for it. */
const CLEAR_SHARE = 0.8;
/** ...and the part of all its uses that must sit next to that full name. Keeps "London" apart from "UK London". */
const MIN_TOGETHER = 0.05;

/** "BBC Scotland" is not what "Scotland" stands for, nor is "South Africa" what "Africa" stands for. */
const NOT_AN_OWNER = /^(?:\p{Lu}{3,}|New|North|South|East|West|Northern) /u;

/** Whether a longer name can be what its last word alone stands for. */
export const ownsLastWord = (name: string) => name.includes(" ") && !NOT_AN_OWNER.test(name);

/** Describing words are not a subject of their own. */
const DESCRIBING = new Set(
  "british english scottish welsh irish american americans australian canadian indian indians french german italian spanish russian russians ukrainian chinese japanese korean israeli israelis palestinian palestinians iranian cuban cubans mexican brazilian european african asian african-american egyptian lebanese syrian iraqi afghan pakistani bangladeshi turkish dutch polish swiss swedish greek nigerian kenyan christian muslim jewish hindu catholic democrat democrats republican republicans tory tories".split(" "),
);

export const nameSlug = (name: string) => plain(name).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
/** Lower case without accents. Spaces stay, so "US-China" is one word and "Donald Trump" is two. */
const plain = (name: string) => name.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’']/g, "").replace(/\s+/g, " ").trim();

/** Every name in one text, in each form it is written. */
function mentions(text: string, ordinary: Set<string>): string[] {
  // findNames keeps one form for each last word, so each part is read by itself to catch the bare form too.
  const out = new Set<string>();
  for (const part of text.split(/(?<=[.!?:;,–—|])\s+/)) for (const n of findNames(part, ordinary)) out.add(n.text);
  return [...out].filter((n) => !DESCRIBING.has(plain(n)));
}

export function buildNameIndex(stories: readonly NameStory[]): NameIndex {
  const texts = stories.map((s) => `${s.title}. ${s.excerpt ?? ""}`);
  const ordinary = ordinaryWords(texts);
  const last = (key: string) => key.slice(key.lastIndexOf(" ") + 1);
  let found = texts.map((t) => mentions(t, ordinary));

  const tally = () => {
    const n = new Map<string, number>();
    for (const names of found) for (const key of new Set(names.map(plain))) n.set(key, (n.get(key) ?? 0) + 1);
    return n;
  };
  // "US-China" is two names when both sides are names of their own.
  const first = tally();
  found = found.map((names) => [...new Set(names.flatMap((n) => {
    const sides = n.includes(" ") ? [] : n.split(/[-–/]/).filter((x) => plain(x) !== "pro");
    return sides.length && sides.length < 3 && n.search(/[-–/]/) > 0 && sides.every((x) => (first.get(plain(x)) ?? 0) > first.get(plain(n))!) ? sides : [n];
  }))]);
  const count = tally();

  // "American Anil Menon" is "Anil Menon" when the shorter form is used at least as often.
  const shorter = (key: string): string => {
    const words = key.split(" ");
    for (let i = 1; i <= words.length - 2; i++) {
      const tail = words.slice(i).join(" ");
      if ((count.get(tail) ?? 0) >= count.get(key)!) return tail;
    }
    return key;
  };
  const keys = found.map((names) => [...new Set(names.map((n) => shorter(plain(n))))].filter(Boolean));

  // Which full name each bare last word stands for, judged by reports that use both.
  const together = new Map<string, Map<string, number>>();
  const outletOrPlace = new Set(found.flat().filter((n) => NOT_AN_OWNER.test(n)).map(plain));
  for (const own of keys) {
    for (const bare of own) {
      if (bare.includes(" ")) continue;
      const owners = own.filter((k) => k.includes(" ") && last(k) === bare && !outletOrPlace.has(k));
      if (owners.length !== 1) continue;
      const m = together.get(bare) ?? new Map<string, number>();
      m.set(owners[0]!, (m.get(owners[0]!) ?? 0) + 1);
      together.set(bare, m);
    }
  }
  const standsFor = (bare: string): string => {
    const m = together.get(bare);
    if (!m) return bare;
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const [top, n] = [...m].sort((a, b) => b[1] - a[1])[0]!;
    return n / total >= CLEAR_SHARE && n / count.get(bare)! >= MIN_TOGETHER ? top : bare;
  };

  const forms = new Map<string, Map<string, number>>();
  const entries = new Map<string, NameEntry>();
  stories.forEach((s, i) => {
    const seen = new Set<string>();
    for (const text of found[i]!) {
      const own = shorter(plain(text));
      const key = own.includes(" ") ? own : standsFor(own);
      const slug = nameSlug(key);
      if (slug.length < 2) continue;
      const f = forms.get(slug) ?? new Map<string, number>();
      f.set(text, (f.get(text) ?? 0) + 1);
      forms.set(slug, f);
      if (seen.has(slug)) continue;
      seen.add(slug);
      const e = entries.get(slug) ?? { slug, name: text, storyIds: [], alsoWritten: [] };
      e.storyIds.push(s.id);
      entries.set(slug, e);
    }
  });
  const byLastWord = new Map<string, string[]>();
  for (const e of entries.values()) {
    const written = [...forms.get(e.slug)!].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
    e.name = written.find((t) => nameSlug(t) === e.slug) ?? written[0]!;
    e.alsoWritten = written.filter((t) => t !== e.name).slice(0, 6);
    const word = e.slug.slice(e.slug.lastIndexOf("-") + 1);
    byLastWord.set(word, [...(byLastWord.get(word) ?? []), e.slug]);
  }
  return { entries, byLastWord };
}
