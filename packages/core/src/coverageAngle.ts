/**
 * What kind of piece a story is: news, reaction, analysis, explainer, live page or opinion (PRJ-5636).
 * Read from the headline and the address only, so it needs no stored field and works on every story.
 */
export const COVERAGE_ANGLE_VERSION = "coverage-angle-v1";

export const COVERAGE_ANGLES = ["news", "reaction", "analysis", "explainer", "live", "opinion"] as const;
export type CoverageAngle = (typeof COVERAGE_ANGLES)[number];

export interface CoverageAngleResult {
  angle: CoverageAngle;
  /** The words or part of the address that decided it. Null when nothing did, which means news. */
  because: string | null;
}

// Most certain first: how the outlet filed it, then how the headline is built, then what it talks about.
const ADDRESS: [CoverageAngle, RegExp][] = [
  ["opinion", /\/(?:commentisfree|opinions?|voices|editorials?|columnists?|leaders?|letters)\//i],
  ["live", /\/(?:live|liveblog|live-updates?)\//i],
  ["analysis", /\/analysis\//i],
  ["explainer", /\/(?:explainers?|esbest|indybest|news-and-advice)\//i],
];

const HEADLINE: [CoverageAngle, RegExp][] = [
  ["live", /[–—-]\s*(?:as it happened|(?:watch )?live)\s*$|\bas it happened\b|\bLIVE\b|\b[Ll]ive(?: updates| blog)?:|\blatest:|^the latest:|\b(?:updates|highlights):/],
  ["opinion", /^(?:opinion|comment|editorial|voices|letters?|the view from)\b\s*[:|]/i],
  ["analysis", /^analysis\b\s*[:|]|\bwhat (?:do|are) (?:the )?(?:analysts|experts)\b|\bwhat (?:happens|could happen|comes|might happen) next\b|\bwhat (?:it|this|that) (?:all )?means\b|^why\b.*\b(?:won['’]t|will|could|may|might)\b|\bfails? .*\btest\b|\bdoubles? down\b|\bexperts (?:sceptical|skeptical|divided|unconvinced)\b|\breckoning\b/i],
  ["explainer", /^(?:explained|explainer)\b|\bexplained\s*$|\bwhat (?:we|you need to|to) know\b|\bhere['’]s what\b|\bwhat['’]s behind\b|\beverything (?:we|you)\b|^(?:why|what|how|who|when|where|is|are|do|does|did|can|could|should|will)\b.*\?|^(?:why|how to|what to|who is|signs you)\b|[–—-] ?why (?:are|is|has|have|did|do|does)\b.*\?|^(?:the )?(?:\d+|five|ten|top \d+) best\b|^best\b|^all the\b|\btop \d+\b|^how the .+ (?:began|started|works)$|^from .+ to .+,|\bstretch(?:es)? back\b/i],
  ["reaction", /\b(?:react(?:s|ed|ion|ions)?|condemn(?:s|ed|ation|ations)?|denounc(?:es?|ed|ing)|slam(?:s|med)?|blasted|hits? (?:back|out)|hails?|backlash|outrage|outcry|tributes?|mourn(?:s|ed|ers)?|protest(?:s|ers)?|rall(?:y|ies) (?:planned|held)|demonstrations?|solidarity|damning verdict|criticis(?:es|ed)|prais(?:es|ed)|welcomes? (?:the )?(?:move|decision|ruling|strike|deal))\b|\b(?:can['’]t|cannot|refuses to|does not|won['’]t) (?:support|back|condemn)\b|\bspar over\b|\bdeeply concerned\b|\bcelebrate\b.*\bstrikes?\b|\burges? (?:the )?UN\b|\bnot seen\b|\bhasn['’]t seen\b/i],
];

export interface AngleGroup {
  angle: CoverageAngle;
  count: number;
  best: { storyId: string; title: string; sourceId: string; memeability: number | null };
}

/**
 * The angles within one story group, largest first. The best headline is the one with the most meme potential, then the
 * newest, so an agent can choose an angle on purpose.
 */
export function angleGroups(stories: { id: string; title: string; sourceId: string; canonicalUrl?: string | null; publishedAt?: string | null; fetchedAt: string; scores?: { memeability?: { score: number } } }[]): AngleGroup[] {
  const by = new Map<CoverageAngle, typeof stories>();
  for (const s of stories) {
    const { angle } = coverageAngle(s);
    by.set(angle, [...(by.get(angle) ?? []), s]);
  }
  const meme = (s: (typeof stories)[number]) => s.scores?.memeability?.score ?? -1;
  const at = (s: (typeof stories)[number]) => s.publishedAt ?? s.fetchedAt;
  return [...by.entries()]
    .map(([angle, list]) => {
      const best = [...list].sort((a, b) => meme(b) - meme(a) || at(b).localeCompare(at(a)) || a.id.localeCompare(b.id))[0]!;
      return { angle, count: list.length, best: { storyId: best.id, title: best.title, sourceId: best.sourceId, memeability: best.scores?.memeability?.score ?? null } };
    })
    .sort((a, b) => b.count - a.count || COVERAGE_ANGLES.indexOf(a.angle) - COVERAGE_ANGLES.indexOf(b.angle));
}

export function coverageAngle(story: { title: string; canonicalUrl?: string | null }): CoverageAngleResult {
  let path = "";
  try {
    if (story.canonicalUrl) path = new URL(story.canonicalUrl).pathname;
  } catch {
    path = "";
  }
  for (const [angle, re] of ADDRESS) {
    const m = re.exec(path);
    if (m) return { angle, because: m[0] };
  }
  // "Headline | Writer Name" is how The Guardian marks a column.
  const by = /\|\s*(\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+){1,2})\s*$/u.exec(story.title);
  if (by) return { angle: "opinion", because: `| ${by[1]}` };
  for (const [angle, re] of HEADLINE) {
    const m = re.exec(story.title);
    if (m) return { angle, because: m[0].slice(0, 80) };
  }
  return { angle: "news", because: null };
}
