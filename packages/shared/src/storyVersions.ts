/** What changed when an outlet rewrote a headline, and whether it matters (PRJ-5625). */
import { contentTokens } from "./headlineStyle";
import { findNames } from "./names";

export const STORY_VERSIONS_VERSION = "story-versions-v1";

/** Wording that was replaced, oldest first. */
export interface StoryVersion {
  storyId: string;
  title: string;
  excerpt: string | null;
  replacedAt: string;
}

export interface EditAssessment {
  kind: "minor" | "material";
  reasons: string[];
  removed: string[];
  added: string[];
}

const stem = (w: string) => w.replace(/(?:ies|ied)$/, "y").replace(/(?:ing|ed|es|s)$/, "").replace(/e$/, "");
const NUMBER_WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10" };
const NEGATIVE = /\b(?:against|not|no|never|without|nor|none)\b|n['’]t\b/i;
/** Words that say how sure the report is. */
const CERTAINTY = ["alleged", "allegedly", "suspected", "reportedly", "claims", "claimed", "accused", "unconfirmed", "rumoured", "feared", "may", "might", "could", "possible", "confirmed", "confirms"];
/** Words that say what happened. Swapping one for another changes the story. */
const OUTCOME = ["dead", "dies", "died", "death", "killed", "injured", "missing", "found", "arrested", "charged", "convicted", "guilty", "cleared", "acquitted", "jailed", "sentenced", "released", "freed", "resigns", "resigned", "quits", "sacked", "fired", "wins", "won", "loses", "lost", "beats", "defeated", "draws", "approved", "approves", "rejected", "rejects", "passed", "passes", "blocked", "cancelled", "postponed", "delayed", "denies", "denied", "admits", "apologises", "retracted", "withdrawn", "banned", "rises", "falls", "up", "down", "evacuated", "rescued", "escapes", "agrees", "agreed", "signed", "collapses", "collapsed", "suspended", "reinstated", "holds", "held", "cuts", "cut", "raises", "raised", "fall", "rise", "drops", "jumps", "soars", "opens", "closes", "reopens", "resume", "resumes", "collapse", "begins", "starts", "ends", "ended", "backs", "opposes", "supports", "accepts", "refuses", "leaves", "stays", "victim", "suspect", "witness", "beat", "increase", "increases", "decrease", "decreases", "erupts", "explodes", "crashes", "sinks", "sues", "sued"];

const MONTHS_AND_DAYS = ["january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
/** Words an editor swaps without changing the facts. */
const SAME_MEANING = [
  "find discover spot uncover", "expect forecast predict due", "fire blaze", "big huge large major massive giant", "row dispute clash argument spat", "say tell claim warn insist state add explain reveal", "plan proposal scheme bid move", "child kid youngster boy girl", "teen teenager", "man woman person", "police officer cop", "start begin launch", "end finish", "show reveal unveil display", "anger fury outrage backlash", "slam blast criticise condemn attack hit", "praise hail", "rush hunt flock race", "march protest demonstrate rally", "join attend", "home house property", "car vehicle", "firm company business", "boss chief head leader", "job role post", "fight battle tackle", "win land scoop secure", "amid after as following over during", "crew team", "brand call dub label describe", "world global", "pm prime minister", "us american", "uk british britain", "row debate", "buy purchase", "help aid assist", "get receive", "make create", "visit trip travel", "photo picture image", "video footage clip", "best top greatest", "bad worst terrible",
].map((g) => new Set(g.split(" ").map((w) => stem(w))));

/** The same thing said the other way round: "City beat United" and "United beat City". */
const VERSUS = /(\p{L}+) (?:beat|beats|defeat|defeats|sues|accuses|blames|overtakes|thrash|thrashes) (\p{L}+)/iu;

const words = (t: string) => t.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? [];
const numbers = (t: string) =>
  [...t.toLowerCase().replace(/(\d),(?=\d)/g, "$1").matchAll(/\d+(?:\.\d+)?|\b(?:one|two|three|four|five|six|seven|eight|nine|ten)\b/g)].map((m) => NUMBER_WORDS[m[0]] ?? m[0]).sort();
const differs = (a: string[], b: string[]) => a.join("|") !== b.join("|");
const pick = (t: string, list: string[]) => {
  const have = new Set(words(t));
  return list.filter((w) => have.has(w)).map(stem).sort();
};

export function assessEdit(before: string, after: string): EditAssessment {
  const a = new Map(contentTokens(before).map((w) => [stem(w), w]));
  const b = new Map(contentTokens(after).map((w) => [stem(w), w]));
  const removed = [...a].filter(([k]) => !b.has(k)).map(([, w]) => w);
  const added = [...b].filter(([k]) => !a.has(k)).map(([, w]) => w);
  const reasons: string[] = [];
  if (differs(numbers(before), numbers(after))) reasons.push("A number changed");
  if (NEGATIVE.test(before) !== NEGATIVE.test(after)) reasons.push("It now says the opposite, or no longer does");
  if (differs(pick(before, CERTAINTY), pick(after, CERTAINTY))) reasons.push("It sounds more or less certain");
  if (differs(pick(before, OUTCOME), pick(after, OUTCOME))) reasons.push("What happened changed");
  if (differs(pick(before, MONTHS_AND_DAYS), pick(after, MONTHS_AND_DAYS)) && pick(before, MONTHS_AND_DAYS).length && pick(after, MONTHS_AND_DAYS).length) reasons.push("The date changed");
  const [va, vb] = [VERSUS.exec(before), VERSUS.exec(after)];
  if (va && vb && va[1].toLowerCase() === vb[2].toLowerCase() && va[2].toLowerCase() === vb[1].toLowerCase()) reasons.push("Who did it to whom changed");
  const lower = new Set([...before.matchAll(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}\p{N}]*/gu), ...after.matchAll(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}\p{N}]*/gu)].map((m) => m[0]));
  // The first word has a capital whether or not it is a name, so it is left out.
  const names = (t: string) => new Set(findNames(t.replace(/^\P{L}*\p{Lu}\p{Ll}+/u, (w) => w.toLowerCase()), lower).map((n) => n.key));
  const [na, nb] = [names(before), names(after)];
  if ([...na].some((n) => !b.has(stem(n)) && !nb.has(n)) && [...nb].some((n) => !a.has(stem(n)) && !na.has(n))) reasons.push("A different person, place or organisation is named");
  const free = [...b.keys()].filter((k) => !a.has(k) && !/^\d/.test(k));
  const swapped = [...a.keys()].filter((k) => !b.has(k) && !free.some((f) => f.startsWith(k) || k.startsWith(f) || SAME_MEANING.some((g) => g.has(k) && g.has(f))));
  const gained = free.filter((f) => ![...a.keys()].some((k) => !b.has(k) && (f.startsWith(k) || k.startsWith(f) || SAME_MEANING.some((g) => g.has(k) && g.has(f)))));
  if (!reasons.length && swapped.length && gained.length) reasons.push("Words were swapped for others");
  const shared = [...a.keys()].filter((k) => b.has(k)).length;
  const all = new Set([...a.keys(), ...b.keys()]).size;
  if (!reasons.length && all > 0 && shared / all < 0.3) reasons.push("Mostly rewritten");
  return { kind: reasons.length ? "material" : "minor", reasons, removed, added };
}

export interface VersionStep extends EditAssessment {
  at: string;
  before: { title: string; excerpt: string | null };
  after: { title: string; excerpt: string | null };
}

/** Each change in order, from the replaced wording and the wording now. */
export function versionSteps(replaced: StoryVersion[], now: { title: string; excerpt?: string | null }): VersionStep[] {
  const old = [...replaced].sort((x, y) => x.replacedAt.localeCompare(y.replacedAt));
  return old
    .map((v, i) => {
      const next = old[i + 1] ?? now;
      const before = { title: v.title, excerpt: v.excerpt };
      const after = { title: next.title, excerpt: next.excerpt ?? null };
      const title = assessEdit(before.title, after.title);
      // An excerpt is rewritten more freely, so only a changed fact in it counts.
      const facts = before.excerpt && after.excerpt ? assessEdit(before.excerpt, after.excerpt).reasons.filter((r) => r === "A number changed" || r === "What happened changed").map((r) => `${r} in the summary`) : [];
      return { at: v.replacedAt, before, after, ...title, kind: title.kind === "material" || facts.length ? ("material" as const) : ("minor" as const), reasons: [...title.reasons, ...facts] };
    })
    .filter((s) => s.before.title !== s.after.title || s.before.excerpt !== s.after.excerpt);
}
