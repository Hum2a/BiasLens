/** Source headline style fingerprinting (PRJ-5982). Pure, deterministic text metrics. */

/** What each figure on the outlet comparison means (PRJ-5977). */
export const SOURCE_COMPARISON_METRICS = {
  lean: "BiasLens's own estimate for the outlet, from -100 (left) to +100 (right). Not a verdict.",
  headlineWording: "Average for headlines with words linked to the left or right, on the same scale. Most headlines have none.",
  topics: "Share of its stories on each topic. A story can have more than one.",
  headlines: "Headlines BiasLens holds now, from up to 30 days.",
  words: "Average for each headline.",
  questionRate: "Share of headlines with a question mark.",
  quoteRate: "Share of headlines with words in quotation marks.",
  numberRate: "Share of headlines with a number.",
  loadedRate: "Share of headlines with a word from our list of emotive words.",
  outrageRate: "Share of headlines with a word such as \"fury\" or \"slams\".",
  clickbaitRate: "Share of headlines with a phrase such as \"you won't believe\".",
  corrections: "Recorded by BiasLens. The outlet may have published more.",
  labels: { words: "Words", questionRate: "Questions", quoteRate: "Quotes", numberRate: "Numbers", loadedRate: "Emotive words", outrageRate: "Outrage words", clickbaitRate: "Clickbait phrases" },
} as const;

export const HEADLINE_STYLE_VERSION = "headline-style-v2";

export const HEADLINE_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "than", "so", "of", "to", "in", "on", "at", "by", "for", "with", "from", "as", "is", "are", "was", "were", "be", "been", "being",
  "it", "its", "this", "that", "these", "those", "he", "she", "they", "them", "his", "her", "their", "we", "you", "i", "my", "our", "your", "not", "no", "yes", "will", "would", "can", "could", "should", "may", "might", "has", "have", "had", "do", "does", "did", "after", "before", "over", "under", "about", "into", "onto", "up", "down", "out", "off", "new", "says", "say", "said",
]);

/** Generic loaded / sensational words tracked for style fingerprints (not a verdict on any outlet). */
export const HEADLINE_LOADED_WORDS = [
  "shocking", "shock", "fury", "furious", "outrage", "outrageous", "slam", "slams", "slammed", "blast", "blasts", "blasted", "destroy", "destroys", "destroyed", "humiliate", "humiliated", "obliterate", "obliterated", "eviscerate", "eviscerated", "explode", "explodes", "exploded", "erupt", "erupts", "erupted", "meltdown", "chaos", "bizarre", "insane", "ridiculous", "unbelievable", "shameful", "disgraceful", "scandal", "bombshell", "triggered", "torches", "claps", "brutal", "epic", "hilarious", "horrifying", "terrifying", "devastating", "stunning", "unreal", "wild", "massive", "huge", "fierce", "furious", "row", "backlash", "crisis", "disaster", "nightmare", "miracle", "secret", "exposed", "revealed", "caught",
] as const;

export const HEADLINE_OUTRAGE_TERMS = [
  "shocking", "fury", "furious", "outrage", "outrageous", "slams", "slammed", "blasts", "destroyed", "humiliated", "obliterated", "explodes", "erupts", "meltdown", "chaos", "bizarre", "insane", "ridiculous", "unbelievable", "shameful", "disgraceful", "scandal", "bombshell", "triggered", "torches", "claps back", "brutal", "horrifying", "terrifying", "devastating", "stunning", "nightmare", "exposed", "humiliation", "savage", "demolishes", "demolished",
] as const;

export const HEADLINE_CLICKBAIT_PHRASES = [
  "you won't believe", "what happened next", "this is why", "here's why", "the reason why", "will blow your mind", "can't stop", "gone wrong", "goes viral", "breaks the internet", "one weird trick", "doctors hate", "what you need to know", "must see", "watch this", "look what happened",
] as const;

export function tokenizeHeadline(text: string): string[] {
  if (typeof text !== "string" || !text.trim()) return [];
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .match(/[a-z0-9]+/g) ?? [];
}

export function contentTokens(text: string): string[] {
  return tokenizeHeadline(text).filter((t) => t.length >= 2 && !HEADLINE_STOPWORDS.has(t));
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchTerms(textLower: string, terms: readonly string[]): { matches: string[]; count: number } {
  const matches: string[] = [];
  let count = 0;
  for (const term of terms) {
    // Building a pattern for each of 100 terms per headline is slow, and most terms are not there.
    if (!textLower.includes(term.toLowerCase())) continue;
    const rx = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(term.toLowerCase())}(?=$|[^a-z0-9])`, "g");
    const found = textLower.match(rx);
    if (found && found.length > 0) {
      matches.push(term);
      count += found.length;
    }
  }
  return { matches, count };
}

export interface HeadlineStyleMetrics {
  charCount: number;
  wordCount: number;
  contentWordCount: number;
  allCapsWords: string[];
  capsWordRate: number;
  letterCapsRatio: number;
  question: boolean;
  exclamationCount: number;
  questionCount: number;
  quoteCount: number;
  colonPresent: boolean;
  dashPresent: boolean;
  numberCount: number;
  loadedWords: string[];
  loadedCount: number;
  loadedRate: number;
  outrageWords: string[];
  outrageCount: number;
  clickbaitPhrases: string[];
  repeatedTokens: string[];
  repeatedTokenShare: number;
}

/** Compute explainable lexical/style metrics for one headline. */
export function computeHeadlineStyle(headline: string): HeadlineStyleMetrics {
  const raw = typeof headline === "string" ? headline.trim() : "";
  const lower = raw.toLowerCase();
  const words = tokenizeHeadline(raw);
  const content = contentTokens(raw);
  const letterChars = raw.match(/[A-Za-z]/g) ?? [];
  const upperLetters = letterChars.filter((c) => c >= "A" && c <= "Z").length;
  const allCapsWords = (raw.match(/\b[A-Z]{3,}\b/g) ?? []).filter((w) => w !== w.toLowerCase());
  const counts = new Map<string, number>();
  for (const t of content) counts.set(t, (counts.get(t) ?? 0) + 1);
  const repeatedTokens = [...counts.entries()].filter(([, n]) => n >= 2).map(([t]) => t).sort();
  const repeatedExtra = [...counts.values()].filter((n) => n >= 2).reduce((sum, n) => sum + (n - 1), 0);
  const loaded = matchTerms(lower, HEADLINE_LOADED_WORDS);
  const outrage = matchTerms(lower, HEADLINE_OUTRAGE_TERMS);
  const clickbait = matchTerms(lower, HEADLINE_CLICKBAIT_PHRASES);
  return {
    charCount: raw.length,
    wordCount: words.length,
    contentWordCount: content.length,
    allCapsWords,
    capsWordRate: words.length ? Math.round((allCapsWords.length / words.length) * 1000) / 1000 : 0,
    letterCapsRatio: letterChars.length ? Math.round((upperLetters / letterChars.length) * 1000) / 1000 : 0,
    question: /\?/.test(raw),
    exclamationCount: (raw.match(/!/g) ?? []).length,
    questionCount: (raw.match(/\?/g) ?? []).length,
    // Double quotes, or a phrase in single quotes as UK outlets write it. An apostrophe inside a word does not count.
    quoteCount: (raw.match(/["“”]/g) ?? []).length + 2 * (raw.match(/(?<![\p{L}\p{N}])['‘]\S(?:.*?\S)?['’](?![\p{L}\p{N}])/gu) ?? []).length,
    colonPresent: /:/.test(raw),
    dashPresent: /[–—-]/.test(raw),
    numberCount: (raw.match(/\b\d+(?:[.,]\d+)?(?:%|bn|m|k)?\b/gi) ?? []).length,
    loadedWords: loaded.matches,
    loadedCount: loaded.count,
    loadedRate: words.length ? Math.round((loaded.count / words.length) * 1000) / 1000 : 0,
    outrageWords: outrage.matches,
    outrageCount: outrage.count,
    clickbaitPhrases: clickbait.matches,
    repeatedTokens,
    repeatedTokenShare: content.length ? Math.round((repeatedExtra / content.length) * 1000) / 1000 : 0,
  };
}

export interface SourceStyleFingerprint {
  version: string;
  sourceId: string;
  sampleSize: number;
  averages: {
    chars: number;
    words: number;
    capsWordRate: number;
    letterCapsRatio: number;
    exclamationCount: number;
    questionCount: number;
    quoteCount: number;
    loadedRate: number;
    loadedCount: number;
    outrageCount: number;
    clickbaitCount: number;
    repeatedTokenShare: number;
    numbers: number;
  };
  distribution: {
    questionRate: number;
    exclamationRate: number;
    allCapsRate: number;
    loadedRate: number;
    outrageRate: number;
    clickbaitRate: number;
    quoteRate: number;
    colonRate: number;
    numberRate: number;
  };
  dominantFeatures: string[];
  notes: string[];
}

export function fingerprintSourceStyle(sourceId: string, headlines: string[]): SourceStyleFingerprint {
  const clean = headlines.filter((h) => typeof h === "string" && h.trim());
  const metrics = clean.map((h) => computeHeadlineStyle(h));
  const n = metrics.length;
  const avg = (fn: (m: HeadlineStyleMetrics) => number) => (n ? Math.round((metrics.reduce((s, m) => s + fn(m), 0) / n) * 1000) / 1000 : 0);
  const rate = (fn: (m: HeadlineStyleMetrics) => boolean) => (n ? Math.round((metrics.filter(fn).length / n) * 1000) / 1000 : 0);
  const distribution = {
    questionRate: rate((m) => m.question),
    exclamationRate: rate((m) => m.exclamationCount > 0),
    allCapsRate: rate((m) => m.allCapsWords.length > 0),
    loadedRate: rate((m) => m.loadedCount > 0),
    outrageRate: rate((m) => m.outrageCount > 0),
    clickbaitRate: rate((m) => m.clickbaitPhrases.length > 0),
    quoteRate: rate((m) => m.quoteCount > 0),
    colonRate: rate((m) => m.colonPresent),
    numberRate: rate((m) => m.numberCount > 0),
  };
  const averages = {
    chars: avg((m) => m.charCount),
    words: avg((m) => m.wordCount),
    capsWordRate: avg((m) => m.capsWordRate),
    letterCapsRatio: avg((m) => m.letterCapsRatio),
    exclamationCount: avg((m) => m.exclamationCount),
    questionCount: avg((m) => m.questionCount),
    quoteCount: avg((m) => m.quoteCount),
    loadedRate: avg((m) => m.loadedRate),
    loadedCount: avg((m) => m.loadedCount),
    outrageCount: avg((m) => m.outrageCount),
    clickbaitCount: avg((m) => m.clickbaitPhrases.length),
    repeatedTokenShare: avg((m) => m.repeatedTokenShare),
    numbers: avg((m) => m.numberCount),
  };
  const dominantFeatures: string[] = [];
  if (distribution.questionRate >= 0.25) dominantFeatures.push("question_led");
  if (distribution.exclamationRate >= 0.2 || averages.exclamationCount >= 0.3) dominantFeatures.push("exclamatory");
  if (distribution.allCapsRate >= 0.1 || averages.capsWordRate >= 0.06) dominantFeatures.push("caps_heavy");
  if (distribution.loadedRate >= 0.2 || averages.loadedRate >= 0.06) dominantFeatures.push("loaded_language");
  if (distribution.outrageRate >= 0.1 || averages.outrageCount >= 0.15) dominantFeatures.push("outrage_framing");
  if (distribution.clickbaitRate >= 0.05 || averages.clickbaitCount >= 0.05) dominantFeatures.push("clickbait_phrases");
  if (averages.words >= 15) dominantFeatures.push("long_headline");
  if (averages.words > 0 && averages.words <= 7) dominantFeatures.push("short_punchy");
  if (distribution.quoteRate >= 0.25) dominantFeatures.push("quote_heavy");
  if (distribution.colonRate >= 0.35) dominantFeatures.push("colon_explainer");
  if (distribution.numberRate >= 0.5) dominantFeatures.push("numeric_heavy");
  return {
    version: HEADLINE_STYLE_VERSION,
    sourceId,
    sampleSize: n,
    averages,
    distribution,
    dominantFeatures,
    notes: [
      "Style fingerprint is descriptive lexical statistics, not a bias verdict or quality ranking; small samples are noisy.",
      "Loaded/outrage/clickbait lexicons are transparent generic lists in packages/shared/src/headlineStyle.ts.",
    ],
  };
}

export interface SourceStyleReport {
  version: string;
  generatedAt: string;
  totalHeadlines: number;
  fingerprints: SourceStyleFingerprint[];
  notes: string[];
}

/** Group headlines by source and compute fingerprints (deterministic sourceId ordering). */
export function buildSourceStyleReport(input: { stories: { sourceId: string; title: string }[]; generatedAt?: string }): SourceStyleReport {
  const bySource = new Map<string, string[]>();
  for (const s of input.stories) {
    if (!s || typeof s.title !== "string" || !s.title.trim()) continue;
    const list = bySource.get(s.sourceId) ?? [];
    list.push(s.title);
    bySource.set(s.sourceId, list);
  }
  const fingerprints = [...bySource.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([sourceId, titles]) => fingerprintSourceStyle(sourceId, titles));
  return {
    version: HEADLINE_STYLE_VERSION,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    totalHeadlines: input.stories.length,
    fingerprints,
    notes: ["Per-source style fingerprints describe headline presentation (caps/questions/loaded language), not political bias or truth."],
  };
}
