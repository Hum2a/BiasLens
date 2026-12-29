/**
 * Misinformation risk, kept apart from bias (PRJ-5672).
 *
 * It asks how well a story is verified, never which side it favours: nothing here reads a bias score, lean axis or
 * framing cue. It is a prompt to check, not a finding that a story is false.
 */
import { assessFringeClaim, type AtomicClaim, type Story } from "@biaslens/shared";
import type { FactCheckMatch } from "./factCheckMatch";
import { round2 } from "./hash";

export const MISINFORMATION_RISK_VERSION = "misinfo-risk-v1";

export interface RiskContribution {
  feature: "corroboration" | "fact_check" | "correction" | "source_reliability" | "fringe_claim" | "unproven_allegation" | "satire";
  points: number;
  explanation: string;
}

export interface MisinformationRisk {
  version: string;
  score: number;
  band: "low" | "elevated" | "high";
  /** How much there was to go on. Low when no fact-checks are loaded. */
  confidence: number;
  /** These add up to the score, before it is held to 0-100. */
  contributions: RiskContribution[];
  factChecksCompared: number;
  provenance: { version: string; rule: string; computedAt: string };
}

const DEBUNK = /\b(?:fact[- ]?check(?:s|ed|ing)?|debunk(?:s|ed|ing)?|false claims?|hoax|myths?|conspiracy theor(?:y|ies)|misinformation|disinformation|no evidence)\b/i;
const VERDICT_POINTS: Partial<Record<FactCheckMatch["verdict"], number>> = { false: 60, retracted: 60, missing_context: 35, disputed: 35, unverified: 20, corrected: 15, supported: -15 };

export function computeMisinformationRisk(input: {
  story: Pick<Story, "title" | "excerpt" | "satire">;
  claims: Pick<AtomicClaim, "claimId" | "text" | "attribution">[];
  independentOrigins: number;
  reliabilityTier: 1 | 2 | 3 | 4 | 5 | null;
  factCheckMatches: FactCheckMatch[];
  factChecksCompared: number;
  corrections?: { type: "correction" | "retraction" }[];
  now?: Date;
}): MisinformationRisk {
  const text = `${input.story.title} ${input.story.excerpt ?? ""}`;
  const debunking = DEBUNK.test(text);
  const out: RiskContribution[] = [];
  const add = (feature: RiskContribution["feature"], points: number, explanation: string) => { if (points) out.push({ feature, points, explanation }); };

  if (input.story.satire?.isSatire) add("satire", 35, "Satire, which can be mistaken for news once shared without its source.");
  if (input.independentOrigins <= 1) add("corroboration", 20, "Only one independent source has reported this.");
  else if (input.independentOrigins === 2) add("corroboration", 8, "Two independent sources have reported this.");

  // Borderline matches wait for a person, so only confirmed ones count. The worst verdict wins.
  const matched = input.factCheckMatches.filter((m) => m.band === "match").sort((a, b) => (VERDICT_POINTS[b.verdict] ?? 0) - (VERDICT_POINTS[a.verdict] ?? 0))[0];
  if (matched) {
    const points = VERDICT_POINTS[matched.verdict] ?? 0;
    if (points > 0 && debunking) add("fact_check", 5, `Covers a claim ${matched.sourceName} rated "${matched.originalRating}", and appears to be debunking it.`);
    else add("fact_check", points, `${matched.sourceName} rated a matching claim "${matched.originalRating}".`);
  }
  const corrections = input.corrections ?? [];
  if (corrections.some((c) => c.type === "retraction")) add("correction", 60, "The publisher has retracted this story.");
  else if (corrections.length) add("correction", 15, "The publisher has corrected this story.");

  const tier = input.reliabilityTier;
  if (tier === null) add("source_reliability", 10, "The source has no reliability tier.");
  else if (tier >= 3) add("source_reliability", { 3: 5, 4: 12, 5: 20 }[tier as 3 | 4 | 5], `The source is in reliability tier ${tier} of 5.`);

  if (assessFringeClaim({ claimId: "story", text, isDebunkingContent: debunking }).deprioritise) add("fringe_claim", 40, "Contains wording from known conspiracy claims.");
  if (input.claims.length && input.claims.every((c) => c.attribution.type === "allegation")) add("unproven_allegation", 10, "Everything it claims is an allegation.");

  const score = Math.max(0, Math.min(100, out.reduce((s, c) => s + c.points, 0)));
  const confidence = round2(0.4 + (input.claims.length ? 0.15 : 0) + (input.factChecksCompared ? 0.15 : 0) + (matched ? 0.2 : 0) + (tier !== null ? 0.05 : 0));
  return {
    version: MISINFORMATION_RISK_VERSION,
    score,
    band: score >= 60 ? "high" : score >= 30 ? "elevated" : "low",
    confidence,
    contributions: out.sort((a, b) => Math.abs(b.points) - Math.abs(a.points)),
    factChecksCompared: input.factChecksCompared,
    provenance: { version: MISINFORMATION_RISK_VERSION, rule: "sum of verification signals; no bias, lean or framing input", computedAt: (input.now ?? new Date()).toISOString() },
  };
}
