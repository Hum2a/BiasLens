/**
 * One claim, however many outlets repeat it (PRJ-5654).
 *
 * Word matching only, tuned to keep claims apart when unsure: two entries for one claim is untidy, but joining two
 * different claims invents agreement. "Independent" counts outlets that do not share wire copy, an owner or wording.
 */
import type { AtomicClaim, ClaimModality, Story } from "@biaslens/shared";
import { extractClaims, usableClaims } from "./claims";
import { denials } from "./claimDenials";
import { buildIndependentCorroboration } from "./corroboration";
import { sha256Hex } from "./hash";
import { detectSyndication, type SyndicationGroup } from "./syndication";

export const CLAIM_DEDUP_VERSION = "claim-dedup-v2";
export const CLAIM_STANCE_VERSION = "claim-stance-v1";
/** Share of all content words two claims must have in common. */
export const CLAIM_MATCH_OVERLAP = 0.6;
/** Or, for a short claim inside a longer one, the share of the shorter claim's words, with at least four words. */
export const CLAIM_MATCH_CONTAINED = 0.85;
/** This many words in the same order means shared copy, not two reporters agreeing. */
export const CLAIM_SAME_WORDING = 8;

export interface ClaimMention {
  claimId: string;
  storyId: string;
  sourceId: string;
  sourceName: string;
  field: "headline" | "excerpt";
  text: string;
  speaker: string | null;
  modality: ClaimModality;
  publishedAt: string | null;
  stance: ClaimStance;
}

/**
 * What an outlet does with a claim (PRJ-5656). supports: states it as fact. refutes: says it is not so. reports: passes on
 * what someone else says, for or against. unclear: does both.
 */
export type ClaimStance = "supports" | "refutes" | "reports" | "unclear";

/** An outlet that says the claim is not so, or names someone who does. */
export interface ClaimDenial {
  storyId: string;
  sourceId: string;
  sourceName: string;
  field: "headline" | "excerpt";
  text: string;
  /** Who denies it. Null when the outlet itself says so. */
  deniedBy: string | null;
}

export interface CanonicalClaim {
  canonicalId: string;
  text: string;
  modality: ClaimModality;
  negated: boolean;
  /** Set when every mention credits the same person or body: the outlets agree on who said it, not that it is true. */
  soleSpeaker: string | null;
  firstSource: { storyId: string; sourceId: string; sourceName: string; publishedAt: string | null };
  mentionCount: number;
  outletCount: number;
  independentMentions: number;
  /** Outlets by what they do with the claim. Each outlet is counted once. */
  stances: Record<ClaimStance, number>;
  /** Outlets stating it as fact, after joining those with shared copy, owner or wording. */
  independentSupport: number;
  /** An outlet says it is not so, or someone named denies it. */
  disputed: boolean;
  mentions: ClaimMention[];
  denials: ClaimDenial[];
}

export interface CanonicalClaims {
  version: typeof CLAIM_DEDUP_VERSION;
  storiesChecked: number;
  claims: CanonicalClaim[];
  provenance: { version: typeof CLAIM_DEDUP_VERSION; rule: string; inputHash: string };
}

const STOP = new Set(
  "a an the of in on at to for from by with as and or but that this these those it its his her their our is are was were be been being has have had will would could may might must should can do does did not no never after before over amid into against about up out off than then who which when while says said say mr mrs ms sir dr cannot can't won't didn't doesn't don't isn't aren't wasn't weren't hasn't haven't couldn't wouldn't shouldn't".split(" "),
);
/** Words that report the same act. Kept short: a wrong pair here joins two different claims. */
const SAME: Record<string, string> = Object.fromEntries(
  [
    ["attack", "strike", "airstrike", "bomb", "struck"],
    ["kill", "dead", "die", "death"],
    ["injure", "hurt", "wound"],
    ["arrest", "detain", "held"],
    ["rise", "increase", "climb", "jump", "rose", "soar"],
    ["fall", "drop", "decline", "decrease", "fell", "plunge", "slump"],
    ["cut", "lower", "slash"],
    ["raise", "hike", "lift"],
    ["resign", "quit", "stand down"],
    ["launch", "start", "begin", "began"],
    ["condemn", "denounce"],
    ["us", "united states", "america"],
    ["uk", "britain", "united kingdom"],
    ["pm", "prime minister"],
    ["percent", "%", "per cent"],
  ].flatMap(([to, ...from]) => from.map((w) => [w, to!] as [string, string])),
);
const PHRASES = Object.keys(SAME).filter((k) => /[ %]/.test(k)).sort((a, b) => b.length - a.length);
const IRREGULAR: Record<string, string> = { won: "win", lost: "lose", left: "leave", sued: "sue", died: "die", dies: "die", dying: "die", got: "get", took: "take", taken: "take", taking: "take", making: "make", giving: "give", leaving: "leave", cancelled: "cancel", cancelling: "cancel", made: "make", gave: "give", given: "give", went: "go", sent: "send", found: "find", met: "meet", fought: "fight", bought: "buy", broke: "break", broken: "break", stole: "steal", stolen: "steal", shot: "shoot", saw: "see", grew: "grow", beaten: "beat", sold: "sell", paid: "pay" };
const NUMBERS: Record<string, string> = Object.fromEntries("zero one two three four five six seven eight nine ten eleven twelve".split(" ").map((w, i) => [w, String(i)]));
/** Subjects that name nobody: "three people killed by storm" is not about a different doer from "storm kills three". */
const ANYONE = new Set("people person man men woman women child children boy girl other least more".split(" "));

function stem(w: string): string {
  if (IRREGULAR[w]) return IRREGULAR[w]!;
  let s = w;
  if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ied")) s = `${s.slice(0, -3)}y`;
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith("ies")) s = `${s.slice(0, -3)}y`;
  else if (s.length > 4 && /(?:ch|sh|ss|x)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  return s.length > 4 && s.endsWith("e") ? s.slice(0, -1) : s;
}
const STEMMED_SAME: Record<string, string> = Object.fromEntries(Object.entries(SAME).filter(([k]) => !/[ %]/.test(k)).flatMap(([k, v]) => [[k, stem(v)], [stem(k), stem(v)]]));

function plain(text: string): string {
  let t = ` ${text.toLowerCase().replace(/[’‘]/g, "'").replace(/\bu\.s\.(?:a\.)?/g, "us").replace(/\bu\.k\./g, "uk").replace(/(\d),(\d)/g, "$1$2").replace(/(\d) ?(m|bn|k)\b/g, (_, d, u) => `${d} ${{ m: "million", bn: "billion", k: "thousand" }[u as "m"]}`)} `;
  for (const p of PHRASES) t = t.split(p).join(` ${SAME[p]} `);
  return t.replace(/[a-z]+/g, (w) => (Object.hasOwn(NUMBERS, w) ? NUMBERS[w]! : w));
}
const rawWords = (text: string) => plain(text).match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? [];
function wordSet(text: string): Set<string> {
  return new Set(
    rawWords(text)
      .map((w) => w.replace(/'s$/, ""))
      .filter((w) => !STOP.has(w))
      .map((w) => STEMMED_SAME[w] ?? STEMMED_SAME[stem(w)] ?? stem(w)),
  );
}

interface Entry {
  claim: AtomicClaim;
  mention: ClaimMention;
  words: Set<string>;
  subject: Set<string>;
  verb: string;
  names: Set<string>;
  numbers: Set<string>;
  run: string;
}

/** Who did it, in "plan approved by council". */
const DONE_BY = /\b\p{L}+(?:ed|en|un|ck|ld|nt|de) by (?!\d|then|now|law)((?:the |a )?(?:[\p{L}'’-]+\s?){1,4}?)(?=$| (?:in|on|at|after|over|for|from|to|as|with|during|amid)\b)/u;

function entryOf(claim: AtomicClaim, mention: ClaimMention): Entry {
  return {
    claim,
    mention,
    words: wordSet(claim.text),
    subject: new Set([...wordSet(claim.text.match(DONE_BY)?.[1] ?? claim.subject)].filter((w) => !ANYONE.has(w) && !/^\d/.test(w))),
    verb: [...wordSet(claim.predicate)].pop() ?? "",
    names: names(claim.text),
    numbers: new Set(plain(claim.text).match(/\d+(?:\.\d+)?/g) ?? []),
    run: rawWords(claim.text).join(" "),
  };
}

function names(text: string): Set<string> {
  // Skips the first word, which is capitalised whatever it is.
  return new Set([...text.matchAll(/(?<=\s)[‘'“"]?(\p{Lu}[\p{L}'’-]+)/gu)].flatMap((m) => [...wordSet(m[1]!)]));
}

const only = (a: Set<string>, b: Set<string>) => [...a].filter((x) => !b.has(x));
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x)).length;

function same(a: Entry, b: Entry, ignoreNot = false): boolean {
  if (!ignoreNot && a.claim.negated !== b.claim.negated) return false;
  if (a.run === b.run) return true;
  // A prediction is not a report that the thing happened.
  if ((a.claim.modality === "predicted") !== (b.claim.modality === "predicted")) return false;
  if (a.numbers.size && b.numbers.size && (only(a.numbers, b.numbers).length || only(b.numbers, a.numbers).length)) return false;
  // Each names someone or somewhere the other does not.
  if (only(a.names, b.words).length && only(b.names, a.words).length) return false;
  // The verb carries the meaning: "raises rates" and "cuts rates" share every other word.
  if (!b.words.has(a.verb) && !a.words.has(b.verb)) return false;
  // Who did it to whom.
  if (a.subject.size && b.subject.size && !shared(a.subject, b.subject)) return false;
  const [mine, theirs] = [only(a.subject, b.subject), only(b.subject, a.subject)];
  if (mine.length && theirs.length && mine.every((w) => b.words.has(w)) && theirs.every((w) => a.words.has(w))) return false;
  const both = shared(a.words, b.words);
  const small = Math.min(a.words.size, b.words.size);
  if (both < 3) return false;
  return both / (a.words.size + b.words.size - both) >= CLAIM_MATCH_OVERLAP || (small >= 4 && both / small >= CLAIM_MATCH_CONTAINED);
}

const time = (m: ClaimMention) => (m.publishedAt ? Date.parse(m.publishedAt) : Number.POSITIVE_INFINITY);

/** The shared speaker, or null. "Trump" and "Donald Trump" are one; "Burnham" and "Miliband" are not. */
function soleSpeaker(entries: Entry[]): string | null {
  const said = entries.map((e) => e.mention.speaker);
  if (said.some((s) => !s)) return null;
  const longest = said.reduce((a, b) => (wordSet(b!).size > wordSet(a!).size ? b : a))!;
  const full = wordSet(longest);
  return said.every((s) => { const w = wordSet(s!); return w.size > 0 && !only(w, full).length; }) ? longest : null;
}

/** Outlets behind one claim, after joining those with shared wire copy, owner, agency credit or wording. */
function independent(entries: Entry[], stories: Map<string, Story>, groups: SyndicationGroup[], sourceNameBySource?: Record<string, string>): number {
  const parent = new Map<string, string>();
  const find = (x: string): string => (parent.get(x) === x || !parent.has(x) ? x : find(parent.get(x)!));
  const join = (ids: string[]) => ids.forEach((id) => parent.set(find(id), find(ids[0]!)));
  const members = [...new Set(entries.map((e) => e.mention.storyId))].map((id) => stories.get(id)!);
  const origins = buildIndependentCorroboration(members, groups, { sourceNameBySource }).origins;
  const ids = new Set(origins.flatMap((o) => o.sourceIds));
  for (const id of ids) parent.set(id, id);
  for (const o of origins) join(o.sourceIds);
  const byCopy = new Map<string, string[]>();
  const note = (key: string, id: string) => ids.has(id) && byCopy.set(key, [...(byCopy.get(key) ?? []), id]);
  for (const s of members) {
    const agency = s.syndication?.originAgency ?? detectSyndication({ title: s.title, excerpt: s.excerpt, author: s.author }).originAgency;
    if (agency) note(`agency:${agency}`, s.sourceId);
  }
  for (const e of entries) if (e.run.split(" ").length >= CLAIM_SAME_WORDING) note(`run:${e.run}`, e.mention.sourceId);
  for (const list of byCopy.values()) join(list);
  return new Set([...ids].map(find)).size;
}

/** Read as fact only if nobody else is named as saying it and nothing marks it as alleged. */
const stanceOf = (claim: AtomicClaim): ClaimStance => (claim.attribution.speaker || claim.modality === "alleged" ? "reports" : "supports");

/** The rejected statement as an entry, so it can be matched like any other claim. */
function deniedEntry(text: string, mention: ClaimMention): Entry | null {
  const parsed = usableClaims(extractClaims({ title: text })).find((c) => !c.negated);
  const gerund = text.match(/^(.*?)\s([a-z]+ing)\b/);
  if (!parsed && !gerund) return null;
  return entryOf({ text, subject: parsed?.subject ?? gerund![1]!, predicate: parsed?.predicate ?? gerund![2]!, negated: false, modality: parsed?.modality ?? "asserted" } as AtomicClaim, mention);
}

/** One count per outlet. An outlet that states a claim and also says it is not so is unclear. */
function countStances(byOutlet: Map<string, Set<ClaimStance>>): Record<ClaimStance, number> {
  const n: Record<ClaimStance, number> = { supports: 0, refutes: 0, reports: 0, unclear: 0 };
  for (const s of byOutlet.values()) n[s.has("supports") && s.has("refutes") ? "unclear" : s.has("supports") ? "supports" : s.has("refutes") ? "refutes" : "reports"]++;
  return n;
}

/** Join the claims in a story's coverage. The same input always gives the same output, and nothing is stored. */
export function canonicalClaims(input: { stories: Story[]; syndicationGroups?: SyndicationGroup[]; sourceNameBySource?: Record<string, string> }): CanonicalClaims {
  const stories = new Map([...input.stories].sort((a, b) => a.id.localeCompare(b.id)).map((s) => [s.id, s]));
  const entries: Entry[] = [];
  const denied: { entry: Entry; text: string; by: string | null }[] = [];
  for (const s of stories.values()) {
    for (const claim of usableClaims(extractClaims({ title: s.title, excerpt: s.excerpt }))) {
      entries.push(
        entryOf(claim, {
          claimId: claim.claimId,
          storyId: s.id,
          sourceId: s.sourceId,
          sourceName: input.sourceNameBySource?.[s.sourceId] ?? s.sourceId,
          field: claim.field,
          text: claim.text,
          speaker: claim.attribution.speaker,
          modality: claim.modality,
          publishedAt: s.publishedAt ?? null,
          stance: stanceOf(claim),
        }),
      );
    }
    for (const [field, text] of [["headline", s.title], ["excerpt", s.excerpt]] as const) {
      for (const d of text ? denials(text) : []) {
        const mention: ClaimMention = { claimId: "", storyId: s.id, sourceId: s.sourceId, sourceName: input.sourceNameBySource?.[s.sourceId] ?? s.sourceId, field, text: d.text, speaker: d.by, modality: "asserted", publishedAt: s.publishedAt ?? null, stance: d.by ? "reports" : "refutes" };
        const entry = deniedEntry(d.text, mention);
        if (entry) denied.push({ entry, text: text!, by: d.by });
      }
    }
  }
  entries.sort((a, b) => time(a.mention) - time(b.mention) || a.mention.storyId.localeCompare(b.mention.storyId) || a.claim.field.localeCompare(b.claim.field) * -1 || a.claim.start - b.claim.start);
  // Every member must match every other, so A~B and B~C never joins an unlike A and C.
  const groups: Entry[][] = [];
  for (const e of entries) {
    // "False claim that X" also reads as a mention of X. It is a denial, not a repeat.
    if (denied.some((d) => d.entry.mention.storyId === e.mention.storyId && d.entry.mention.field === e.mention.field && !e.claim.negated && shared(d.entry.words, e.words) >= e.words.size - 1)) continue;
    const home = groups.find((g) => g.every((x) => same(x, e)));
    if (home) home.push(e);
    else groups.push([e]);
  }
  const claims = groups.map((g): CanonicalClaim => {
    const first = g[0]!;
    // Closest to the rest of the group; the earliest wins a tie.
    const best = g.reduce((top, e) => {
      const fit = (x: Entry) => g.reduce((n, o) => n + shared(x.words, o.words) / Math.max(x.words.size, o.words.size), 0);
      return fit(e) > fit(top) + 1e-9 ? e : top;
    }, first);
    // The opposite claim: "has not approved" against "approved", or a denial of this one.
    const against: ClaimDenial[] = [
      ...entries.filter((e) => e.claim.negated !== first.claim.negated && g.every((x) => same(x, e, true))).map((e) => ({ m: e.mention, text: e.claim.text, by: e.mention.speaker ?? (/^den(?:y|ies|ied)$/i.test(e.claim.predicate.trim()) ? e.claim.subject : null) })),
      ...(first.claim.negated ? [] : denied.filter((d) => g.every((x) => same(x, d.entry))).map((d) => ({ m: d.entry.mention, text: d.text, by: d.by }))),
    ].filter((d, i, all) => all.findIndex((x) => x.m.storyId === d.m.storyId && x.m.field === d.m.field) === i).map(({ m, text, by }) => ({ storyId: m.storyId, sourceId: m.sourceId, sourceName: m.sourceName, field: m.field, text, deniedBy: by }));
    const byOutlet = new Map<string, Set<ClaimStance>>();
    const note = (id: string, s: ClaimStance) => byOutlet.set(id, (byOutlet.get(id) ?? new Set()).add(s));
    for (const e of g) note(e.mention.sourceId, e.mention.stance);
    for (const d of against) note(d.sourceId, d.deniedBy ? "reports" : "refutes");
    const factual = g.filter((e) => e.mention.stance === "supports");
    return {
      canonicalId: `ccl_${sha256Hex(`${first.mention.storyId}:${first.claim.claimId}`).slice(0, 16)}`,
      text: best.claim.text,
      modality: g.some((e) => e.claim.modality === "asserted") ? "asserted" : best.claim.modality,
      negated: first.claim.negated,
      soleSpeaker: soleSpeaker(g),
      firstSource: { storyId: first.mention.storyId, sourceId: first.mention.sourceId, sourceName: first.mention.sourceName, publishedAt: first.mention.publishedAt },
      mentionCount: g.length,
      outletCount: new Set(g.map((e) => e.mention.sourceId)).size,
      independentMentions: independent(g, stories, input.syndicationGroups ?? [], input.sourceNameBySource),
      stances: countStances(byOutlet),
      independentSupport: factual.length ? independent(factual, stories, input.syndicationGroups ?? [], input.sourceNameBySource) : 0,
      disputed: against.length > 0,
      mentions: g.map((e) => e.mention),
      denials: against,
    };
  });
  claims.sort((a, b) => b.independentMentions - a.independentMentions || b.outletCount - a.outletCount || b.mentionCount - a.mentionCount || a.canonicalId.localeCompare(b.canonicalId));
  return {
    version: CLAIM_DEDUP_VERSION,
    storiesChecked: stories.size,
    claims,
    provenance: {
      version: CLAIM_DEDUP_VERSION,
      rule: `join claims sharing >=${CLAIM_MATCH_OVERLAP} of words (or >=${CLAIM_MATCH_CONTAINED} of the shorter) with the same verb, numbers, polarity and subject; independent = outlets after joining wire copy, owner, agency credit and ${CLAIM_SAME_WORDING}+ identical words`,
      inputHash: sha256Hex([...stories.values()].map((s) => `${s.id}|${s.title}|${s.excerpt ?? ""}`).join("\n")).slice(0, 16),
    },
  };
}
