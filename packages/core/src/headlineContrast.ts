/** Two outlets, one event, very different tone: pairs of headlines worth a two-panel look (PRJ-5970). */
import { scoreSentiment } from "./sentiment";
import { tokenize } from "./text";

export const HEADLINE_CONTRAST_VERSION = "headline-contrast-v2";

export const HEADLINE_CONTRAST = {
  /** Smallest gap in headline tone, out of 200 (-100 to 100). */
  minGap: 30,
  /** Both headlines must share this many words, and this part of the shorter one, so both are about the same thing. */
  minShared: 3,
  minCover: 0.4,
} as const;

export interface ContrastHeadline {
  sourceId: string;
  title: string;
}

export interface HeadlineContrast<T extends ContrastHeadline = ContrastHeadline> {
  /** 0 to 100: the tone gap halved, so opposite ends of the scale give 100. */
  contrast: number;
  sharedWords: string[];
  /** The more positive headline first. */
  warmer: { story: T; tone: number; words: string[] };
  colder: { story: T; tone: number; words: string[] };
}

const stem = (word: string) => word.replace(/['’]s$/, "").replace(/(ing|ed|es|s|ly)$/, "");

/** Opinion pieces name their writer after a bar. Their tone is the writer's, not the newsroom's. */
const isOpinion = (title: string) => / \| /.test(title);

/** The pair of headlines from different outlets with the widest tone gap, or null when none is wide enough. */
export function findHeadlineContrast<T extends ContrastHeadline>(stories: readonly T[]): HeadlineContrast<T> | null {
  const read = stories
    .filter((s) => !isOpinion(s.title))
    .map((story) => ({ story, words: new Set(tokenize(story.title).map(stem)), tone: scoreSentiment(story.title) }));
  let best: { a: (typeof read)[number]; b: (typeof read)[number]; gap: number; shared: string[] } | null = null;
  for (let i = 0; i < read.length; i++) {
    for (let j = i + 1; j < read.length; j++) {
      const a = read[i];
      const b = read[j];
      if (a.story.sourceId === b.story.sourceId) continue;
      const gap = Math.abs(a.tone.score - b.tone.score);
      if (gap < HEADLINE_CONTRAST.minGap || (best && gap <= best.gap)) continue;
      const shared = [...a.words].filter((w) => b.words.has(w));
      if (shared.length < HEADLINE_CONTRAST.minShared || shared.length < HEADLINE_CONTRAST.minCover * Math.min(a.words.size, b.words.size)) continue;
      best = { a, b, gap, shared };
    }
  }
  if (!best) return null;
  const [warm, cold] = best.a.tone.score >= best.b.tone.score ? [best.a, best.b] : [best.b, best.a];
  const side = (r: typeof warm) => ({ story: r.story, tone: r.tone.score, words: r.tone.matched });
  // Matching compares trimmed words ("seri"). Readers get the word as it was written ("series").
  const written = new Map(tokenize(best.a.story.title).map((w) => [stem(w), w.replace(/^['‘’]+|['‘’]+$/g, "")]));
  return { contrast: Math.round(best.gap / 2), sharedWords: best.shared.map((w) => written.get(w) ?? w), warmer: side(warm), colder: side(cold) };
}
