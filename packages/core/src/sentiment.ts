/** Headline vs excerpt/body sentiment divergence (PRJ-5680). Deterministic lexicon, metadata-only caveat. */

export const SENTIMENT_VERSION = "sentiment-divergence-v1";
export const SENTIMENT_DIVERGENCE_THRESHOLD = 35;

const POSITIVE: Record<string, number> = {
  win: 2, wins: 2, won: 2, success: 2, successful: 2, growth: 1.5, grow: 1.2, improved: 1.5, improves: 1.5, improvement: 1.5,
  boost: 1.5, boosts: 1.5, record: 1, delight: 2, delighted: 2, celebrate: 2, celebrates: 2, celebration: 1.8,
  recovery: 1.5, recover: 1.2, rise: 1, rises: 1, gain: 1, gains: 1, breakthrough: 2, hope: 1.2, hopeful: 1.2,
  happy: 1.5, strong: 1, best: 1.5, victory: 2, progress: 1.5, protect: 1, protects: 1, support: 1, supports: 1,
  agree: 1, agreed: 1, agreement: 1, welcome: 1, welcomed: 1, welcomes: 1, praise: 1.5, praised: 1.5, safe: 1,
  healthy: 1, peace: 1.5, profit: 1, profits: 1, resilient: 1.5, thriving: 2, saved: 1.5, rescue: 1.5, rescued: 1.5,
  cheered: 1.5, joy: 1.8, joyful: 1.8, calm: 0.8, steady: 0.8, stable: 0.8,
};

const NEGATIVE: Record<string, number> = {
  angry: 2.5, anger: 2.3, fury: 2.5, furious: 2.5, outrage: 2.5, outraged: 2.4, scandal: 2, scandalous: 2.2,
  crisis: 2, fail: 2, fails: 2, failed: 2, failure: 2, crash: 2, crashes: 2, collapse: 2, collapses: 2,
  attack: 2, attacks: 2, war: 2, killed: 2.5, kill: 2.5, kills: 2.5, dead: 2, deaths: 2.2, death: 2.2,
  violence: 2, violent: 2, abuse: 2, corrupt: 2, corruption: 2, chaos: 2, chaotic: 2, fear: 2, fears: 1.8,
  panic: 2, warning: 1.5, warns: 1.5, threat: 1.5, threats: 1.5, strike: 1.5, strikes: 1.5, cuts: 1.5, cut: 1,
  blame: 1.5, blamed: 1.8, slammed: 2, slam: 2, slams: 2, blast: 1.5, blasts: 1.5, blasted: 2, row: 1.5,
  backlash: 2, shame: 2, shameful: 2.2, broken: 1.5, worst: 2, loss: 2, losses: 2, fall: 1, falls: 1,
  drop: 1, dropped: 1, banned: 1.5, illegal: 1.5, probe: 1, investigation: 1, accused: 1.5, fraud: 2,
  recession: 2, shortage: 1.5, shortages: 1.5, layoffs: 2, sewage: 1.5, disastrous: 2.5, disaster: 2.3,
  shambles: 2.2, dire: 2.5, heartbroken: 2.5, devastated: 2.5, tragedy: 2.5, tragic: 2.3, danger: 1.5,
  dangerous: 1.5, sick: 1, disease: 1.5, outbreak: 1.5, delay: 1, delayed: 1.2, delays: 1.2, cancelled: 1,
  cancel: 1, grim: 1.8, misery: 2.2, miserable: 2, suffering: 2, hardship: 1.8,
  vulnerable: 1, struggle: 1.5, struggling: 1.8, failings: 2, failing: 1.8, crumbling: 2, neglected: 1.8,
};

const NEGATORS = new Set(["not", "no", "never", "without", "hardly", "barely"]);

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

export function scoreSentiment(text: string | null | undefined): SentimentScore {
  const tokens = (text ?? "").toLowerCase().match(/[a-z]+/g) ?? [];
  let pos = 0;
  let neg = 0;
  let hits = 0;
  const matched: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    let p = POSITIVE[tok] ?? 0;
    let n = NEGATIVE[tok] ?? 0;
    if (p === 0 && n === 0) continue;
    // Simple negation window: "not good" flips polarity at reduced weight.
    const negated = i > 0 && (NEGATORS.has(tokens[i - 1]) || (i > 1 && NEGATORS.has(tokens[i - 2]) && tokens[i - 1] === "very"));
    if (negated) {
      const tmp = p;
      p = n * 0.8;
      n = tmp * 0.8;
    }
    pos += p;
    neg += n;
    hits += 1;
    if (matched.length < 12) matched.push(tok);
  }
  const total = pos + neg;
  if (total === 0) {
    return { score: 0, intensity: 0, label: "neutral", hits: 0, matched: [] };
  }
  const intensity = Math.min(100, Math.round(total * 24));
  const magnitude = Math.min(100, 25 + total * 18);
  const score = Math.max(-100, Math.min(100, Math.round(((pos - neg) / total) * magnitude)));
  const label: SentimentScore["label"] = score >= 15 ? "positive" : score <= -15 ? "negative" : "neutral";
  return { score, intensity, label, hits, matched };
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
