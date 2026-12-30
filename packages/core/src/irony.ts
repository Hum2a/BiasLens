/**
 * Headlines that probably do not mean what they say (PRJ-5684). A word list reads "What could possibly go wrong?" as calm, so
 * its tone and emotion scores are marked unreliable. They are never flipped: nobody can tell from a headline what was meant.
 */
import { coverageAngle } from "./coverageAngle";

export const IRONY_VERSION = "irony-v1";
export const IRONY_LIKELY = 0.6;
export const IRONY_POSSIBLE = 0.3;
/** Most confidence a tone score may claim once its headline is likely ironic. */
export const IRONIC_TONE_CONFIDENCE = 0.2;

export interface IronyResult {
  version: string;
  probability: number;
  level: "none" | "possible" | "likely";
  because: string[];
  /** False when tone and emotion scores for this headline should not be trusted. */
  toneReliable: boolean;
}

const NOBODY = "(?:absolutely |precisely |literally )?(?:no[ -]?one|nobody)";
const CUES: [number, RegExp][] = [
  [0.8, /\bwhat could (?:possibly |ever )?go wrong\b/i],
  [0.8, new RegExp(`\\b(?:surpris(?:es|ed|ing)|shock(?:s|ed|ing)|(?:to the )?(?:surprise|shock) of|threat to|fool(?:s|ed|ing)|convinc(?:es|ed|ing)) ${NOBODY}\\b`, "i")],
  [0.8, /\bwho (?:could|would) (?:possibly |ever )?have (?:guessed|thought|predicted|known|imagined|seen (?:it|that|this) coming)\b/i],
  [0.8, /\bin (?:other )?(?:shock|shocking) news\b|\bslow clap\b|\bnothing to see here\b|\bthanks for nothing\b|\bgood luck with that\b|\bbecause of course\b/i],
  [0.7, /\bjust what (?:we|the (?:world|country|nation|planet)|everyone|everybody|britain|america|nobody) (?:all )?(?:needed|wanted|ordered|asked for)\b|\bnothing says .+ (?:like|quite like)\b/i],
  [0.7, /\bwhat a (?:surprise|shock(?:er)?)\s*(?:[.!,–—]|$)|\bwon['’]t (?:some(?:body|one)) (?:please )?think of\b|\bhow (?:very |terribly )?(?:thoughtful|generous|convenient|considerate) of\b/i],
  [0.7, /^(?:oh )?(?:yeah,? right|oh (?:great|good|joy|goody|lucky us))\b|\baren['’]t we lucky\b|\blucky (?:old )?us\b|\bgift that keeps on giving\b|\bspare a thought for the (?:poor )?(?:billionaires?|bankers?|landlords?|super-?rich|bosses)\b/i],
  [0.7, /\b(?:well done|congratulations|bravo|hats off)\b.*\b(?:fail(?:ing|ed)|losing|lost|ruin(?:ing|ed)|break(?:ing)?|broke|wreck(?:ing|ed)|worst)\b/i],
  [0.35, /\b(?:totally|perfectly|definitely|completely) (?:normal|fine|not|legal|above board)\b|\b(?:award|prize|medal) for (?:the )?(?:worst|most (?:pointless|useless))\b/i],
  [0.35, /[‘'“"](?:genius|brilliant|masterful|world-beating|visionary|very stable)[’'”"]/i],
  [0.25, /\byet another\b|\bapparently\b|\bso-called\b|\bsupposedly\b|\ballegedly brilliant\b/i],
];
/** Columns are where most irony is, so a weak hint counts for more there. */
const COLUMN = 0.2;

export function detectIrony(story: { title: string; canonicalUrl?: string | null; satire?: { isSatire?: boolean } | null }): IronyResult {
  const because: string[] = [];
  let sincere = 1;
  if (story.satire?.isSatire) {
    because.push("satire");
    sincere *= 0.1;
  }
  for (const [p, re] of CUES) {
    const m = re.exec(story.title);
    if (!m) continue;
    because.push(m[0].slice(0, 80));
    sincere *= 1 - p;
  }
  if (because.length && coverageAngle(story).angle === "opinion") {
    because.push("opinion piece");
    sincere *= 1 - COLUMN;
  }
  const probability = Math.round(Math.min(0.95, 1 - sincere) * 100) / 100;
  const level = probability >= IRONY_LIKELY ? "likely" : probability >= IRONY_POSSIBLE ? "possible" : "none";
  return { version: IRONY_VERSION, probability, level, because, toneReliable: level !== "likely" };
}

/** The same scores. Only when the headline is likely ironic are they marked, with their confidence cut, to keep replies small. */
export function withToneCheck<T extends { confidence: number }>(scores: T, irony: IronyResult): T & { reliable?: false } {
  return irony.toneReliable ? scores : { ...scores, reliable: false, confidence: Math.min(scores.confidence, IRONIC_TONE_CONFIDENCE) };
}
