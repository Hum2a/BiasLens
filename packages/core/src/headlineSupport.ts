/**
 * Does the publisher's own summary back its headline? (PRJ-5675)
 * Rules only, on the headline and short summary, since that is all we hold. Says nothing unless both talk about the same thing.
 * Doubt means no flag. Results: docs/ops/HEADLINE_SUPPORT.md.
 */
import { readFigures } from "./consensus";
import { tokenize } from "./text";

export const HEADLINE_SUPPORT_VERSION = "headline-support-v1";

export type SupportKind = "certainty" | "figure" | "scope" | "cause" | "denial";

export interface HeadlineSupportIssue {
  kind: SupportKind;
  /** The part of the headline that goes too far, as written, and where it is. */
  element: string;
  start: number;
  end: number;
  /** What the summary says instead, word for word. */
  summarySays: string;
}

export interface HeadlineSupport {
  version: typeof HEADLINE_SUPPORT_VERSION;
  /** "not_checked" when there is no summary to compare, or it is not in English. "nothing_found" is not proof that the headline is right. */
  status: "goes_further" | "nothing_found" | "not_checked";
  issues: HeadlineSupportIssue[];
  note: string;
}

const SAYS: Record<SupportKind, string> = {
  certainty: "The summary says this may happen, is planned or is only claimed.",
  figure: "The summary gives a different number.",
  scope: "The summary does not say this of all of them.",
  cause: "The summary does not say one thing causes the other.",
  denial: "The summary says the opposite.",
};
export const headlineSupportMeaning = (kind: SupportKind): string => SAYS[kind];

const PAST: Record<string, string> = Object.fromEntries("stole:steal stolen:steal found:find sold:sell won:win lost:lose shut:close made:make took:take taken:take gave:give left:leave struck:strike shot:shoot hid:hide paid:pay built:build broke:break broken:break fell:fall fallen:fall quitting:quit ran:run bought:buy sent:send told:tell began:begin".split(" ").map((p) => p.split(":")));
function stem(word: string): string {
  const w = word.toLowerCase().replace(/['’]s?$/, "");
  const base = PAST[w] ?? w;
  if (base.length < 4) return base;
  const cut = base.replace(/ies$/, "y").replace(/(?:ing|ed|es|s|e)$/, "");
  return cut.length < 3 ? base : cut.replace(/([bdgmnprt])\1$/, "$1");
}
const stems = (t: string) => new Set(tokenize(t).map(stem));
const words = (t: string) => [...t.matchAll(/[\p{L}\p{N}'’-]+/gu)].map((m) => ({ text: m[0], at: m.index!, stem: stem(m[0]) }));
const sentences = (t: string) => t.split(/(?<=[a-z0-9)’”"'][.!?]|[!?])\s+(?=[A-Z0-9‘“"])/).filter((s) => s.trim());

/** The headline already says it is a claim, a question, a plan or a denial. */
const CAREFUL = /[?‘’“”"]|(?:^|\s)'|\b(?:may|might|could|would|should|will|set to|plans?|planned|planning|consider\w*|likely|expected|fears?|feared|hopes?|threat\w*|risk|alleg\w+|accus\w+|charged|suspect\w*|reportedly|claims?|claimed|says?|said|warns?|warned|calls? for|urges?|den(?:y|ies|ied)|refus\w+|rejects?|rules? out|ruled out|not|never|if|to|how|why|what|when|where|who|which)\b/i;
/** Words that make the verb after them a possibility or a claim. The verb is the first group after it. */
const V = "(?<v>[\\p{L}'’-]+)";
const ADVERB = "(?:(?:soon|now|also|still|again|finally|be|have|has|been|partly|even)\\s+)*";
const UNSURE = [
  `\\b(?:could|may|might)\\s+${ADVERB}${V}`,
  `\\b(?:planning|plans?|planned|hop(?:es?|ing)|aims?|expected|likely|threaten(?:s|ed|ing)?|wants?|alleged|said|believed|due|propos(?:es?|ing)|considering whether)\\s+to\\s+${ADVERB}${V}`,
  `\\b(?:accused|suspected)\\s+of\\s+${V}`,
  `\\b(?:considering|weighing|proposing|discussing)\\s+(?:an?\\s+|the\\s+|whether to\\s+)?${V}`,
  `\\b(?:decide|decides|vote|votes)\\s+(?:[\\p{L}]+\\s+){0,2}whether\\s+to\\s+${V}`,
  `\\b(?:hope|hopes|fear|fears)\\s+(?:[\\p{L}]+\\s+){1,4}(?:will|could|may)\\s+${ADVERB}${V}`,
].map((s) => new RegExp(s, "giu"));
/** "Prosecutors allege the mayor stole": any past-tense verb soon after is a claim. */
const ALLEGED = /\balleg(?:e|es|ed|ing)\b(?:\s+[\p{L}'’-]+){1,7}/giu;
const isPast = (w: string) => /ed$/i.test(w) || w.toLowerCase() in PAST;
/** "Could be seen" is a fact, not a doubt. */
const NOT_DOUBT = /^(?:see|seen|felt|heard)$/i;
const OPPOSITE = [
  `\\b(?:refus(?:es|ed|ing)|declin(?:es|ed))\\s+to\\s+${V}`,
  `\\b(?:den(?:ies|ied)|rul(?:es|ed)\\s+out|reject(?:s|ed))\\s+(?:(?:reports|claims|rumours|calls)\\s+(?:of|to|that)\\s+)?(?:(?:it|he|she|they)\\s+(?:is|was|had|would)\\s+)?${V}`,
  `\\b(?:has|have|had|did|does|do|is|was|will|would)\\s+(?:not|never)\\s+${ADVERB}${V}`,
  `\\b(?:no plans|not planning)\\s+to\\s+${V}`,
].map((s) => new RegExp(s, "giu"));

const ALL = /\b(?:all|every|everyone|everybody|entire|entirely|unanimous|unanimously)\b/i;
const SOME = /\b(?:some|several|most|many|a majority|a minority|parts? of|a third|half|a quarter|a few|a number)\b/i;
const NOBODY = /\b(?:nobody|no one|none)\b/i;
const COUNT = "\\d[\\d,]*|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|dozens|hundreds";
const CAUSES = /\b(?:cures?|causes?|prevents?|protects?|makes?|boosts?|triggers?|leads? to|stops?|reverses?)\b/i;
const NO_CAUSE = /\b(?:(?:did|does|do|could|cannot|can|has|have)\s*(?:not|n['’]t)?\s*(?:not )?(?:show|prove|say|establish)[^.]*\b(?:caus\w+|which came first|why)|(?:not|n['’]t) (?:show|prove)|could explain|other way(?: round| around)?|correlation|only an association)\b/i;

const LOOSE: Record<string, number> = { dozens: 24, scores: 40, hundreds: 100, thousands: 1000, millions: 1_000_000 };
const toNumber = (t: string, unit = "") => Number(t.replace(/,/g, "")) * ({ k: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9, tn: 1e12 }[unit.toLowerCase()] ?? 1);
const AMOUNT = /(?<sign>[£$€₹])\s?(?<n>\d[\d,]*(?:\.\d+)?)\s?(?<u>million|billion|k|m|bn|tn)?\b|(?<p>\d+(?:\.\d+)?)\s?(?:%|per cent|percent)/giu;
const UNIT_NEXT = /^\s*(?:lakh|crore|a |an |per |each)/i;
const amounts = (t: string) => [...t.matchAll(AMOUNT)].filter((m) => !UNIT_NEXT.test(t.slice(m.index! + m[0].length))).map((m) => ({ text: m[0].trim(), at: m.index!, kind: m.groups!.p ? "%" : m.groups!.sign!, value: m.groups!.p ? Number(m.groups!.p) : toNumber(m.groups!.n!, m.groups!.u) }));
/** "200 homes": a count and the thing counted. */
const SMALL = /^(?:a|an|the|by|to|of|for|at|over|nearly|almost|about|around|some|more|than|up|just|another|least|record|total|as|many|much)$/i;
/** The word a number belongs to: "fined £90m", "raises bills by 50%". */
const before = (t: string, at: number) => {
  const w = words(t.slice(0, at)).filter((x) => !SMALL.test(x.text)).at(-1);
  return w && at - (w.at + w.text.length) < 20 ? w.stem : null;
};
const TIME = /^(?:years?|days?|hours?|weeks?|months?|minutes?|seconds?|times|miles|metres|points|runs|goals)$/i;
const things = (t: string) => [...t.matchAll(/(?<![£$€₹\d.,-])\b(\d[\d,]*)\s+([\p{L}]{4,}s)\b/gu)].map((m) => ({ text: m[1]!, at: m.index!, value: toNumber(m[1]!), noun: stem(m[2]!), word: m[2]! })).filter((x) => !TIME.test(x.word));

export function headlineSupport(headline: string, summary: string | null | undefined, language?: string | null): HeadlineSupport {
  const note = "Compares the headline with the outlet's own short summary, by rule. The full article may back the headline.";
  const text = headline.replace(/\s+\|\s+[^|]+$/, "");
  const body = (summary ?? "").trim();
  if (tokenize(body).length < 4 || (language && !language.startsWith("en"))) return { version: HEADLINE_SUPPORT_VERSION, status: "not_checked", issues: [], note };
  const issues: HeadlineSupportIssue[] = [];
  const add = (kind: SupportKind, element: string, start: number, summarySays: string) => {
    if (!issues.some((i) => i.start === start)) issues.push({ kind, element, start, end: start + element.length, summarySays });
  };
  const own = stems(text);
  const parts = sentences(body).map((s) => ({ s, shared: [...stems(s)].filter((w) => own.has(w)) }));
  const near = (n: number, without?: string) => parts.filter((p) => p.shared.filter((w) => w !== without).length >= n);

  /** Every use of the headline's verb in the summary must be in one of the patterns. */
  const onlyAs = (patterns: RegExp[], kind: SupportKind) => {
    for (const w of words(text)) {
      if (w.stem.length < 3 || /['’-]/.test(w.text) || NOT_DOUBT.test(w.text)) continue;
      let found: string | null = null;
      let plain = false;
      for (const p of parts) {
        const uses = words(p.s).filter((x) => x.stem === w.stem);
        if (!uses.length) continue;
        const claimed = kind === "certainty" ? [...p.s.matchAll(ALLEGED)].flatMap((m) => uses.filter((u) => isPast(u.text) && u.at > m.index! && u.at < m.index! + m[0].length).map((u) => u.at)) : [];
        const covered = new Set([...claimed, ...patterns.flatMap((rx) => [...p.s.matchAll(rx)].filter((m) => stem(m.groups!.v!) === w.stem).map((m) => m.index! + m[0].length - m.groups!.v!.length))]);
        if (uses.some((u) => !covered.has(u.at))) plain = true;
        else if (p.shared.filter((x) => x !== w.stem).length >= 1) found = p.s;
      }
      if (found && !plain) add(kind, w.text, w.at, found);
    }
  };
  if (!CAREFUL.test(text)) {
    onlyAs(OPPOSITE, "denial");
    onlyAs(UNSURE, "certainty");
  }

  const cause = CAUSES.exec(text);
  if (cause && !/[?]|\b(?:may|might|could)\b/i.test(text)) {
    const p = parts.find((x) => NO_CAUSE.test(x.s));
    if (p && near(1).length) add("cause", cause[0], cause.index, p.s);
    else if (/^cures?$/i.test(cause[0]) && !/\bcur(?:e|es|ed)\b/i.test(body)) {
      const maybe = near(2).find((x) => /\b(?:may|might|could)\b/i.test(x.s));
      if (maybe) add("cause", cause[0], cause.index, maybe.s);
    }
  }

  const all = ALL.exec(text);
  if (all && !ALL.test(body) && !/[‘’“”"]|(?:^|\s)'/.test(text)) {
    // The same thing must be "all" in the headline and "some" in the summary.
    const about = new Set([...words(text.slice(0, all.index)).slice(-1), ...words(text.slice(all.index + all[0].length)).slice(0, 2)].map((w) => w.stem));
    const p = near(2).find((x) => [...x.s.matchAll(new RegExp(`${SOME.source}|\\b\\d+\\b`, "gi"))].some((m) => words(x.s.slice(m.index! + m[0].length)).filter((w) => !SMALL.test(w.text)).slice(0, 2).some((w) => about.has(w.stem))));
    if (p) add("scope", all[0], all.index, p.s);
  }
  const nobody = NOBODY.exec(text);
  if (nobody) {
    const verb = words(text.slice(nobody.index + nobody[0].length))[0];
    const p = verb && parts.find((x) => new RegExp(`\\b(?:${COUNT})\\s+(?:[\\p{L}]+\\s+){0,3}$`, "iu").test(x.s.slice(0, words(x.s).find((y) => y.stem === verb.stem)?.at ?? 0)));
    if (p) add("denial", nobody[0], nobody.index, p.s);
  }

  // Numbers: only the same thing counted in both, and only when the headline's is bigger than any in the summary.
  const theirs = readFigures(body);
  for (const f of readFigures(text)) {
    const same = theirs.filter((x) => x.metric === f.metric);
    const digits = /\d[\d,]*/.exec(f.text);
    if (!same.length || !digits || same.some((x) => x.value >= f.value)) continue;
    const p = parts.find((x) => x.s.includes(same[0]!.text));
    add("figure", digits[0], text.indexOf(f.text) + digits.index, p?.s ?? same[0]!.text);
  }
  const counted = things(body);
  for (const t of things(text)) {
    const same = counted.filter((x) => x.noun === t.noun);
    const verb = before(text, t.at);
    if (verb && same.length && same.every((x) => x.value < t.value && before(body, x.at) === verb) && near(2).length) add("figure", t.text, t.at, parts.find((p) => things(p.s).some((x) => x.noun === t.noun))!.s);
  }
  const sums = amounts(body);
  for (const a of amounts(text)) {
    const same = sums.filter((x) => x.kind === a.kind);
    // One sum in each, so there is no doubt about which it is.
    if (same.length === 1 && amounts(text).length === 1 && same[0]!.value < a.value * 0.95 && before(text, a.at) !== null && before(text, a.at) === before(body, same[0]!.at) && near(2).length) add("figure", a.text, a.at, parts.find((p) => p.s.includes(same[0]!.text))!.s);
  }
  const loose = /\b(?:dozens|scores|hundreds|thousands|millions)\b/i.exec(text);
  if (loose) {
    const next = words(text.slice(loose.index + loose[0].length))[0];
    for (const p of parts) {
      const numbers = [...p.s.matchAll(/(?<![£$€₹\d.,-])\b\d[\d,]*\b(?!\s*(?:%|per cent|years?|days?|hours?|weeks?|months?|-|am|pm))/g)];
      if (numbers.length !== 1 || !next || !words(p.s).some((w) => w.stem === next.stem) || /\b(?:dozens|scores|hundreds|thousands|millions?)\b/i.test(body)) continue;
      const value = toNumber(numbers[0]![0]);
      if (value < LOOSE[loose[0].toLowerCase()]! && !(value > 1900 && value < 2100)) add("figure", loose[0], loose.index, p.s);
    }
  }

  issues.sort((a, b) => a.start - b.start);
  return { version: HEADLINE_SUPPORT_VERSION, status: issues.length ? "goes_further" : "nothing_found", issues, note };
}

export interface HeadlineSupportItem {
  set: "tuning" | "unseen";
  headline: string;
  summary: string;
  /** The word that goes too far, or null when the summary backs the headline. */
  element: string | null;
  kind: SupportKind | null;
}

export function evaluateHeadlineSupport(items: HeadlineSupportItem[]) {
  const rows = items.map((x) => ({ ...x, got: headlineSupport(x.headline, x.summary).issues }));
  const flagged = rows.filter((r) => r.got.length);
  const due = rows.filter((r) => r.element);
  const hit = due.filter((r) => r.got.length);
  const share = (a: number, b: number) => Math.round((a / (b || 1)) * 1000) / 1000;
  return {
    items: rows.length,
    precision: share(flagged.filter((r) => r.element).length, flagged.length),
    recall: share(hit.length, due.length),
    /** Of the mismatches found, the share where the highlighted word is the one a person marked. */
    elementMatch: share(hit.filter((r) => r.got.some((i) => i.element.toLowerCase() === r.element!.toLowerCase() || r.element!.toLowerCase().split(" ").includes(i.element.toLowerCase()))).length, hit.length),
    wrong: rows.filter((r) => Boolean(r.element) !== r.got.length > 0 || (r.element && !r.got.some((i) => r.element!.toLowerCase().includes(i.element.toLowerCase())))),
  };
}
