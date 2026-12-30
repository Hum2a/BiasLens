/**
 * Sentiment of a headline, and how far it differs from the excerpt (PRJ-5680, PRJ-5679). Deterministic word list, metadata only.
 * Results against VADER: docs/ops/SENTIMENT_BENCHMARK.md.
 */
import { TONE_WORDS } from "./toneWords";

export const SENTIMENT_VERSION = "sentiment-divergence-v2";
export const SENTIMENT_DIVERGENCE_THRESHOLD = 35;

export interface SentimentScore {
  score: number; // -100..100 valence
  intensity: number; // 0..100 amount of sentiment language
  label: "positive" | "neutral" | "negative";
  hits: number;
  matched: string[];
}

export interface SentimentDivergence {
  version: string;
  headline: SentimentScore;
  body: SentimentScore;
  divergence: number;
  direction: "headline_more_negative" | "headline_more_positive" | "aligned" | "unknown";
  flagged: boolean;
  confidence: number;
  caveat: string;
}

const NEGATORS = new Set("not no never without hardly barely cannot isn't doesn't don't won't can't hasn't haven't didn't wasn't".split(" "));
/** Guides, previews, lists and questions. "Best Boxing Day deals" is not good news and "injury latest" is not bad news. */
const GUIDE = [
  /^(how|why|what|where|when|who|can|could|should|is|are|do|does|tell us|get to know|in pictures|free bets)\b/,
  /^(the )?(\d+|two|three|four|five|six|seven|ten|top) /,
  /\b(best|deals|review|recipes?|podcast|cartoon|quiz|line-?up|team news|predictions?|tv channel|live stream|how to|need to know|photos of|in maps)\b/,
];
const GUIDE_WEIGHT = 0.5;
/** Bad news this strong counts in full, even in a guide or question. */
const GUIDE_MAX_NEGATIVE = 3;
/** Points needed for a label. Chosen on the tuning headlines. */
const MIN_POSITIVE = 1.5;
const MIN_NEGATIVE = 2;
const LABEL_SCORE = 15;

let tones: Map<string, number> | null = null;
function toneOf(word: string): number {
  if (!tones) {
    tones = new Map();
    for (const line of TONE_WORDS.trim().split("\n")) {
      const [tone, ...words] = line.split(" ");
      for (const w of words) tones.set(w, Number(tone));
    }
  }
  for (const form of [word, word.replace(/'s$/, ""), word.replace(/s$/, ""), word.replace(/es$/, ""), word.replace(/ies$/, "y"), word.replace(/ed$/, ""), word.replace(/ed$/, "e"), word.replace(/ing$/, ""), word.replace(/ing$/, "e")]) {
    const tone = tones.get(form);
    if (tone !== undefined) return tone;
  }
  return 0;
}

export function scoreSentiment(text: string | null | undefined): SentimentScore {
  const clean = (text ?? "").toLowerCase().replace(/[‘’]/g, "'");
  const words = (clean.match(/[a-z']+/g) ?? []).map((w) => w.replace(/^'+|'+$/g, ""));
  let pos = 0;
  let neg = 0;
  let hits = 0;
  const matched: string[] = [];
  words.forEach((word, i) => {
    let tone = toneOf(word);
    if (!tone) return;
    // "Not good" is bad, but "not bad" is only slightly good.
    if (words.slice(Math.max(0, i - 3), i).some((w) => NEGATORS.has(w))) tone *= tone > 0 ? -0.7 : -0.3;
    if (tone > 0) pos += tone;
    else neg -= tone;
    hits += 1;
    if (matched.length < 12) matched.push(word);
  });
  if (!hits) return { score: 0, intensity: 0, label: "neutral", hits: 0, matched: [] };
  const points = (pos - neg) * (neg < GUIDE_MAX_NEGATIVE && GUIDE.some((g) => g.test(clean)) ? GUIDE_WEIGHT : 1);
  const label: SentimentScore["label"] = points >= MIN_POSITIVE ? "positive" : points <= -MIN_NEGATIVE ? "negative" : "neutral";
  const scaled = Math.round((points * LABEL_SCORE) / (points > 0 ? MIN_POSITIVE : MIN_NEGATIVE));
  return { score: Math.max(-100, Math.min(100, scaled)), intensity: Math.min(100, Math.round((pos + neg) * 12)), label, hits, matched };
}

export function computeSentimentDivergence(title: string, excerpt?: string | null): SentimentDivergence {
  const headline = scoreSentiment(title);
  const hasBody = Boolean(excerpt && excerpt.trim().length > 0);
  const body = scoreSentiment(excerpt ?? "");
  const caveat = "Body sentiment uses the feed excerpt (metadata-only; full article text is not ingested).";
  if (!hasBody) {
    return {
      version: SENTIMENT_VERSION,
      headline,
      body,
      divergence: 0,
      direction: "unknown",
      flagged: false,
      confidence: 0.35,
      caveat,
    };
  }
  const divergence = Math.max(
    0,
    Math.min(100, Math.round(0.6 * Math.abs(headline.score - body.score) + 0.4 * Math.abs(headline.intensity - body.intensity))),
  );
  let direction: SentimentDivergence["direction"] = "aligned";
  if (divergence >= 25) {
    if (headline.score < body.score - 10) direction = "headline_more_negative";
    else if (headline.score > body.score + 10) direction = "headline_more_positive";
  }
  const flagged = divergence >= SENTIMENT_DIVERGENCE_THRESHOLD && (headline.intensity >= 20 || body.intensity >= 20);
  const totalHits = headline.hits + body.hits;
  const confidence = Math.round(Math.min(0.9, Math.max(0.35, 0.5 + (totalHits > 2 ? 0.3 : totalHits > 0 ? 0.2 : 0.05))) * 100) / 100;
  return { version: SENTIMENT_VERSION, headline, body, divergence, direction, flagged, confidence, caveat };
}
