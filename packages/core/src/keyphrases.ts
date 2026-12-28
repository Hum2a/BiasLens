/** Keyphrase extraction and windowed trending terms with boilerplate/source filtering (PRJ-5691). */
import type { Story, StoryCluster } from "@biaslens/shared";

export const KEYPHRASE_VERSION = "keyphrases-v1";

export interface Keyphrase {
  term: string;
  score: number;
  count: number;
}

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by", "can", "could", "did", "do", "does",
  "for", "from", "had", "has", "have", "he", "her", "here", "him", "his", "how", "i", "if", "in", "into", "is",
  "it", "its", "just", "may", "me", "might", "more", "most", "must", "my", "no", "not", "of", "on", "one", "only",
  "or", "other", "our", "out", "over", "said", "same", "say", "says", "she", "should", "so", "some", "such", "than",
  "that", "the", "their", "them", "then", "there", "these", "they", "this", "those", "through", "to", "too", "two",
  "under", "up", "very", "was", "we", "were", "what", "when", "where", "which", "while", "who", "why", "will",
  "with", "would", "you", "your", "after", "before", "amid", "about", "also", "new", "first", "last", "three",
  "over", "off", "per", "via", "against", "between", "during", "without", "within", "since", "until", "still",
]);

const BOILERPLATE_WORDS = new Set([
  "latest", "breaking", "news", "update", "updates", "live", "report", "reports", "reported", "reporting",
  "watch", "read", "full", "story", "stories", "top", "click", "here", "video", "photos", "analysis", "explainer",
  "opinion", "editorial", "recap", "roundup", "bulletin", "headlines", "minute", "minutes", "today", "yesterday",
  "tomorrow", "week", "morning", "evening", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
  "sunday", "according", "sources", "exclusive", "confirmed", "officials",
]);

const DEFAULT_OUTLET_TOKENS = new Set([
  "bbc", "guardian", "reuters", "associated", "press", "cnn", "sky", "independent", "standard", "metro", "npr",
  "jazeera", "abc", "rnz", "hindu", "express", "hindustan", "times", "afp", "bloomberg", "news", "newsroom",
  "wire", "itv", "cnbc", "politico", "axios", "telegraph", "mirror", "sun", "observer",
]);

const BOILERPLATE_PHRASES = new Set([
  "latest news", "breaking news", "news update", "latest update", "live updates", "full story", "read more",
  "top stories", "news report", "report says", "according to reports", "click here", "watch live", "news headlines",
]);

function tokenizeRaw(text: string): string[] {
  return (text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function isBoilerplatePhrase(phrase: string, tokens: string[]): boolean {
  if (BOILERPLATE_PHRASES.has(phrase)) return true;
  if (tokens.every((t) => BOILERPLATE_WORDS.has(t))) return true;
  return false;
}

/**
 * Extract deterministic keyphrases (1–3 word n-grams) from one or more texts.
 * Filters boilerplate phrases/words and source/outlet names; returns ranked terms with scores/counts.
 */
export function extractKeyphrases(
  texts: string[],
  opts: { max?: number; excludeTerms?: string[] } = {},
): Keyphrase[] {
  const max = opts.max ?? 8;
  const excludedTokens = new Set<string>(DEFAULT_OUTLET_TOKENS);
  for (const ex of opts.excludeTerms ?? []) {
    for (const tok of tokenizeRaw(ex)) {
      if (tok.length >= 2) excludedTokens.add(tok);
    }
  }
  const counts = new Map<string, number>();
  for (const text of texts) {
    if (!text) continue;
    const tokens = tokenizeRaw(text);
    const isContent = (t: string) => t.length >= 3 && /[a-z]/.test(t) && !STOPWORDS.has(t) && !BOILERPLATE_WORDS.has(t) && !excludedTokens.has(t) && !/^\d+$/.test(t);
    for (let n = 1; n <= 3; n++) {
      for (let i = 0; i + n <= tokens.length; i++) {
        const win = tokens.slice(i, i + n);
        if (!isContent(win[0]) || !isContent(win[win.length - 1])) continue;
        if (win.some((t) => excludedTokens.has(t) && t !== "news")) continue;
        if (win.length > 1 && win.some((t) => STOPWORDS.has(t) && t.length > 2 && !["of", "in", "on", "for", "to", "and"].includes(t))) continue;
        const phrase = win.join(" ");
        if (phrase.length < 3) continue;
        if (isBoilerplatePhrase(phrase, win)) continue;
        counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
      }
    }
  }
  const out: Keyphrase[] = [];
  for (const [term, count] of counts.entries()) {
    const n = term.split(" ").length;
    const lengthWeight = n === 1 ? 1 : n === 2 ? 1.6 : 2.0;
    out.push({ term, score: Math.round(count * lengthWeight * 100) / 100, count });
  }
  out.sort((a, b) => b.score - a.score || b.count - a.count || b.term.length - a.term.length || a.term.localeCompare(b.term));
  return out.slice(0, max);
}

export interface TrendingTerm {
  term: string;
  recentCount: number;
  baselineCount: number;
  velocity: number;
  /** velocity × recentCount: favours terms picking up across multiple recent clusters over one-off noise. */
  trendScore: number;
  clusterIds: string[];
  exampleHeadline: string | null;
  provenance: {
    version: string;
    rule: string;
    windowHours: number;
    baselineHours: number;
    computedAt: string;
  };
}

/**
 * Compute windowed trending terms across clusters: recent window vs previous baseline window.
 * Trends require at least one recent occurrence; boilerplate and source names are filtered.
 */
export function computeTrendingTerms(input: {
  clusters: StoryCluster[];
  storiesById: Map<string, Story>;
  now: Date;
  windowHours?: number;
  baselineHours?: number;
  limit?: number;
  excludeTerms?: string[];
}): TrendingTerm[] {
  const windowHours = input.windowHours ?? 24;
  const baselineHours = input.baselineHours ?? 24;
  const limit = input.limit ?? 10;
  const windowMs = windowHours * 3600_000;
  const nowMs = input.now.getTime();
  const buckets = new Map<
    string,
    { recent: Set<string>; baseline: Set<string>; example: string | null; clusters: Set<string> }
  >();
  for (const cluster of input.clusters) {
    const members = cluster.articleIds.map((id) => input.storiesById.get(id)).filter((s): s is Story => Boolean(s));
    if (!members.length) continue;
    const latest = Math.max(
      ...members.map((m) => {
        const t = Date.parse(m.publishedAt ?? m.fetchedAt ?? "");
        return Number.isFinite(t) ? t : NaN;
      }).filter((t) => Number.isFinite(t)),
    );
    if (!Number.isFinite(latest)) continue;
    const age = nowMs - latest;
    let bucket: "recent" | "baseline" | null = null;
    if (age >= 0 && age <= windowMs) bucket = "recent";
    else if (age > windowMs && age <= windowMs + baselineHours * 3600_000) bucket = "baseline";
    if (!bucket) continue;
    const texts = members.map((m) => m.title);
    const phrases = extractKeyphrases(texts, {
      max: 40,
      excludeTerms: [...(input.excludeTerms ?? []), ...members.flatMap((m) => [m.sourceId, m.feedId])],
    });
    for (const p of phrases) {
      let b = buckets.get(p.term);
      if (!b) {
        b = { recent: new Set(), baseline: new Set(), example: null, clusters: new Set() };
        buckets.set(p.term, b);
      }
      b[bucket].add(cluster.id);
      b.clusters.add(cluster.id);
      if (bucket === "recent" && !b.example) b.example = members[0]?.title ?? null;
    }
  }
  const result: TrendingTerm[] = [];
  for (const [term, b] of buckets.entries()) {
    const recentCount = b.recent.size;
    const baselineCount = b.baseline.size;
    if (recentCount < 1) continue;
    const velocity = Math.round(((recentCount + 0.5) / (baselineCount + 0.5)) * 100) / 100;
    result.push({
      term,
      recentCount,
      baselineCount,
      velocity,
      trendScore: Math.round(velocity * recentCount * 100) / 100,
      clusterIds: [...b.recent].sort(),
      exampleHeadline: b.example,
      provenance: {
        version: KEYPHRASE_VERSION,
        rule: "recent clusters in window / (previous baseline window + 0.5) smoothing; boilerplate & source names excluded",
        windowHours,
        baselineHours,
        computedAt: input.now.toISOString(),
      },
    });
  }
  result.sort(
    (a, b) => b.trendScore - a.trendScore || b.velocity - a.velocity || b.recentCount - a.recentCount || a.term.localeCompare(b.term),
  );
  return result.slice(0, limit);
}
