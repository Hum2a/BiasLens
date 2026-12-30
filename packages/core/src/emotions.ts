/** Dominant-emotion detection for headlines/excerpts (PRJ-5750). Deterministic, explainable anchors. */

export const EMOTIONS = ["outrage", "fear", "joy", "disgust", "awe", "schadenfreude"] as const;
export type EmotionName = (typeof EMOTIONS)[number];

export const EMOTION_ANCHORS: Record<EmotionName, string[]> = {
  outrage: ["outrage", "fury", "furious", "scandal", "disgrace", "shameful", "slams", "blasts", "betrayal", "unacceptable", "row", "backlash", "condemned"],
  fear: ["fear", "panic", "terrified", "dread", "warning", "threat", "crisis", "collapse", "chaos", "danger", "alarm", "emergency", "risk"],
  joy: ["joy", "celebrate", "celebrates", "win", "wins", "delight", "happy", "smile", "triumph", "cheer", "festival", "wedding", "reunion", "victory"],
  disgust: ["disgust", "disgusting", "gross", "sickening", "vile", "repulsive", "revolting", "rotten", "filth", "nauseating", "grotesque"],
  awe: ["awe", "stunning", "breathtaking", "unbelievable", "incredible", "majestic", "spectacular", "historic", "giant", "wonder", "mind-blowing", "extraordinary"],
  schadenfreude: ["karma", "embarrassing", "humiliated", "fails", "fail", "meltdown", "caught", "awkward", "oops", "blunder", "mocked", "ridicule", "humiliation"],
};

export interface EmotionEvidence {
  emotion: EmotionName;
  term: string;
  weight: number;
}

export interface EventVsFraming {
  version: string;
  event: { charge: number; evidence: string[]; severityHits: number };
  framing: { charge: number; exaggeration: number; curiosityGap: number; moralEmotional: number; evidence: string[] };
  amplification: number;
  cappedForUncertainty: boolean;
}

export interface EmotionProfile {
  dominant: EmotionName | null;
  scores: Record<EmotionName, number>;
  confidence: number;
  evidence: EmotionEvidence[];
  /** True when scores were capped because factual uncertainty is high (interaction with PRJ-5753). */
  cappedForUncertainty: boolean;
  rubricVersion: string;
  /** Separate event vs framing emotional charge subscales (PRJ-5752). */
  eventCharge: number;
  framingCharge: number;
  framingAmplification: number;
  eventVsFraming: EventVsFraming;
}

export const EMOTION_RUBRIC_VERSION = "emotions-v1";
export const EMOTION_UNCERTAINTY_CAP = 50;
export const EMOTION_EVENT_FRAMING_VERSION = "emotions-framing-v1";

/** Framing exaggeration anchors (headline emphasis words). */
export const FRAMING_EXAGGERATION_ANCHORS = [
  "shocking", "shock", "bombshell", "explosive", "slammed", "slams", "blast", "blasts", "fury", "furious", "outrage",
  "chaos", "meltdown", "disaster", "disastrous", "catastrophic", "unbelievable", "insane", "destroyed", "obliterated",
  "humiliated", "explodes", "erupts", "backlash", "scandal", "crisis", "nightmare", "total", "utter", "complete",
];
/** Curiosity-gap anchors (withheld-information hooks). */
export const FRAMING_CURIOSITY_ANCHORS = [
  "you won't believe", "what happened next", "this is why", "here's why", "the reason", "revealed", "secret",
  "nobody", "everyone", "actually", "really", "look", "watch", "inside", "truth about", "shocking truth", "mystery",
  "unexplained", "what really", "the real reason",
];
/** Moral-emotional anchors (moral outrage/approval framing). */
export const FRAMING_MORAL_ANCHORS = [
  "betrayal", "betrayed", "shameful", "disgrace", "disgraceful", "unacceptable", "condemned", "condemn", "evil",
  "greed", "corrupt", "liar", "lies", "lied", "traitor", "cheat", "cheated", "vile", "disgusting", "immoral",
  "unfair", "injustice", "victims", "innocent", "hero", "brave", "coward", "abandoned", "failed",
];
/** Event-severity anchors (concrete harm/scale, not rhetorical). */
export const EVENT_SEVERITY_ANCHORS = [
  "killed", "dead", "death", "died", "injured", "hospital", "evacuated", "destroyed", "collapsed", "flood", "earthquake",
  "fire", "storm", "attack", "war", "invasion", "missile", "airstrike", "outbreak", "recall", "resigned", "charged",
  "arrested", "banned", "court", "ruling", "election", "budget", "strike", "recession", "shortage",
];

const countPatterns = new Map<string, RegExp>();
function countMatches(hay: string, term: string): number {
  if (!hay.includes(term.toLowerCase())) return 0;
  let rx = countPatterns.get(term);
  if (!rx) countPatterns.set(term, (rx = new RegExp(`(?<![a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "gi")));
  return (hay.match(rx) ?? []).length;
}

/** Classify dominant emotion + subscale scores (0–100) on headline/excerpt. */
export function computeEmotions(title: string, excerpt?: string | null, opts: { factualUncertaintyHigh?: boolean } = {}): EmotionProfile {
  const hay = `${title ?? ""} ${excerpt ?? ""}`.toLowerCase();
  const scores = Object.fromEntries(EMOTIONS.map((e) => [e, 0])) as Record<EmotionName, number>;
  const evidence: EmotionEvidence[] = [];
  for (const emotion of EMOTIONS) {
    let raw = 0;
    for (const term of EMOTION_ANCHORS[emotion]) {
      const n = countMatches(hay, term);
      if (n > 0) {
        const weight = 1;
        raw += n * weight * 20;
        evidence.push({ emotion, term, weight });
      }
    }
    scores[emotion] = Math.min(100, Math.round(raw));
  }
  let cappedForUncertainty = false;
  if (opts.factualUncertaintyHigh) {
    for (const emotion of EMOTIONS) {
      if (scores[emotion] > EMOTION_UNCERTAINTY_CAP) {
        scores[emotion] = EMOTION_UNCERTAINTY_CAP;
        cappedForUncertainty = true;
      }
    }
  }
  const ranked = [...EMOTIONS].sort((a, b) => scores[b] - scores[a] || EMOTIONS.indexOf(a) - EMOTIONS.indexOf(b));
  const top = ranked[0];
  const second = ranked[1];
  const dominant = scores[top] > 0 ? top : null;
  const confidence =
    dominant === null
      ? 0
      : Math.round(Math.min(0.95, 0.45 + Math.min(0.3, (scores[top] - scores[second]) / 200) + Math.min(0.2, evidence.filter((e) => e.emotion === top).length * 0.05)) * 100) / 100;
  // Separate event severity from framing charge (PRJ-5752): headline framing vs concrete event anchors.
  const headlineHay = (title ?? "").toLowerCase();
  const fullHay = `${headlineHay} ${(excerpt ?? "").toLowerCase()}`;
  const eventEvidence: string[] = [];
  for (const t of EVENT_SEVERITY_ANCHORS) if (countMatches(fullHay, t) > 0) eventEvidence.push(t);
  const exagTerms = FRAMING_EXAGGERATION_ANCHORS.filter((t) => countMatches(fullHay, t) > 0);
  const curiosityTerms = FRAMING_CURIOSITY_ANCHORS.filter((t) => countMatches(headlineHay, t) > 0);
  const moralTerms = FRAMING_MORAL_ANCHORS.filter((t) => countMatches(fullHay, t) > 0);
  let exaggeration = Math.min(100, exagTerms.length * 25);
  let curiosityGap = Math.min(100, curiosityTerms.length * 35);
  let moralEmotional = Math.min(100, moralTerms.length * 25);
  let eventCharge = Math.min(100, eventEvidence.length * 20);
  let framingCharge = Math.min(100, Math.round(0.45 * exaggeration + 0.2 * curiosityGap + 0.35 * moralEmotional));
  let framingCapped = false;
  if (opts.factualUncertaintyHigh) {
    if (eventCharge > EMOTION_UNCERTAINTY_CAP) {
      eventCharge = EMOTION_UNCERTAINTY_CAP;
      framingCapped = true;
    }
    if (framingCharge > EMOTION_UNCERTAINTY_CAP) {
      framingCharge = EMOTION_UNCERTAINTY_CAP;
      framingCapped = true;
    }
    if (exaggeration > EMOTION_UNCERTAINTY_CAP) {
      exaggeration = EMOTION_UNCERTAINTY_CAP;
      framingCapped = true;
    }
    if (curiosityGap > EMOTION_UNCERTAINTY_CAP) {
      curiosityGap = EMOTION_UNCERTAINTY_CAP;
      framingCapped = true;
    }
    if (moralEmotional > EMOTION_UNCERTAINTY_CAP) {
      moralEmotional = EMOTION_UNCERTAINTY_CAP;
      framingCapped = true;
    }
  }
  const framingAmplification = Math.max(-100, Math.min(100, framingCharge - eventCharge));
  const eventVsFraming: EventVsFraming = {
    version: EMOTION_EVENT_FRAMING_VERSION,
    event: { charge: eventCharge, evidence: eventEvidence.slice(0, 12), severityHits: eventEvidence.length },
    framing: {
      charge: framingCharge,
      exaggeration,
      curiosityGap,
      moralEmotional,
      evidence: [...exagTerms, ...curiosityTerms, ...moralTerms].slice(0, 12),
    },
    amplification: framingAmplification,
    cappedForUncertainty: framingCapped,
  };
  return {
    dominant,
    scores,
    confidence,
    evidence: evidence.slice(0, 12),
    cappedForUncertainty,
    rubricVersion: EMOTION_RUBRIC_VERSION,
    eventCharge,
    framingCharge,
    framingAmplification,
    eventVsFraming,
  };
}
