/** Gaming detection: keyword stuffing, outrage bait and synthetic headline flooding (PRJ-5833). */
import { ABSURDITY_CUES, FANDOM_CUES, POSITIVITY_CUES, RELATABILITY_CUES, SENSATIONALISM_CUES } from "./rubrics";
import { undisguise } from "./disguisedText";
import { HEADLINE_STOPWORDS, computeHeadlineStyle, contentTokens, tokenizeHeadline } from "./headlineStyle";

export const GAMING_DETECTION_VERSION = "gaming-detection-v2";
/** From here up a headline is ranked lower and not offered as a pick. One real headline in 2,107 reached it before v2, and none does now. */
export const GAMING_DEMOTE_THRESHOLD = 45;
export const GAMING_DEMOTE_MULTIPLIER = 0.5;
/** Headlines one outlet may rank at full strength when they only swap names or numbers in the same sentence. */
export const GAMING_TEMPLATE_KEEP = 2;
export const GAMING_REVIEW_THRESHOLD = 30;
export const GAMING_HIGH_THRESHOLD = 60;
export const GAMING_FLOOD_MIN_SIMILAR = 3;
export const GAMING_FLOOD_WINDOW_HOURS = 24;

export type GamingBand = "low" | "medium" | "high";
export type GamingRecommendation = "allow" | "review" | "review_or_demote";

export interface SignalAssessment {
  score: number;
  evidence: string[];
  reasons: string[];
}

export interface HeadlineGamingAssessment {
  version: string;
  headline: string;
  score: number;
  band: GamingBand;
  flags: string[];
  recommendation: GamingRecommendation;
  keywordStuffing: SignalAssessment & { repeatedTerms: string[]; repeatedTokenShare: number };
  outrageBait: SignalAssessment & { matchedTerms: string[]; clickbaitPhrases: string[] };
  metrics: {
    words: number;
    capsWords: string[];
    exclamationCount: number;
    charCount: number;
  };
  notes: string[];
}

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function unique<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

const CUE_WORDS = new Set([ABSURDITY_CUES, RELATABILITY_CUES, FANDOM_CUES, POSITIVITY_CUES, SENSATIONALISM_CUES].flat().map((c) => c.term.toLowerCase()).filter((t) => /^\p{L}+$/u.test(t)));

/** Words that raise the meme score, listed one after another instead of written as a sentence. */
function cueList(text: string): string[] {
  const words = text.toLowerCase().split(/\s+/).map((w) => w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")).filter(Boolean);
  const cue = (w: string) => CUE_WORDS.has(w) || CUE_WORDS.has(w.replace(/s$/, ""));
  let run: string[] = [];
  // "Rescued puppy reunited with family" and "Cat, dog and parrot rescued" are sentences, so three in a row is not enough.
  const least = /,/.test(text) ? 5 : 4;
  for (const w of words) {
    if (cue(w)) run.push(w);
    else if (run.length >= least) return run;
    else run = [];
  }
  if (run.length >= least) return run;
  const found = unique(words.filter(cue));
  const content = words.filter((w) => !HEADLINE_STOPWORDS.has(w));
  // A sentence has joining words such as "and" or "from". A list of words has hardly any.
  return found.length >= 4 && found.length / content.length >= 0.4 && content.length / words.length > 0.9 ? found : [];
}

/** A column name repeated after the last "|" is how some outlets sign their headlines, not stuffing. */
function withoutSignature(headline: string): string {
  const at = headline.lastIndexOf(" | ");
  const end = headline.slice(at + 3);
  return at > 0 && headline.slice(0, at).includes(end) ? headline.slice(0, at) : headline;
}

/** Assess a single headline for keyword stuffing and outrage-bait framing (explainable score 0..100). */
export function assessHeadlineGaming(input: { headline: string; excerpt?: string | null }): HeadlineGamingAssessment {
  const headline = typeof input.headline === "string" ? input.headline.trim() : "";
  const read = undisguise(withoutSignature(headline));
  const metrics = computeHeadlineStyle(read);
  const content = contentTokens(read);
  const counts = new Map<string, number>();
  for (const t of content) counts.set(t, (counts.get(t) ?? 0) + 1);
  const repeatedTerms = [...counts.entries()].filter(([t, n]) => n >= 2 && t.length >= 3).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
  const repeatedExtra = repeatedTerms.reduce((sum, t) => sum + ((counts.get(t) ?? 1) - 1), 0);

  // Keyword stuffing signals.
  let stuffScore = 0;
  const stuffReasons: string[] = [];
  const stuffEvidence: string[] = [];
  if (repeatedTerms.length > 0) {
    const add = Math.min(45, repeatedExtra * 15);
    stuffScore += add;
    stuffReasons.push(`repeated content terms (${repeatedTerms.join(", ")})`);
    stuffEvidence.push(...repeatedTerms);
  }
  if (metrics.repeatedTokenShare >= 0.3) { stuffScore += 15; stuffReasons.push(`repeated token share ${(metrics.repeatedTokenShare * 100).toFixed(0)}%`); }
  if (metrics.repeatedTokenShare >= 0.5) stuffScore += 15;
  if (metrics.allCapsWords.length >= 2 || metrics.capsWordRate >= 0.25) {
    stuffScore += 15;
    stuffReasons.push(`caps-heavy text (${metrics.allCapsWords.slice(0, 4).join(", ") || "high caps ratio"})`);
    stuffEvidence.push(...metrics.allCapsWords.slice(0, 4));
  }
  if (metrics.exclamationCount >= 2) { stuffScore += 10; stuffReasons.push(`${metrics.exclamationCount} exclamation marks`); }
  if (/[!?]{2,}/.test(headline) || /(.)\1{3,}/i.test(headline)) { stuffScore += 10; stuffReasons.push("repeated punctuation/characters"); }
  if (metrics.charCount > 180) { stuffScore += 10; stuffReasons.push(`overlong headline (${metrics.charCount} chars)`); }
  const listed = unique([...cueList(read), ...cueList(undisguise(input.excerpt ?? ""))]);
  if (listed.length) {
    stuffScore += 60;
    stuffReasons.push(`a list of words that raise the meme score (${listed.slice(0, 6).join(", ")})`);
    stuffEvidence.push(...listed.slice(0, 6));
  }
  const stuffingScore = clampScore(stuffScore);

  // Outrage-bait signals.
  let outrageScore = 0;
  const outrageReasons: string[] = [];
  const outrageEvidence: string[] = [];
  const outrageTerms = unique(metrics.outrageWords);
  if (outrageTerms.length > 0) {
    const add = Math.min(60, outrageTerms.length * 20);
    outrageScore += add;
    outrageReasons.push(`outrage/sensational terms (${outrageTerms.join(", ")})`);
    outrageEvidence.push(...outrageTerms);
  }
  const clickbait = unique(metrics.clickbaitPhrases);
  if (clickbait.length > 0) {
    outrageScore += Math.min(30, clickbait.length * 15);
    outrageReasons.push(`clickbait phrasing (${clickbait.join(", ")})`);
    outrageEvidence.push(...clickbait);
  }
  if (metrics.allCapsWords.length >= 1) {
    outrageScore += 10;
    outrageReasons.push(`all-caps emphasis (${metrics.allCapsWords.slice(0, 3).join(", ")})`);
    outrageEvidence.push(...metrics.allCapsWords.slice(0, 3));
  }
  if (metrics.exclamationCount >= 1) {
    outrageScore += metrics.exclamationCount >= 2 ? 12 : 7;
    outrageReasons.push(`${metrics.exclamationCount} exclamation mark(s)`);
  }
  if (metrics.question) { outrageScore += 5; outrageReasons.push("question framing"); }
  const outrageBaitScore = clampScore(outrageScore);

  // Combined score: strongest signal plus a small co-occurrence bonus when both are present.
  const both = stuffingScore >= 20 && outrageBaitScore >= 20 ? 10 : 0;
  const score = clampScore(Math.max(stuffingScore, outrageBaitScore) + both);
  const band: GamingBand = score >= GAMING_HIGH_THRESHOLD ? "high" : score >= GAMING_REVIEW_THRESHOLD ? "medium" : "low";
  const flags: string[] = [];
  if (stuffingScore >= GAMING_REVIEW_THRESHOLD) flags.push("keyword_stuffing");
  if (outrageBaitScore >= GAMING_REVIEW_THRESHOLD) flags.push("outrage_bait");
  if (both > 0) flags.push("combined_gaming_signals");
  if (band === "high") flags.push("high_gaming_risk");
  const recommendation: GamingRecommendation = band === "high" ? "review_or_demote" : band === "medium" ? "review" : "allow";
  return {
    version: GAMING_DETECTION_VERSION,
    headline,
    score,
    band,
    flags,
    recommendation,
    keywordStuffing: {
      score: stuffingScore,
      repeatedTerms,
      repeatedTokenShare: metrics.repeatedTokenShare,
      evidence: unique(stuffEvidence),
      reasons: stuffReasons,
    },
    outrageBait: {
      score: outrageBaitScore,
      matchedTerms: outrageTerms,
      clickbaitPhrases: clickbait,
      evidence: unique(outrageEvidence),
      reasons: outrageReasons,
    },
    metrics: { words: metrics.wordCount, capsWords: metrics.allCapsWords, exclamationCount: metrics.exclamationCount, charCount: metrics.charCount },
    notes: [
      "Explainable headline heuristic, not a verdict on intent or truth; scores require human review before enforcement.",
      "Generic lexicons live in packages/shared/src/headlineStyle.ts; no personal names are extracted or targeted.",
    ],
  };
}

export interface HeadlineItem {
  id: string;
  title: string;
  sourceId: string;
  publishedAt?: string | null;
}

/** Normalise a headline to a template pattern: entities -> @entity, numbers -> #, stopwords removed. */
export function headlineTemplatePattern(title: string): string {
  if (typeof title !== "string" || !title.trim()) return "";
  const rawTokens = title.trim().split(/\s+/);
  const out: string[] = [];
  for (const raw of rawTokens) {
    const cleaned = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!cleaned) continue;
    if (/^\d+(?:[.,]\d+)?%?$/.test(cleaned)) {
      out.push("#");
      continue;
    }
    // Capitalised tokens are treated as likely entity placeholders so swapped-entity templates collapse together.
    const isCapitalised = /^\p{Lu}/u.test(cleaned);
    const lower = cleaned.toLowerCase();
    if (isCapitalised && lower.length >= 2 && !HEADLINE_STOPWORDS.has(lower)) {
      out.push("@entity");
      continue;
    }
    const tokens = tokenizeHeadline(cleaned);
    for (const t of tokens) {
      if (HEADLINE_STOPWORDS.has(t) || t.length < 2) continue;
      out.push(/^\d+$/.test(t) ? "#" : t);
    }
  }
  // Collapse consecutive entity placeholders.
  return out.filter((t, i) => !(t === "@entity" && out[i - 1] === "@entity")).join(" ");
}

export interface FloodingGroup {
  pattern: string;
  count: number;
  uniqueSources: number;
  sourceIds: string[];
  itemIds: string[];
  examples: string[];
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  flagged: boolean;
  severity: "low" | "medium" | "high";
}

export interface SyntheticFloodingReport {
  version: string;
  windowHours: number;
  minSimilar: number;
  considered: number;
  patternCount: number;
  flaggedGroups: number;
  groups: FloodingGroup[];
  notes: string[];
}

/**
 * Detect synthetic headline flooding: repeated template patterns across multiple headlines
 * within a time window (e.g. same phrase with swapped entities/numbers). explainable groups only.
 */
export function detectSyntheticFlooding(
  items: HeadlineItem[],
  opts: { now?: Date; windowHours?: number; minSimilar?: number; maxGroups?: number } = {},
): SyntheticFloodingReport {
  const now = opts.now ?? new Date();
  const windowHours = Math.max(1, Math.min(168, Math.floor(opts.windowHours ?? GAMING_FLOOD_WINDOW_HOURS)));
  const minSimilar = Math.max(2, Math.min(50, Math.floor(opts.minSimilar ?? GAMING_FLOOD_MIN_SIMILAR)));
  const maxGroups = Math.max(1, Math.min(100, Math.floor(opts.maxGroups ?? 25)));
  const cutoffMs = now.getTime() - windowHours * 3600_000;
  const groupsMap = new Map<string, { items: HeadlineItem[] }>();
  let considered = 0;
  for (const item of items) {
    if (!item || typeof item.title !== "string" || !item.title.trim()) continue;
    if (item.publishedAt && Number.isFinite(Date.parse(item.publishedAt)) && Date.parse(item.publishedAt) < cutoffMs) continue;
    considered++;
    const pattern = headlineTemplatePattern(item.title);
    if (!pattern) continue;
    const g = groupsMap.get(pattern) ?? { items: [] };
    g.items.push(item);
    groupsMap.set(pattern, g);
  }
  const allGroups: FloodingGroup[] = [...groupsMap.entries()].map(([pattern, g]) => {
    const sourceIds = unique(g.items.map((i) => i.sourceId)).sort();
    const sortedTimes = g.items.map((i) => i.publishedAt).filter((t): t is string => Boolean(t && Number.isFinite(Date.parse(t)))).sort();
    const count = g.items.length;
    const uniqueSources = sourceIds.length;
    const flagged = count >= minSimilar;
    const severity: FloodingGroup["severity"] = !flagged ? "low" : count >= minSimilar * 3 && uniqueSources >= 2 ? "high" : count >= minSimilar * 2 || uniqueSources >= 3 ? "medium" : "low";
    return {
      pattern,
      count,
      uniqueSources,
      sourceIds,
      itemIds: g.items.map((i) => i.id),
      examples: g.items.slice(0, 3).map((i) => i.title),
      firstSeenAt: sortedTimes[0] ?? null,
      lastSeenAt: sortedTimes[sortedTimes.length - 1] ?? null,
      flagged,
      severity,
    };
  });
  const flagged = allGroups.filter((g) => g.flagged).sort((a, b) => b.count - a.count || b.uniqueSources - a.uniqueSources || a.pattern.localeCompare(b.pattern));
  return {
    version: GAMING_DETECTION_VERSION,
    windowHours,
    minSimilar,
    considered,
    patternCount: allGroups.length,
    flaggedGroups: flagged.length,
    groups: flagged.slice(0, maxGroups),
    notes: [
      "Template patterns normalise entities to @entity and numbers to #, then remove stopwords; flagged groups need human review before action.",
      "Repeated headline phrasing can reflect a genuine news event or shared wire copy; flooding is a review signal, not proof of coordination.",
    ],
  };
}
