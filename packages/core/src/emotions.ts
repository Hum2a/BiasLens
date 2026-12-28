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

export interface EmotionProfile {
  dominant: EmotionName | null;
  scores: Record<EmotionName, number>;
  confidence: number;
  evidence: EmotionEvidence[];
  /** True when scores were capped because factual uncertainty is high (interaction with PRJ-5753). */
  cappedForUncertainty: boolean;
  rubricVersion: string;
}

export const EMOTION_RUBRIC_VERSION = "emotions-v1";
export const EMOTION_UNCERTAINTY_CAP = 50;

function countMatches(hay: string, term: string): number {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rx = new RegExp(`(?<![a-z0-9])${esc}(?![a-z0-9])`, "gi");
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
  return { dominant, scores, confidence, evidence: evidence.slice(0, 12), cappedForUncertainty, rubricVersion: EMOTION_RUBRIC_VERSION };
}
