/**
 * Citation-grounded summaries (PRJ-5646).
 *
 * Every sentence must trace to one sentence a member story published. A sentence that adds a number, a name or new
 * wording, flips a negation, reverses who did what, drops "alleged"/"says", or leaves out part of a clause is withheld. Doubt means withhold.
 */
import type { Story } from "@biaslens/shared";
import { extractNamedEntities } from "./ner";
import { round2 } from "./hash";
import { tokenize } from "./text";

export const GROUNDED_SUMMARY_VERSION = "grounded-summary-v2";

export interface SummaryCitation {
  storyId: string;
  sourceId: string;
  field: "headline" | "excerpt";
  start: number;
  end: number;
  quote: string;
}

export interface GroundedSentence {
  text: string;
  citation: SummaryCitation;
  match: "verbatim" | "reworded";
}

export interface GroundedSummary {
  version: string;
  /** Grounded sentences only, with the outlet credit when it checks out. Null when nothing could be grounded. */
  text: string | null;
  sentences: GroundedSentence[];
  withheld: { text: string; reasons: string[] }[];
  /** Share of the original sentences that were grounded. */
  coverage: number;
}

type Member = Pick<Story, "id" | "sourceId" | "title" | "excerpt">;
interface Unit { citation: SummaryCitation; text: string }

const NEGATION = /\b(?:not|no|never|none|cannot|without|[a-z]+n['’]t|den(?:y|ies|ied))\b/gi;
/** Words that say a statement is someone's claim, or not certain. Losing one turns it into fact. */
const HEDGES: RegExp[] = [
  /\b(?:alleg\w+|accus\w+|suspect\w*|suspicion|reportedly)\b/i,
  /\b(?:claim(?:s|ed|ing)?|say(?:s|ing)?|said|according|warn(?:s|ed)?|tell(?:s)?|told|insist(?:s|ed)?|suggest(?:s|ed)?)\b/i,
  /\b(?:could|may|might|likely|set to|plan(?:s|ned)?|expected|would)\b/i,
  /[‘“"]|(?:^|\s)'/,
  /\?/,
];

/** Where one clause ends and the next begins. Only whole clauses may be left out: "Minister resigns as aide arrested" is not "Minister arrested". */
const CLAUSE = /[,;:()]\s+|\s+[–—-]\s+|\s+(?=(?:after|as|amid|while|when|following|before|but)\s)/i;
/** Words that change what the rest of a sentence means. A clause holding one cannot be dropped. */
const CHANGES = /\b(?:fears?|fail(?:s|ed)?|false|fake|hoax|satire|parody|spoof|fiction(?:al)?|drill|simulat\w+|rumou?rs?|myth|mice|almost|nearly|clear(?:s|ed)|acquit\w+|if|unless|until)\b/i;

/** True if the summary is made of whole clauses of the source, in order. */
function wholeClauses(terms: string[], source: string): boolean {
  let at = 0;
  for (const clause of source.split(CLAUSE)) {
    const words = tokenize(clause);
    if (words.length && words.every((w, i) => terms[at + i] === w)) at += words.length;
  }
  return at === terms.length;
}

const numbers = (t: string) => (t.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ""));
const names = (t: string) => extractNamedEntities(t).entities.map((e) => e.name.toLowerCase());
const squash = (t: string) => t.replace(/\s+/g, " ").trim();
const bare = (t: string) => squash(t).replace(/[.!]+$/, "");

/** Sentence spans. A stop only ends a sentence before a space and a capital, so "£1.5m" and "U.S. army" survive. */
function sentencesOf(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let start = 0;
  for (const m of text.matchAll(/(?<=[a-z0-9)’”"'][.!?]+|[!?])\s+(?=[A-Z0-9‘“"])/g)) {
    out.push({ start, end: m.index! });
    start = m.index! + m[0].length;
  }
  if (start < text.length) out.push({ start, end: text.length });
  return out;
}

function unitsOf(member: Member): Unit[] {
  const unit = (field: "headline" | "excerpt", text: string, start: number, end: number): Unit => {
    const quote = text.slice(start, end);
    return { text: quote, citation: { storyId: member.id, sourceId: member.sourceId, field, start, end, quote } };
  };
  const excerpt = member.excerpt ?? "";
  return [unit("headline", member.title, 0, member.title.length), ...sentencesOf(excerpt).map((s) => unit("excerpt", excerpt, s.start, s.end))].filter((u) => u.text.trim());
}

function check(sentence: string, source: string): { reasons: string[]; overlap: number } {
  const reasons: string[] = [];
  const have = new Set(numbers(source));
  const newNumbers = numbers(sentence).filter((n) => !have.has(n));
  if (newNumbers.length) reasons.push(`number not in source: ${newNumbers.join(", ")}`);
  const lower = source.toLowerCase();
  const newNames = names(sentence).filter((n) => !lower.includes(n));
  if (newNames.length) reasons.push(`name not in source: ${newNames.join(", ")}`);
  if ((sentence.match(NEGATION) ?? []).length !== (source.match(NEGATION) ?? []).length) reasons.push("negation differs from source");
  if (HEDGES.some((h) => h.test(source) && !h.test(sentence))) reasons.push("drops that this is claimed, quoted or uncertain");
  const terms = tokenize(sentence);
  const sourceTerms = tokenize(source);
  const shared = terms.filter((t) => sourceTerms.includes(t));
  const overlap = terms.length ? shared.length / terms.length : 0;
  // Every content word must come from the source: one changed word ("Monday" for "Tuesday") is enough to mislead.
  const added = [...new Set(terms.filter((t) => !sourceTerms.includes(t)))];
  if (added.length || !terms.length) reasons.push(`wording not in source: ${added.join(", ")}`);
  let at = -1;
  const inOrder = shared.every((t) => (at = sourceTerms.indexOf(t, at + 1)) >= 0);
  if (!inOrder) reasons.push("words are in a different order from the source");
  else if (!added.length && !wholeClauses(terms, source)) reasons.push("leaves out part of a clause");
  if (CHANGES.test(source) && !CHANGES.test(sentence)) reasons.push("leaves out a word that changes the meaning");
  return { reasons, overlap };
}

function ground(sentence: string, units: Unit[]): GroundedSentence | { text: string; reasons: string[] } {
  const exact = units.find((u) => bare(u.text) === bare(sentence));
  if (exact) return { text: sentence, citation: exact.citation, match: "verbatim" };
  // Report the reasons against the closest source sentence, since those are the useful ones.
  let closest = { reasons: ["no source text"], overlap: -1 };
  for (const u of units) {
    const result = check(sentence, u.text);
    if (!result.reasons.length) return { text: sentence, citation: u.citation, match: "reworded" };
    if (result.overlap > closest.overlap) closest = result;
  }
  return { text: sentence, reasons: closest.reasons };
}

/** Splits "A and B report: …". The credit is kept only if every outlet named has a story here. */
function splitCredit(summary: string, outlets: string[]): { credit: string; body: string; problem: string | null } {
  const m = /^([^:]{1,200}?) report: /.exec(summary);
  if (!m) return { credit: "", body: summary, problem: null };
  let rest = m[1].replace(/ and others$/, "");
  const wantsMore = rest !== m[1];
  const sorted = [...new Set(outlets.filter(Boolean))].sort((a, b) => b.length - a.length);
  let named = 0;
  while (rest) {
    const hit = sorted.find((o) => rest === o || rest.startsWith(`${o} and `));
    if (!hit) break;
    named++;
    rest = rest.slice(hit.length).replace(/^ and /, "");
  }
  const body = summary.slice(m[0].length);
  if (rest || (wantsMore && sorted.length <= named)) return { credit: "", body, problem: `outlet credit not supported: ${m[1]}` };
  return { credit: m[0], body, problem: null };
}

export function groundSummary(summary: string | null | undefined, members: Member[], sourceNameBySource: Record<string, string> = {}): GroundedSummary {
  const input = squash(summary ?? "");
  const outlets = members.flatMap((m) => [sourceNameBySource[m.sourceId] ?? m.sourceId, m.sourceId]);
  const { credit, body, problem } = splitCredit(input, outlets);
  const units = members.flatMap(unitsOf);
  const sentences: GroundedSentence[] = [];
  const withheld: GroundedSummary["withheld"] = problem ? [{ text: input.slice(0, input.length - body.length).trim(), reasons: [problem] }] : [];
  // A headline can hold several sentences, so try the whole body before splitting it.
  const whole = units.find((u) => bare(u.text) === bare(body));
  const parts = !body ? [] : whole ? [body] : sentencesOf(body).map((s) => body.slice(s.start, s.end));
  for (const part of parts) {
    const result = ground(part, units);
    if ("citation" in result) sentences.push(result);
    else withheld.push(result);
  }
  return {
    version: GROUNDED_SUMMARY_VERSION,
    text: sentences.length ? `${credit}${sentences.map((s) => s.text).join(" ")}` : null,
    sentences,
    withheld,
    coverage: parts.length ? round2(sentences.length / parts.length) : 0,
  };
}
