/**
 * Match story claims to published fact-checks (PRJ-5662).
 *
 * A wrong match would brand a true story false, so this favours precision: numbers and names must agree, and anything
 * short of a close match goes to a person. It compares words, not meaning, so heavy rewording is missed.
 */
import { FACT_CHECK_REVIEW_MAX_AGE_DAYS, latestClaimReviews, type AtomicClaim, type ClaimReviewRecord } from "@biaslens/shared";
import { extractNamedEntities } from "./ner";
import { extractNumericClaims } from "./numericClaims";
import { round2 } from "./hash";
import { tokenize } from "./text";

export const FACT_CHECK_MATCH_VERSION = "fact-check-match-v1";
export const FACT_CHECK_MATCH_THRESHOLD = 0.8;
export const FACT_CHECK_REVIEW_THRESHOLD = 0.5;

export interface FactCheckMatch {
  version: string;
  claimId: string;
  claimText: string;
  reviewId: string;
  claimReviewed: string;
  verdict: ClaimReviewRecord["normalizedVerdict"];
  originalRating: string;
  sourceName: string;
  url: string;
  reviewDate: string | null;
  similarity: number;
  /** "match" may be acted on. "review" needs a person first and must not label anything. */
  band: "match" | "review";
  reasons: string[];
}

const NEGATION = /\b(?:not|no|never|none|cannot|without|[a-z]+n['’]t|denie[sd]|false(?:ly)?)\b/i;
/** Light stemming, so "causes"/"caused"/"cause" compare equal. */
const stem = (w: string) => (w.length > 4 ? w.replace(/(?:'s|ies|ing|ed|es|s|e)$/, "") : w.replace(/'s$/, ""));
const termsOf = (text: string) => tokenize(text).map(stem);

interface Prepared { terms: string[]; set: Set<string>; numbers: Set<string>; names: string[]; negated: boolean }

function prepare(text: string): Prepared {
  const terms = termsOf(text);
  const plain = (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ""));
  return {
    terms,
    set: new Set(terms),
    numbers: new Set([...extractNumericClaims(text).claims.map((c) => c.canonical), ...plain]),
    names: extractNamedEntities(text).entities.filter((e) => e.type !== "place" || e.confidence >= 0.9).map((e) => e.name.toLowerCase()),
    negated: NEGATION.test(text),
  };
}

function compare(a: Prepared, b: Prepared): { similarity: number; band: "match" | "review" | null; reasons: string[] } {
  const none = { similarity: 0, band: null, reasons: [] };
  if (a.set.size < 3 || b.set.size < 3) return none;
  const shared = [...a.set].filter((t) => b.set.has(t));
  const similarity = round2((2 * shared.length) / (a.set.size + b.set.size));
  if (similarity < FACT_CHECK_REVIEW_THRESHOLD) return none;
  const sameNumbers = a.numbers.size === b.numbers.size && [...a.numbers].every((n) => b.numbers.has(n));
  if (a.numbers.size && b.numbers.size && !sameNumbers) return none;
  if (a.names.length && b.names.length && !a.names.some((n) => b.names.includes(n))) return none;
  const reasons: string[] = [];
  if (similarity < FACT_CHECK_MATCH_THRESHOLD) reasons.push("wording is similar but not close");
  if (!sameNumbers) reasons.push("only one side gives a number");
  if (a.negated !== b.negated) reasons.push("one side is negated");
  if ([...a.names].sort().join() !== [...b.names].sort().join()) reasons.push("different names are mentioned");
  // "France beats Spain" and "Spain beats France" share every word.
  const order = (p: Prepared) => p.terms.filter((t, i) => shared.includes(t) && p.terms.indexOf(t) === i).join(" ");
  if (order(a) !== order(b)) reasons.push("shared words are in a different order");
  return { similarity, band: reasons.length ? "review" : "match", reasons };
}

/**
 * Match one story. The whole headline is compared as well as its claims, because claim extraction misses many headlines.
 * Each fact-check is reported once, at its best match.
 */
export function matchStoryFactChecks(story: { title: string }, claims: Pick<AtomicClaim, "claimId" | "text">[], reviews: ClaimReviewRecord[], opts: { now?: Date } = {}): FactCheckMatch[] {
  const seen = new Set<string>();
  return matchFactChecks([...claims, { claimId: "headline", text: story.title }], reviews, opts).filter((m) => !seen.has(m.reviewId) && seen.add(m.reviewId));
}

/** Best fact-check per claim, closest first. */
export function matchFactChecks(claims: Pick<AtomicClaim, "claimId" | "text">[], reviews: ClaimReviewRecord[], opts: { now?: Date } = {}): FactCheckMatch[] {
  const now = (opts.now ?? new Date()).getTime();
  const prepared = latestClaimReviews(reviews).map((r) => ({ r, p: prepare(r.claimReviewed) }));
  const out: FactCheckMatch[] = [];
  for (const claim of claims) {
    const p = prepare(claim.text);
    let best: FactCheckMatch | null = null;
    for (const { r, p: rp } of prepared) {
      const c = compare(p, rp);
      if (!c.band) continue;
      const reasons = [...c.reasons];
      const age = r.reviewDate ? (now - Date.parse(r.reviewDate)) / 86_400_000 : Infinity;
      if (age > FACT_CHECK_REVIEW_MAX_AGE_DAYS) reasons.push(r.reviewDate ? "the fact-check is over a year old" : "the fact-check has no date");
      const candidate: FactCheckMatch = {
        version: FACT_CHECK_MATCH_VERSION,
        claimId: claim.claimId,
        claimText: claim.text,
        reviewId: r.reviewId,
        claimReviewed: r.claimReviewed,
        verdict: r.normalizedVerdict,
        originalRating: r.originalRating,
        sourceName: r.sourceName,
        url: r.url,
        reviewDate: r.reviewDate,
        similarity: c.similarity,
        band: reasons.length ? "review" : "match",
        reasons,
      };
      if (!best || (candidate.band === "match" && best.band !== "match") || (candidate.band === best.band && candidate.similarity > best.similarity)) best = candidate;
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => Number(b.band === "match") - Number(a.band === "match") || b.similarity - a.similarity || a.claimId.localeCompare(b.claimId));
}
