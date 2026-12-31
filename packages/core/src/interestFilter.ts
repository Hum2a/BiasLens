/**
 * Pre-save interestingness filter for incoming stories.
 *
 * Runs entirely in memory using BiasLens's existing local scoring (sentiment, emotions,
 * UK relevance, memeability, check-worthiness, controversy, topics, and multi-outlet
 * corroboration) — zero paid AI API calls.
 *
 * Design goals:
 * - Drop obvious filler (lottery results, horoscopes, Wordle/crossword hints, shopping deals,
 *   routine TV/streaming/event listings, betting odds, routine weather, thin stub rewrites).
 * - Keep significant hard news even when its sentiment is completely neutral (politics,
 *   economy, courts, NHS, conflict, official UK stats, major incidents).
 * - Keep multi-outlet stories (>= 2 distinct publishers) so bias comparison always has
 *   coverage from multiple perspectives, unless the item is pure filler (e.g. lottery numbers).
 * - Never drop a story that is already stored: it costs nothing to see again, and its headline may have changed.
 * - Always keep recent releases from official bodies: reports are checked against them (primarySource.ts).
 * - Record only aggregate keep/drop counts, never a row per dropped story.
 */
import type { Story, StoryCluster } from "@biaslens/shared";
import { scoreSentiment } from "./sentiment";
import { computeUkRelevance } from "./ukRelevance";
import { classifyTopics } from "./topics";
import { OFFICIAL_BODIES } from "./primarySource";

export const INTEREST_FILTER_VERSION = "interest-v2";
export const DEFAULT_INTEREST_MIN_SCORE = 40;
export const DEFAULT_INTEREST_MAX_STORIES_PER_RUN = 400;

export type InterestDropReason = "filler" | "low_score" | "run_cap" | "too_old";

export interface InterestFilterOptions {
  enabled?: boolean;
  /** Minimum interestingness score (0..100) to keep a story. Default: 35. */
  minScore?: number;
  /** Maximum new stories kept in one ingestion run (top-scoring kept first). Default: 400. */
  maxStoriesPerRun?: number;
}

export interface InterestFilterContext {
  /** True for a story that is already stored. It is always kept and does not count towards the limit. */
  isStored?: (story: Story) => boolean;
  /** Stories published before this are past retention: they would be saved and deleted in the same update. */
  oldestIso?: string;
}

export interface InterestEvaluation {
  storyId: string;
  score: number;
  keep: boolean;
  reason: "kept" | InterestDropReason;
  fillerMatched: string | null;
  hardNews: boolean;
  multiOutlet: boolean;
  components: {
    base: number;
    sentimentSignal: number;
    scoreSignal: number;
    ukRelevance: number;
    corroboration: number;
    hardNewsBoost: number;
    fillerPenalty: number;
    thinPenalty: number;
  };
}

export interface InterestFilterStats {
  version: string;
  enabled: boolean;
  threshold: number;
  maxStoriesPerRun: number;
  evaluated: number;
  kept: number;
  dropped: number;
  droppedByReason: Record<InterestDropReason, number>;
}

export interface InterestFilterResult {
  stories: Story[];
  clusters: StoryCluster[];
  stats: InterestFilterStats;
  /** Feeds that lost a story to the per-run limit. They must be read in full next time, or the story is never seen again. */
  cappedFeedIds: string[];
  /** In-memory evaluations for dry runs and tests; never persisted per story. */
  evaluations: InterestEvaluation[];
}

interface FillerRule {
  label: string;
  pattern: RegExp;
  /** Hard filler (e.g. lottery numbers, horoscopes) is dropped even if multiple outlets publish it. */
  hard: boolean;
  penalty: number;
}

const FILLER_RULES: FillerRule[] = [
  {
    label: "lottery_results",
    pattern: /\b(euromillions|thunderball|set for life|powerball|mega millions|national lottery|lotto)\b.*\b(results?|numbers?|winning|draw|jackpot)\b|\b(winning numbers|lottery results|lotto results)\b/i,
    hard: true,
    penalty: 70,
  },
  {
    label: "horoscope_astrology",
    pattern: /\b(daily horoscope|horoscope for|horoscopes?:|zodiac signs?|tarot reading|astrology forecast)\b/i,
    hard: true,
    penalty: 70,
  },
  {
    label: "puzzle_hints",
    pattern: /\b(wordle|connections|strands|quordle|nyt mini|crossword|sudoku)\b.*\b(hints?|answers?|clues?|today|solution|solved)\b|\btoday'?s (wordle|connections|crossword)\b/i,
    hard: true,
    penalty: 65,
  },
  {
    label: "shopping_deals",
    pattern: /\b(best deals?|discount codes?|promo codes?|voucher codes?|black friday deals?|prime day deals?|boxing day deals?|january sales? deals?|cheapest places? to buy|where to buy|best .{1,30} to buy|save \d+% on|affiliate|price drop on)\b/i,
    hard: true,
    penalty: 60,
  },
  {
    label: "betting_fantasy",
    pattern: /\b(free bets?|betting tips?|betting odds|accumulator tips?|fantasy football|fpl tips?|supercomputer predicts|bookies' odds)\b/i,
    hard: true,
    penalty: 55,
  },
  {
    label: "routine_listings",
    pattern: /\b(how to watch|what time is|tv channel|live stream|where to catch|where to watch|tv guide|what'?s on tv|streaming guide|fireworks in your city|new on netflix|leaving netflix)\b/i,
    hard: false,
    penalty: 50,
  },
  {
    label: "routine_sports_live",
    pattern: /\b(day (one|two|three|four|five|[1-5])\s*[–—-]\s*live|as it happened|live updates?:.*\b(test|match|race|gp|open|cup)\b|line honours in|pre-?season friendly|team news and predicted line-?ups?)\b/i,
    hard: false,
    penalty: 40,
  },
  {
    label: "routine_weather",
    pattern: /\b(today'?s weather|weekend weather forecast|cold wave conditions|mild weather expected|sunny spells|light showers expected)\b/i,
    hard: false,
    penalty: 35,
  },
  {
    label: "lifestyle_fluff",
    pattern: /\b(i tried|i spoke to no one|what i learned from|recipe of the day|simple trick to|this one hack|celebrity style|red carpet looks?|best dressed|quiz of the week|in pictures:|photos of the week)\b/i,
    hard: false,
    penalty: 40,
  },
];

const SEVERE_WEATHER_OVERRIDE = /\b(amber warning|red warning|met office warning|evacuat|flooding|flood protection|storm|hurricane|typhoon|cyclone|wildfire|earthquake|tsunami|fatal|deaths?|killed|emergency|monster storms?)\b/i;

const HARD_NEWS_TOPICS = new Set([
  "politics",
  "economy",
  "world",
  "uk",
  "health",
  "justice",
  "crime",
  "emergencies",
  "climate",
  "science",
  "tech",
  "housing",
  "education",
  "energy",
  "transport",
  "defence",
  "media",
]);

const HARD_NEWS_CUES = /\b(parliament|commons|lords|downing street|whitehall|chancellor|prime minister|minister|cabinet|mp|mps|election|referendum|budget|inflation|bank of england|interest rates?|gdp|ons|dwp|universal credit|state pension|nhs|strike|union|court|supreme court|tribunal|charged|arrested|jailed|prison|police|inquest|inquiry|regulator|ofcom|ofgem|cma|sanctions?|ceasefire|airstrikes?|strikes on|military|war|invasion|treaty|tariff|trade deal|protest|refugee|asylum|immigration|data centre|nuclear|ai regulation|cyberattack|outage|recall|investigation|whistleblower|trafficking|measles|outbreak|epidemic|pandemic|bushfires?|wildfires?|floods?|earthquake|drought|famine|us strikes|airstrike)\b/i;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function resolveInterestFilterOptions(env: Record<string, string | undefined> = {}): Required<InterestFilterOptions> {
  const minRaw = Number(env.INTEREST_MIN_SCORE ?? "");
  const capRaw = Number(env.INTEREST_MAX_STORIES_PER_RUN ?? "");
  return {
    enabled: env.INTEREST_FILTER_ENABLED !== "false",
    minScore: Number.isFinite(minRaw) && minRaw >= 0 && minRaw <= 100 ? minRaw : DEFAULT_INTEREST_MIN_SCORE,
    maxStoriesPerRun: Number.isFinite(capRaw) && capRaw > 0 ? Math.floor(capRaw) : DEFAULT_INTEREST_MAX_STORIES_PER_RUN,
  };
}

/** Score a single story's interestingness (0..100) using local signals only. */
export function evaluateStoryInterest(
  story: Story,
  ctx: { distinctSources?: number; clusterSize?: number; minScore?: number } = {},
): InterestEvaluation {
  const title = story.title ?? "";
  const excerpt = story.excerpt ?? "";
  const combined = `${title} ${excerpt}`.trim();
  const minScore = ctx.minScore ?? DEFAULT_INTEREST_MIN_SCORE;
  const distinctSources = Math.max(1, ctx.distinctSources ?? 1);
  const multiOutlet = distinctSources >= 2;

  // 1. Filler check
  let matchedFiller: FillerRule | null = null;
  for (const rule of FILLER_RULES) {
    if (rule.pattern.test(combined)) {
      if (rule.label === "routine_weather" && SEVERE_WEATHER_OVERRIDE.test(combined)) continue;
      matchedFiller = rule;
      break;
    }
  }

  // 2. Sentiment & emotional intensity (existing local scorer)
  const sent = scoreSentiment(title);
  const absSentiment = Math.abs(sent.score); // 0..100
  const emotionCharge = Math.max(
    story.scores?.emotions?.eventCharge ?? 0,
    story.scores?.emotions?.framingCharge ?? 0,
  );
  const sentimentSignal = Math.round(clamp(absSentiment * 0.2 + sent.intensity * 0.1 + emotionCharge * 0.15, 0, 22));

  // 3. Existing local Story.scores (memeability, virality, checkWorthiness, controversy, bias strength)
  const sc = story.scores;
  const meme = sc?.memeability?.score ?? 0;
  const viral = sc?.virality?.score ?? 0;
  const checkWorthy = sc?.checkWorthiness?.score ?? 0;
  const controversy = sc?.controversy?.band === "high" ? 80 : sc?.controversy?.band === "medium" ? 50 : sc?.controversy?.band === "low" ? 15 : 0;
  const biasStrength = Math.abs(sc?.bias?.score ?? 0) * (sc?.bias?.confidence ?? 0.3);
  const scoreSignal = Math.round(
    clamp(
      Math.max(meme, viral) * 0.2 + checkWorthy * 0.2 + controversy * 0.15 + biasStrength * 0.1,
      0,
      25,
    ),
  );

  // 4. UK relevance (existing local scorer)
  const uk = computeUkRelevance(combined);
  const ukRelevance = Math.round(clamp(uk.score * 0.18, 0, 18));

  // 5. Multi-outlet corroboration (protects stories needed for bias comparison)
  const corroboration = distinctSources >= 3 ? 35 : distinctSources === 2 ? 25 : 0;

  // 6. Hard-news / civic significance boost (keeps neutral significant news)
  const topics = story.topics?.length ? story.topics : classifyTopics(combined);
  const hasHardTopic = topics.some((t) => HARD_NEWS_TOPICS.has(t.toLowerCase()));
  const hasHardCue = HARD_NEWS_CUES.test(combined);
  const hardNews = hasHardCue || (hasHardTopic && title.length >= 35);
  const hardNewsBoost = hasHardCue ? 22 : hasHardTopic ? 12 : 0;

  // 7. Thin rewrite / stub penalty (single-source very short headline with no real excerpt)
  const isThin = !multiOutlet && title.trim().length < 32 && excerpt.trim().length < 25;
  const thinPenalty = isThin ? 15 : 0;

  // 8. Filler penalty
  const fillerPenalty = matchedFiller ? matchedFiller.penalty : 0;

  const base = 18;
  const raw = base + sentimentSignal + scoreSignal + ukRelevance + corroboration + hardNewsBoost - fillerPenalty - thinPenalty;
  const score = Math.round(clamp(raw, 0, 100));

  let keep = score >= minScore;
  let reason: "kept" | InterestDropReason = keep ? "kept" : matchedFiller ? "filler" : "low_score";

  // Hard filler is always dropped even if multi-outlet or upbeat sentiment
  if (matchedFiller?.hard) {
    keep = false;
    reason = "filler";
  }

  return {
    storyId: story.id,
    score,
    keep,
    reason,
    fillerMatched: matchedFiller?.label ?? null,
    hardNews,
    multiOutlet,
    components: {
      base,
      sentimentSignal,
      scoreSignal,
      ukRelevance,
      corroboration,
      hardNewsBoost,
      fillerPenalty,
      thinPenalty,
    },
  };
}

/**
 * Filter incoming stories and clusters in memory before writing to Neon/D1.
 * Preserves multi-outlet clusters when applying per-run caps and never deletes stored rows.
 */
export function filterStoriesByInterest(
  stories: Story[],
  clusters: StoryCluster[],
  opts: InterestFilterOptions = {},
  ctx: InterestFilterContext = {},
): InterestFilterResult {
  const enabled = opts.enabled ?? true;
  const threshold = opts.minScore ?? DEFAULT_INTEREST_MIN_SCORE;
  const maxStoriesPerRun = opts.maxStoriesPerRun ?? DEFAULT_INTEREST_MAX_STORIES_PER_RUN;

  const droppedByReason: Record<InterestDropReason, number> = { filler: 0, low_score: 0, run_cap: 0, too_old: 0 };

  if (!enabled || stories.length === 0) {
    return {
      stories,
      clusters,
      cappedFeedIds: [],
      evaluations: [],
      stats: {
        version: INTEREST_FILTER_VERSION,
        enabled,
        threshold,
        maxStoriesPerRun,
        evaluated: stories.length,
        kept: stories.length,
        dropped: 0,
        droppedByReason,
      },
    };
  }

  // Build cluster context (distinct outlets & member count) per story
  const clusterByStory = new Map<string, StoryCluster>();
  for (const c of clusters) {
    for (const aid of c.articleIds) clusterByStory.set(aid, c);
  }
  const sourceCountByCluster = new Map<string, number>();
  for (const c of clusters) {
    sourceCountByCluster.set(c.id, new Set(c.sourceIds ?? []).size || 1);
  }

  const evaluations = stories.map((s) => {
    const c = (s.clusterId ? clusters.find((cl) => cl.id === s.clusterId) : undefined) ?? clusterByStory.get(s.id);
    const distinctSources = c ? (sourceCountByCluster.get(c.id) ?? 1) : 1;
    const clusterSize = c ? c.articleIds.length : 1;
    const ev = evaluateStoryInterest(s, { distinctSources, clusterSize, minScore: threshold });
    if (ctx.oldestIso && s.publishedAt && Date.parse(s.publishedAt) < Date.parse(ctx.oldestIso)) return { ...ev, keep: false, reason: "too_old" as const };
    if (ctx.isStored?.(s) || (OFFICIAL_BODIES[s.sourceId] && ev.reason === "low_score")) return { ...ev, keep: true, reason: "kept" as const };
    return ev;
  });

  const evalById = new Map(evaluations.map((e) => [e.storyId, e]));
  let keptStories = stories.filter((s) => evalById.get(s.id)?.keep);

  // Enforce per-run cap: keep highest-scoring stories, prioritizing multi-outlet stories first on ties
  const counted = keptStories.filter((s) => !ctx.isStored?.(s) && !OFFICIAL_BODIES[s.sourceId]);
  const cappedFeeds = new Set<string>();
  if (counted.length > maxStoriesPerRun) {
    const ranked = counted.sort((a, b) => {
      const ea = evalById.get(a.id)!;
      const eb = evalById.get(b.id)!;
      if (eb.score !== ea.score) return eb.score - ea.score;
      if (Number(eb.multiOutlet) !== Number(ea.multiOutlet)) return Number(eb.multiOutlet) - Number(ea.multiOutlet);
      return a.id.localeCompare(b.id);
    });
    for (const s of ranked.slice(maxStoriesPerRun)) {
      const ev = evalById.get(s.id)!;
      ev.keep = false;
      ev.reason = "run_cap";
      cappedFeeds.add(s.feedId);
    }
    keptStories = keptStories.filter((s) => evalById.get(s.id)!.keep);
  }

  for (const ev of evaluations) {
    if (!ev.keep && ev.reason !== "kept") droppedByReason[ev.reason]++;
  }

  const keptIds = new Set(keptStories.map((s) => s.id));
  const incomingIds = new Set(stories.map((s) => s.id));
  // Keep clusters that still have at least one kept incoming story (or existing stored stories not in this dropped batch)
  const keptClusters: StoryCluster[] = [];
  for (const c of clusters) {
    const remainingIds = c.articleIds.filter((id) => !incomingIds.has(id) || keptIds.has(id));
    if (remainingIds.length === 0) continue;
    const repId = remainingIds.includes(c.representativeArticleId) ? c.representativeArticleId : remainingIds[0];
    keptClusters.push({ ...c, articleIds: remainingIds, representativeArticleId: repId });
  }

  return {
    stories: keptStories,
    clusters: keptClusters,
    cappedFeedIds: [...cappedFeeds],
    evaluations,
    stats: {
      version: INTEREST_FILTER_VERSION,
      enabled,
      threshold,
      maxStoriesPerRun,
      evaluated: stories.length,
      kept: keptStories.length,
      dropped: stories.length - keptStories.length,
      droppedByReason,
    },
  };
}
