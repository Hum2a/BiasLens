/**
 * Reasons two similar stories must be about different events (PRJ-5632). Two storms, trials or matches are often reported
 * in nearly the same words, so word overlap alone would join them. Checked only when a story would otherwise join a group.
 */
import { ordinaryWords } from "@biaslens/shared";
import { tokenize } from "./text";

export const EVENT_CONSTRAINTS_VERSION = "event-constraints-v1";

export type EventConstraint = "storm_name" | "age" | "date" | "name_swap";

export interface ConstraintFiring {
  rule: EventConstraint;
  /** What this story says, and what the other one says in its place. */
  ours: string[];
  theirs: string[];
}

export interface EventFacts {
  storms: Set<string>;
  /** "man 34": who is described, and their age. */
  ages: Set<string>;
  /** "3 january" */
  dates: Set<string>;
  /** Headline words that start with a capital: the form used for matching, and the word as written. */
  capitals: Map<string, string>;
  /** Every headline word, without numbers. */
  title: Set<string>;
  /** Every word of the headline and excerpt. */
  all: Set<string>;
}

const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december";
const WHO = "man|woman|boy|girl|teenager|driver|pedestrian|cyclist|motorcyclist|father|mother|pensioner";
/** Headlines in the same mould share at least this much of their wording once names are taken out... */
const SAME_MOULD = 0.8;
/** ...and at least this many words. */
const MIN_MOULD_WORDS = 3;

/** One country under several names. */
const SAME_PLACE: Record<string, string> = { britain: "uk", british: "uk", america: "us", american: "us", usa: "us" };

const all = (text: string, pattern: RegExp, read: (m: RegExpMatchArray) => string) => new Set([...text.matchAll(pattern)].map(read));

export function readEventFacts(title: string, excerpt: string, singular: (word: string) => string): EventFacts {
  const text = `${title}. ${excerpt}`;
  const lower = text.toLowerCase();
  const words = (s: string) => tokenize(s).map((w) => SAME_PLACE[w] ?? singular(w));
  const capitals = new Map((title.match(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}'’-]*/gu) ?? []).flatMap((written) => words(written).map((w) => [w, written] as const)));
  return {
    storms: all(text, /\b(?:Storm|Hurricane|Typhoon|Cyclone)\s+(\p{Lu}\p{Ll}+)/gu, (m) => m[1]!),
    ages: new Set([
      ...all(lower, new RegExp(`\\b(${WHO}),? (?:aged )?(\\d{1,3})\\b(?! (?:years?|months?|days?|hours?|minutes?|times)\\b)`, "g"), (m) => `${m[1]} ${m[2]}`),
      ...all(lower, new RegExp(`\\b(\\d{1,3})[- ]year[- ]old (${WHO})\\b`, "g"), (m) => `${m[2]} ${m[1]}`),
    ]),
    dates: new Set([
      ...all(lower, new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTHS})\\b`, "g"), (m) => `${Number(m[1])} ${m[2]}`),
      ...all(lower, new RegExp(`\\b(${MONTHS}) (\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)`, "g"), (m) => `${Number(m[2])} ${m[1]}`),
    ]),
    capitals,
    title: new Set(words(title).filter((w) => !/\d/.test(w))),
    all: new Set(words(text)),
  };
}

/** Words written without a capital somewhere in these stories. A capital on one of them says nothing about it being a name. */
export const everydayWords = (stories: { title: string; excerpt?: string | null }[], singular: (word: string) => string): Set<string> =>
  new Set(tokenize([...ordinaryWords(stories.map((s) => `${s.title} ${s.excerpt ?? ""}`))].join(" ")).map(singular));

const disjoint = (a: Set<string>, b: Set<string>) => a.size > 0 && b.size > 0 && ![...a].some((x) => b.has(x));
const overlap = (a: Set<string>, b: Set<string>) => {
  const both = [...a].filter((w) => b.has(w)).length;
  return { both, share: both / (a.size + b.size - both || 1) };
};

/** Why these two stories cannot be one event, or null if nothing rules it out. */
export function cannotLink(a: EventFacts, b: EventFacts, ordinary: ReadonlySet<string>): ConstraintFiring | null {
  const firing = (rule: EventConstraint, ours: Iterable<string>, theirs: Iterable<string>): ConstraintFiring => ({ rule, ours: [...ours].slice(0, 4), theirs: [...theirs].slice(0, 4) });
  if (disjoint(a.storms, b.storms)) return firing("storm_name", a.storms, b.storms);

  const isName = (w: string) => !ordinary.has(w) && !/^\d/.test(w);
  const ourNames = [...a.capitals.keys()].filter((w) => isName(w) && !b.all.has(w));
  const theirNames = [...b.capitals.keys()].filter((w) => isName(w) && !a.all.has(w));
  const mould = overlap(new Set([...a.title].filter((w) => !ourNames.includes(w))), new Set([...b.title].filter((w) => !theirNames.includes(w))));
  if (mould.both < MIN_MOULD_WORDS || mould.share < SAME_MOULD) return null;
  // A name swapped for a name. When one side names far more than the other, it is saying more about the same thing.
  if (ourNames.length && theirNames.length && Math.abs(ourNames.length - theirNames.length) <= 1) return firing("name_swap", ourNames.map((w) => a.capitals.get(w)!), theirNames.map((w) => b.capitals.get(w)!));
  // One story can give the ages of a victim and a suspect, so these count only in the same wording.
  if (disjoint(a.ages, b.ages)) return firing("age", a.ages, b.ages);
  if (disjoint(a.dates, b.dates)) return firing("date", a.dates, b.dates);
  return null;
}
