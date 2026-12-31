import {
  ABSURDITY_CUES,
  ESTABLISHMENT_CUES,
  FANDOM_CUES,
  LEFT_CUES,
  POSITIVITY_CUES,
  RELATABILITY_CUES,
  RIGHT_CUES,
  RISK_RULES,
  RUBRIC_VERSION,
  MEMEABILITY_WEIGHTS,
  MEMEABILITY_RISK_BLOCK_SCORE,
  MEMEABILITY_RISK_DEMOTE_SCORE,
  MEMEABILITY_RISK_DEMOTION,
  MEMEABILITY_CALIBRATION,
  MEMEABILITY_REVIEW_RISK_CAP,
  VIOLENCE_RISK_CEILING,
  assessViolence,
  SENSATIONALISM_CUES,
  TOPIC_HALF_LIVES_HOURS,
  assessHeadlineGaming,
  biasSeedFor,
  undisguise,
  findPersonalNames,
  headlineTemplatePattern,
  type Cue,
  type ScoreObject,
  type ScoreSignal,
  type Story,
} from "@biaslens/shared";
import { clamp, round2, sha256Hex } from "./hash";
import { computeEmotions } from "./emotions";
import { classifyTopics } from "./topics";
import { computeLeanAxes } from "./leanAxes";
import { buildScoreUncertainty } from "./uncertainty";
import { computeCheckWorthiness } from "./checkWorthiness";
import { extractNumericClaims } from "./numericClaims";
import { computeControversy } from "./controversy";
import { maskAttributed } from "./claims";

export interface ScoreInput {
  title: string;
  excerpt?: string | null;
  sourceId: string;
  sourceName?: string;
  publishedAt?: string | null;
  fetchedAt?: string | null;
  updatedAt?: string | null;
  topics?: string[];
  clusterSpread?: number;
  distinctSources?: number;
  /** Detected/declared language and confidence flags (PRJ-5694). */
  language?: string;
  languageLowConfidence?: boolean;
  /** Satire gets no lean: its words are a joke about a position, not the position (PRJ-5741). */
  satire?: boolean;
}

interface MatchedCue {
  cue: Cue;
  where: "headline" | "excerpt";
}

function textParts(input: { title: string; excerpt?: string | null }): { headline: string; excerpt: string; all: string } {
  const headline = input.title.toLowerCase();
  const excerpt = (input.excerpt ?? "").toLowerCase();
  return { headline, excerpt, all: `${headline} ${excerpt}` };
}

/** Compiled term patterns: rankings rescore thousands of headlines per request, so never rebuild these per call. */
const termPatterns = new Map<string, RegExp>();

function matchesCue(hay: string, term: string, plural = false): boolean {
  const t = term.toLowerCase();
  if (!t) return false;
  if (!/^[a-z0-9 ]+$/.test(t)) return hay.includes(t);
  // Cheap reject before the word-boundary regex.
  if (!hay.includes(t.split(" ", 1)[0])) return false;
  const key = plural ? `${t}+s` : t;
  let re = termPatterns.get(key);
  if (!re) {
    re = new RegExp(`(^|[^a-z0-9])${t.replace(/\s+/g, "\\s+")}${plural ? "s?" : ""}($|[^a-z0-9])`, "i");
    termPatterns.set(key, re);
  }
  return re.test(hay);
}

function matchCues(input: { title: string; excerpt?: string | null }, cues: Cue[], plural = false): MatchedCue[] {
  const parts = textParts(input);
  const hits: MatchedCue[] = [];
  for (const cue of cues) {
    if (matchesCue(parts.headline, cue.term, plural)) hits.push({ cue, where: "headline" });
    else if (parts.excerpt && matchesCue(parts.excerpt, cue.term, plural)) hits.push({ cue, where: "excerpt" });
  }
  return hits;
}

export { classifyTopics } from "./topics";

/** Everything that depends on nothing but the words. */
export interface TextScores {
  cues: DerivedCueScores;
  risk: ReturnType<typeof assessRisk>;
  sensational: MatchedCue[];
  lean: { attributed: ScoreSignal[]; matched: MatchedCue[] };
  axes: ReturnType<typeof computeLeanAxes>;
  numericClaims: ReturnType<typeof extractNumericClaims>;
  gaming: { score: number; reason: string };
  /** The headline with names and numbers blanked, or "" when too little is left to compare. */
  template: string;
}

const TEXT_CACHE_MAX = 6000;
const textCache = new Map<string, TextScores>();

/** Kept per isolate, so outlets running the same headline share one result and rankings do not repeat the work. */
export function textScores(title: string, excerpt?: string | null): TextScores {
  const key = `${title}\u0000${excerpt ?? ""}`;
  const hit = textCache.get(key);
  if (hit) return hit;
  // Scored as a person would read it, so hidden or lookalike letters cannot dodge the risk check (PRJ-5835).
  title = undisguise(title);
  excerpt = excerpt && undisguise(excerpt);
  const value: TextScores = {
    cues: computeCueScores(title, excerpt),
    risk: assessRisk(title, excerpt),
    get sensational() { return keep(this, "sensational", matchCues({ title, excerpt }, SENSATIONALISM_CUES)); },
    get lean() { return keep(this, "lean", matchLeanCues({ title, excerpt })); },
    get axes() { return keep(this, "axes", computeLeanAxes(title, excerpt)); },
    get template() {
      const t = headlineTemplatePattern(title);
      return keep(this, "template", t.split(" ").filter((w) => /^\p{L}/u.test(w)).length >= 3 ? t : "");
    },
    get gaming() {
      const g = assessHeadlineGaming({ headline: title, excerpt });
      return keep(this, "gaming", { score: g.score, reason: [...g.keywordStuffing.reasons, ...g.outrageBait.reasons].slice(0, 2).join("; ") });
    },
    get numericClaims() { return keep(this, "numericClaims", extractNumericClaims(title, excerpt)); },
  };
  if (textCache.size >= TEXT_CACHE_MAX) textCache.delete(textCache.keys().next().value as string);
  textCache.set(key, value);
  return value;
}

/** Works a value out on first use. Rankings never need the lean parts. */
function keep<T>(target: object, name: string, value: T): T {
  Object.defineProperty(target, name, { value });
  return value;
}

/** Quoted or attributed words are the speaker's framing, not the outlet's (PRJ-5652). They are listed with no weight. */
function matchLeanCues(input: { title: string; excerpt?: string | null }): TextScores["lean"] {
  const own = { title: maskAttributed(input.title), excerpt: input.excerpt ? maskAttributed(input.excerpt) : input.excerpt };
  const attributed: ScoreSignal[] = [];
  for (const c of matchCues(input, [...LEFT_CUES, ...RIGHT_CUES, ...ESTABLISHMENT_CUES])) {
    if (!matchCues(own, [c.cue]).length) attributed.push({ type: "attributed_cue", term: c.cue.term, direction: 0, weight: 0, evidence: `${c.where}: quoted or attributed, not counted` });
  }
  const directed = (cues: Cue[], direction: (cue: Cue) => Cue["direction"]) => matchCues(own, cues).map((m) => ({ cue: { ...m.cue, direction: direction(m.cue) }, where: m.where }));
  const matched = [...directed(LEFT_CUES, () => -1), ...directed(RIGHT_CUES, () => 1), ...directed(ESTABLISHMENT_CUES, (c) => c.direction).filter((m) => m.cue.direction)];
  return { attributed, matched };
}

export interface DerivedCueScores {
  absurdity: number;
  relatability: number;
  fandom: number;
  positivity: number;
  sensationalism: number;
  captionability: number;
}

export function computeCueScores(title: string, excerpt?: string | null): DerivedCueScores {
  const input = { title, excerpt };
  // The meme is made from the headline, so a cue that only appears in the excerpt counts for less.
  const sumWeights = (cues: Cue[]) => matchCues(input, cues, true).reduce((a, m) => a + m.cue.weight * (m.where === "headline" ? 1 : 0.6), 0);
  const absurdity = clamp(Math.round(5 + sumWeights(ABSURDITY_CUES) * 45), 0, 100);
  const relatability = clamp(Math.round(10 + sumWeights(RELATABILITY_CUES) * 40), 10, 100);
  const fandom = clamp(Math.round(sumWeights(FANDOM_CUES) * 60), 0, 100);
  const positivity = clamp(Math.round(sumWeights(POSITIVITY_CUES) * 60), 0, 100);
  const sensHits = matchCues(input, SENSATIONALISM_CUES);
  const sensSum = sensHits.reduce((a, m) => a + m.cue.weight, 0);
  const allText = `${title} ${excerpt ?? ""}`;
  const exclam = (allText.match(/!/g) ?? []).length;
  const quest = (allText.match(/\?/g) ?? []).length;
  const capsWords = (allText.match(/\b[A-Z]{3,}\b/g) ?? []).length;
  const sensationalism = clamp(Math.round(8 + sensSum * 55 + Math.min(2, exclam) * 6 + Math.min(2, quest) * 4 + Math.min(3, capsWords) * 5), 0, 100);
  const len = title.length;
  const captionability = clamp(
    Math.round(
      40 +
        (len <= 90 ? 20 : 0) +
        (len <= 60 ? 10 : 0) +
        (/[?]/.test(title) ? 10 : 0) +
        (/["'“”]/.test(title) ? 8 : 0) +
        (findPersonalNames(title).length === 0 ? 7 : 0),
    ),
    0,
    100,
  );
  return { absurdity, relatability, fandom, positivity, sensationalism, captionability };
}

export function computeFreshness(
  publishedAt: string | null | undefined,
  fetchedAt: string | null | undefined,
  topics: string[] | undefined,
  now: Date,
): { score: number; confidence: number; ageHours: number | null; halfLife: number; signal: ScoreSignal } {
  let halfLife = TOPIC_HALF_LIVES_HOURS.default;
  for (const t of topics ?? []) {
    if (TOPIC_HALF_LIVES_HOURS[t]) {
      halfLife = TOPIC_HALF_LIVES_HOURS[t];
      break;
    }
  }
  const publishedMs = publishedAt ? Date.parse(publishedAt) : NaN;
  const fetchedMs = fetchedAt ? Date.parse(fetchedAt) : NaN;
  const baseMs = Number.isFinite(publishedMs) ? publishedMs : Number.isFinite(fetchedMs) ? fetchedMs : NaN;
  if (!Number.isFinite(baseMs)) {
    return {
      score: 25,
      confidence: 0.3,
      ageHours: null,
      halfLife,
      signal: { type: "age_hours", value: -1, halfLife, evidence: "missing timestamp" },
    };
  }
  const ageHours = Math.max(0, (now.getTime() - baseMs) / 3600_000);
  let score = clamp(Math.round(100 * Math.pow(0.5, ageHours / halfLife)), 0, 100);
  const hasPublished = Number.isFinite(publishedMs);
  if (!hasPublished) {
    // Missing published timestamp: fall back to fetchedAt but cap freshness & lower confidence.
    score = Math.min(score, 50);
  }
  return {
    score,
    confidence: hasPublished ? 0.9 : 0.3,
    ageHours: round2(ageHours),
    halfLife,
    signal: { type: "age_hours", value: round2(ageHours), halfLife, evidence: hasPublished ? undefined : "missing published_at (using fetched_at)" },
  };
}

export const FRESHNESS_BREAKDOWN_VERSION = "freshness-v1";

function halfLifeForTopics(topics: string[] | undefined): { halfLife: number; topic: string } {
  for (const t of topics ?? []) {
    if (TOPIC_HALF_LIVES_HOURS[t]) return { halfLife: TOPIC_HALF_LIVES_HOURS[t], topic: t };
  }
  return { halfLife: TOPIC_HALF_LIVES_HOURS.default, topic: "default" };
}

type FreshnessPart = { at: string | null; ageHours: number | null; halfLifeHours: number; score: number; decay: string };

function decayPart(anchor: string | null | undefined, halfLifeHours: number, now: Date, cap?: number): FreshnessPart {
  const ms = anchor ? Date.parse(anchor) : NaN;
  if (!Number.isFinite(ms)) {
    return { at: null, ageHours: null, halfLifeHours, score: 25, decay: "exponential_half_life (missing timestamp fallback)" };
  }
  const ageHours = Math.max(0, (now.getTime() - ms) / 3600_000);
  let score = clamp(Math.round(100 * Math.pow(0.5, ageHours / halfLifeHours)), 0, 100);
  if (cap !== undefined) score = Math.min(score, cap);
  return {
    at: new Date(ms).toISOString(),
    ageHours: round2(ageHours),
    halfLifeHours,
    score,
    decay: "exponential_half_life",
  };
}

/**
 * Separate freshness of the underlying event, the article update and the meme angle (PRJ-5785).
 * Event decays at the topic half-life; article updates decay slower (×1.5, min 24h);
 * meme angle decays faster (×0.5, min 2h) and resets on resurfacing (updatedAt ≥6h after publish).
 */
export function computeFreshnessBreakdown(
  publishedAt: string | null | undefined,
  fetchedAt: string | null | undefined,
  updatedAt: string | null | undefined,
  topics: string[] | undefined,
  now: Date,
) {
  const { halfLife, topic } = halfLifeForTopics(topics);
  const publishedMs = publishedAt ? Date.parse(publishedAt) : NaN;
  const eventAnchor = publishedAt ?? fetchedAt ?? null;
  const event = decayPart(eventAnchor, halfLife, now, Number.isFinite(publishedMs) ? undefined : 50);
  const article = decayPart(updatedAt ?? publishedAt ?? fetchedAt ?? null, Math.max(24, halfLife * 1.5), now);
  const memeHalfLife = Math.max(2, Math.round(halfLife * 0.5));
  const updatedMs = updatedAt ? Date.parse(updatedAt) : NaN;
  const resurfaced = Number.isFinite(publishedMs) && Number.isFinite(updatedMs) && updatedMs - publishedMs >= 6 * 3600_000;
  const memeAnchor = resurfaced ? (updatedAt ?? eventAnchor) : eventAnchor;
  const meme = decayPart(memeAnchor, memeHalfLife, now);
  return {
    version: FRESHNESS_BREAKDOWN_VERSION,
    topic,
    halfLifeHours: halfLife,
    event,
    article,
    memeAngle: { ...meme, resurfaced },
  };
}

export function computeRisk(title: string, excerpt?: string | null): { score: number; confidence: number; flags: ScoreSignal[] } {
  const { score, confidence, flags } = assessRisk(title, excerpt);
  return { score, confidence, flags };
}

/** Full risk assessment, including what the score would be with violence set aside. */
export function assessRisk(title: string, excerpt?: string | null): { score: number; confidence: number; flags: ScoreSignal[]; nonViolenceScore: number } {
  title = undisguise(title);
  excerpt = excerpt && undisguise(excerpt);
  const hay = `${title} ${excerpt ?? ""}`.toLowerCase();
  const flags: ScoreSignal[] = [];
  let total = 0;
  let softTotal = 0;
  const cats = new Set<string>();
  const violence = assessViolence(title, excerpt);
  if (violence.score > 0) {
    cats.add("violence");
    for (const m of violence.matches) flags.push({ type: "violence", term: m.term, weight: round2(violence.score / 100), evidence: m.tier });
  }
  let hardBlock = false;
  for (const rule of RISK_RULES) {
    let matched = false;
    for (const term of rule.terms) {
      if (matchesCue(hay, term)) {
        matched = true;
        flags.push({ type: rule.category, term, weight: rule.weight / 100 });
      }
    }
    const found = matched ? null : rule.pattern?.exec(hay);
    if (found) {
      matched = true;
      flags.push({ type: rule.category, term: found[0].length > 40 ? "epstein" : found[0], weight: rule.weight / 100 });
    }
    if (matched) {
      cats.add(rule.category);
      if (rule.soft) softTotal += rule.weight;
      else total += rule.weight;
      if (rule.hardBlock) hardBlock = true;
    }
  }
  const base = clamp(Math.round(total), 0, 100);
  // Soft concerns call for care, not removal, so they cannot carry a story over the hard block.
  const nonViolence = Math.max(base, Math.min(VIOLENCE_RISK_CEILING, Math.round(total + softTotal)));
  let score = nonViolence;
  if (violence.score > 0) {
    // Violence sets the floor and other concerns add to it, but only non-violence rules may cross the 85 hard block:
    // wars and crime are news the reader must still show, they are just never meme material.
    score = Math.max(score, Math.min(VIOLENCE_RISK_CEILING, Math.round(violence.score + (total + softTotal) * 0.4)));
  }
  const nonViolenceScore = hardBlock ? Math.max(nonViolence, 90) : nonViolence;
  if (hardBlock) score = Math.max(score, 90);
  const confidence = Number(cats.size === 0 ? 0.7 : clamp(0.55 + 0.08 * cats.size, 0.55, 0.95));
  return { score, confidence: round2(confidence), flags, nonViolenceScore };
}

/**
 * What a lean number rests on. "words": something in the headlines or excerpts points left or right. "outlet": only our
 * estimate of the outlet. "none": nothing was found, so a 0 does not mean centre.
 */
export function leanBasis(stories: readonly Pick<Story, "scores">[]): "words" | "outlet" | "none" {
  const signals = stories.flatMap((s) => s.scores?.bias.signals ?? []).filter((x) => x.direction);
  return signals.some((x) => x.type !== "outlet_prior") ? "words" : signals.length ? "outlet" : "none";
}

/** The lean score only when the wording itself points somewhere. Null means nothing was found, not centre. */
export const wordingScore = (s: Pick<Story, "scores">): number | null => (leanBasis([s]) === "words" ? s.scores!.bias.score : null);

export function computeBias(
  input: { title: string; excerpt?: string | null; sourceId: string; sourceName?: string; language?: string; languageLowConfidence?: boolean; satire?: boolean },
): { score: number; confidence: number; label: string; signals: ScoreSignal[]; axes: ReturnType<typeof computeLeanAxes> } {
  const signals: ScoreSignal[] = [];
  if (input.satire) {
    return {
      score: 0,
      confidence: 0.15,
      label: "Lean estimate",
      signals: [{ type: "satire_gate", direction: 0, weight: 0, evidence: "satire: its wording is not read as a political position" }],
      axes: computeLeanAxes(input.title, input.excerpt, { satire: true }),
    };
  }
  const { axes } = textScores(input.title, input.excerpt);
  // Route downstream cue model by language (PRJ-5694): English cue lexicons are not valid for other languages.
  const lang = (input.language ?? "en").toLowerCase();
  if (lang !== "en" && !lang.startsWith("en-") && lang !== "und") {
    return {
      score: 0,
      confidence: 0.15,
      label: "Lean estimate",
      signals: [{ type: "language_gate", direction: 0, weight: 0, evidence: `language ${lang}: English framing cue model skipped` }],
      axes,
    };
  }
  if (input.languageLowConfidence) {
    signals.push({ type: "language_low_confidence", direction: 0, weight: 0, evidence: "low-confidence language detection; score is flagged" });
  }
  const { attributed, matched } = textScores(input.title, input.excerpt).lean;
  signals.push(...attributed);
  let cueNet = 0;
  let cueStrength = 0;
  for (const m of matched) {
    const dir = m.cue.direction ?? 1;
    cueNet += dir * m.cue.weight;
    cueStrength += m.cue.weight;
    signals.push({
      type: m.cue.term && /establish|elite|bubble|brussels|watchdog|experts/i.test(m.cue.term) ? "establishment_cue" : "partisan_cue",
      term: m.cue.term,
      direction: dir,
      weight: m.cue.weight,
      evidence: m.where,
    });
  }
  cueNet = clamp(cueNet, -1, 1);
  cueStrength = clamp(cueStrength, 0, 1);
  const prior = biasSeedFor(input.sourceId, input.sourceName);
  if (prior.confidence > 0) {
    signals.unshift({
      type: "outlet_prior",
      direction: Math.sign(prior.score),
      weight: prior.confidence,
      evidence: "seeded estimate (legacy table)",
    });
  }
  const priorNet = (prior.score / 100) * 0.25;
  const raw = clamp(cueNet * 0.75 + priorNet * (1 - cueStrength), -1, 1);
  const score = clamp(Math.round(raw * 100), -100, 100);
  const confidence = round2(clamp(0.2 + cueStrength * 0.65 + (prior.confidence > 0 ? 0.08 : 0), 0.2, 0.9));
  return { score, confidence, label: "Lean estimate", signals, axes };
}

/** Risk categories that mean the claim itself is shaky: sensational wording must not raise their meme score (PRJ-5753). */
const UNCERTAINTY_FLAGS = new Set(["defamation_legal", "election_integrity", "health_misinfo", "prompt_injection"]);

/** Memeability (memeability-v2) from cue scores, framing contrast and risk. Shared by ingestion and read-time refresh. */
export function computeMemeability(input: {
  cues: DerivedCueScores;
  risk: { score: number; flags: ScoreSignal[] };
  clusterSpread?: number;
  distinctSources?: number;
}): { score: number; signals: ScoreSignal[]; contrastScore: number; factualUncertaintyHigh: boolean } {
  const { cues, risk } = input;
  const contrastScore = clamp(Math.round((input.clusterSpread ?? 25) * 3), 0, 100);
  const factualUncertaintyHigh = risk.flags.some((f) => UNCERTAINTY_FLAGS.has(f.type));
  const rawSens = MEMEABILITY_WEIGHTS.sensationalism * cues.sensationalism;
  const sens = factualUncertaintyHigh ? Math.min(rawSens, 3) : rawSens;
  // Contrast needs at least two outlets; the neutral default only fills in the weighted mean when spread is unknown.
  const contrastHook = (input.distinctSources ?? 1) >= 2 && input.clusterSpread !== undefined ? contrastScore * 0.35 : 0;
  const weightedMean =
    MEMEABILITY_WEIGHTS.absurdity * cues.absurdity +
    MEMEABILITY_WEIGHTS.framingContrast * (input.clusterSpread === undefined ? 0 : contrastScore) +
    MEMEABILITY_WEIGHTS.relatability * cues.relatability +
    MEMEABILITY_WEIGHTS.captionability * cues.captionability +
    sens;
  const strongestHook = Math.max(cues.absurdity, cues.relatability * 0.8, cues.fandom * 0.7, cues.positivity * 0.6, contrastHook);
  let score = calibrateMemeability(weightedMean, strongestHook);
  if (risk.score >= MEMEABILITY_RISK_BLOCK_SCORE) score = 0;
  else if (risk.score >= MEMEABILITY_RISK_DEMOTE_SCORE) score = Math.min(MEMEABILITY_REVIEW_RISK_CAP, Math.round(score * MEMEABILITY_RISK_DEMOTION));
  const signals: ScoreSignal[] = [];
  if (cues.absurdity >= 40) signals.push({ type: "absurdity", value: cues.absurdity });
  if (contrastScore >= 40) signals.push({ type: "framing_contrast", value: contrastScore });
  if (cues.relatability >= 40) signals.push({ type: "relatability", value: cues.relatability });
  if (cues.captionability >= 60) signals.push({ type: "captionability", value: cues.captionability });
  if (factualUncertaintyHigh && rawSens > 3) signals.push({ type: "sensationalism_capped_uncertainty", value: Math.round(sens) });
  return { score, signals, contrastScore, factualUncertaintyHigh };
}

export function scoreStory(input: ScoreInput, now: Date = new Date()): ScoreObject {
  const topics = input.topics?.length ? input.topics : classifyTopics(`${input.title} ${input.excerpt ?? ""}`);
  const text = textScores(input.title, input.excerpt);
  const derived = text.cues;
  const bias = computeBias(input);
  if (input.languageLowConfidence) {
    bias.confidence = round2(Math.min(bias.confidence, 0.3));
    if (!bias.signals.some((s) => s.type === "language_low_confidence")) {
      bias.signals.push({ type: "language_low_confidence", direction: 0, weight: 0, evidence: "low-confidence language detection; score is flagged" });
    }
  }
  const risk = { score: text.risk.score, confidence: text.risk.confidence, flags: text.risk.flags };
  const freshness = computeFreshness(input.publishedAt, input.fetchedAt, topics, now);

  const sensHits = text.sensational;
  const sensSignals: ScoreSignal[] = sensHits.map((m) => ({ type: "sensational_cue", term: m.cue.term, weight: m.cue.weight, evidence: m.where }));
  const sensConfidence = round2(clamp(0.4 + 0.08 * sensHits.length, 0.4, 0.9));

  const distinctSources = Math.max(1, input.distinctSources ?? 1);
  const memeResult = computeMemeability({ cues: derived, risk, clusterSpread: input.clusterSpread, distinctSources });
  const { score: meme, signals: memeSignals, factualUncertaintyHigh } = memeResult;
  const memeConfidence = round2(clamp(0.35 + (derived.absurdity >= 40 ? 0.15 : 0) + (input.clusterSpread !== undefined ? 0.1 : 0) + (derived.captionability >= 60 ? 0.1 : 0), 0.35, 0.85));

  // Single-source unverified claims are penalised in virality ranking (PRJ-5788); multi-source pickup keeps the boost.
  const singleSourcePenalty = distinctSources <= 1 ? 8 : 0;
  const virality = computeViralityScore({ distinctSources, freshness: freshness.score, sensationalism: derived.sensationalism, memeability: meme });
  const viralitySignals: ScoreSignal[] = [
    { type: "distinct_sources", value: distinctSources },
    { type: "freshness_component", value: freshness.score },
  ];
  if (singleSourcePenalty > 0) viralitySignals.push({ type: "single_source_penalty", value: singleSourcePenalty, evidence: "only one outlet has picked this up; unverified single-source claim" });
  if (sensHits.length) viralitySignals.push({ type: "sensationalism_component", value: derived.sensationalism });
  const viralityConfidence = round2(clamp(0.5 + (distinctSources > 1 ? 0.1 : 0) + (sensHits.length ? 0.08 : 0), 0.5, 0.8));

  const inputsHash = sha256Hex(
    [RUBRIC_VERSION, input.title, input.excerpt ?? "", input.sourceId, input.publishedAt ?? "", topics.join(","), String(input.clusterSpread ?? ""), String(distinctSources), ...(input.satire ? ["satire"] : [])].join("|"),
  );

  return {
    rubricVersion: RUBRIC_VERSION,
    computedAt: now.toISOString(),
    inputsHash,
    bias,
    virality: { score: virality, confidence: viralityConfidence, signals: viralitySignals },
    memeability: { score: meme, confidence: memeConfidence, signals: memeSignals },
    freshness: { score: freshness.score, confidence: freshness.confidence, signals: [freshness.signal] },
    sensationalism: { score: derived.sensationalism, confidence: sensConfidence, signals: sensSignals },
    risk,
    emotions: computeEmotions(input.title, input.excerpt, { factualUncertaintyHigh }),
    freshnessBreakdown: computeFreshnessBreakdown(input.publishedAt, input.fetchedAt, input.updatedAt, topics, now),
    uncertainty: buildScoreUncertainty({
      bias: { score: bias.score, confidence: bias.confidence },
      virality: { score: virality, confidence: viralityConfidence },
      memeability: { score: meme, confidence: memeConfidence },
      freshness: { score: freshness.score, confidence: freshness.confidence },
      risk: { score: risk.score, confidence: risk.confidence },
    }),
    controversy: computeControversy({
      title: input.title,
      excerpt: input.excerpt,
      riskScore: risk.score,
      riskFlags: risk.flags.map((f) => f.type),
    }),
    checkWorthiness: computeCheckWorthiness({
      title: input.title,
      excerpt: input.excerpt,
      riskFlags: risk.flags.map((f) => f.type),
      virality,
      freshness: freshness.score,
      topics,
      numericClaims: text.numericClaims,
      publishedAt: input.publishedAt ?? null,
      now,
    }),
  };
}

/** Blend the weighted mean with the strongest hook, then stretch onto the calibrated 0-100 range (memeability-v2). */
export function calibrateMemeability(weightedMean: number, strongestHook: number): number {
  const c = MEMEABILITY_CALIBRATION;
  const raw = clamp(weightedMean * c.baseShare + Math.max(0, strongestHook - c.hookFloor) * c.hookShare, 0, 100);
  for (let i = 1; i < c.curve.length; i++) {
    const [x0, y0] = c.curve[i - 1];
    const [x1, y1] = c.curve[i];
    if (raw <= x1) return Math.round(y0 + ((raw - x0) / (x1 - x0)) * (y1 - y0));
  }
  return 100;
}

/**
 * Pickup signal with diminishing returns: the old linear bonus hit 100 at five outlets, so every big story tied on
 * virality and presets could not tell them apart.
 */
export function computeViralityScore(input: { distinctSources: number; freshness: number; sensationalism: number; memeability: number }): number {
  const sources = Math.max(1, input.distinctSources);
  const penalty = sources <= 1 ? 8 : 0;
  return clamp(Math.round(20 + 18 * Math.log2(sources) + 0.2 * input.freshness + 0.12 * input.sensationalism + 0.08 * input.memeability - penalty), 0, 100);
}

export function ensureStoryScores(story: Story, now: Date = new Date()): ScoreObject {
  if (story.scores) return story.scores;
  return scoreStory(
    {
      title: story.title,
      excerpt: story.excerpt,
      sourceId: story.sourceId,
      publishedAt: story.publishedAt,
      fetchedAt: story.fetchedAt,
      updatedAt: story.updatedAt,
      topics: story.topics,
      satire: story.satire?.isSatire,
    },
    now,
  );
}
