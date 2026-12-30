/** Macro-F1 for headline tone, against hand-labelled headlines (PRJ-5679). */
export type Tone = "positive" | "neutral" | "negative";
export interface ToneCase { title: string; label: Tone; models: { mistral: Tone; granite: Tone; distilbert: number } }
export interface ToneResult { macroF1: number; accuracy: number; f1: Record<Tone, number> }

/** How far above VADER the shipped scorer must stay on the check headlines. */
export const TONE_MARGIN_OVER_VADER = 0.1;
/** DistilBERT only knows good and bad. Scores between these two count as neutral; chosen on the tuning headlines. */
export const DISTILBERT_CUTS = { negative: 0.05, positive: 0.999 };

const round = (n: number) => Math.round(n * 1000) / 1000;

export function evaluateTone(cases: { label: Tone }[], predicted: Tone[]): ToneResult {
  const score = (tone: Tone) => {
    const right = cases.filter((c, i) => c.label === tone && predicted[i] === tone).length;
    const total = cases.filter((c) => c.label === tone).length + predicted.filter((p) => p === tone).length;
    return total ? (2 * right) / total : 0;
  };
  const f1 = { negative: score("negative"), neutral: score("neutral"), positive: score("positive") };
  return {
    macroF1: round((f1.negative + f1.neutral + f1.positive) / 3),
    accuracy: round(cases.filter((c, i) => c.label === predicted[i]).length / cases.length),
    f1: { negative: round(f1.negative), neutral: round(f1.neutral), positive: round(f1.positive) },
  };
}
