/**
 * Decides whether two stories report the same event (PRJ-6079, PRJ-5871).
 * Settings were chosen on one hand-labelled window of real headlines and checked on another: see
 * `fixtures/evals/same-event-gold.json` and `docs/ops/SAME_EVENT_REPORT.md` (`npm run eval:same-event`).
 */
import { pairKeyFor, type Story } from "@biaslens/shared";
import { NEWS_WORD_COUNTS, NEWS_WORD_STORIES } from "./newsWords";
import { cannotLink, everydayWords, readEventFacts, type ConstraintFiring, type EventFacts } from "./eventConstraints";
import { strikeKey } from "./eventFrame";
import { extractEntitiesFromTexts, tokenize } from "./text";

/** Recorded on every group. Bump it when a rule or a number below changes. */
export const CLUSTERING_VERSION = "same-event-v4";

export const EVENT_MATCH = {
  /** The closest story in the group must be at least this similar... */
  minBest: 0.31,
  /** ...and the group as a whole this similar, so a chain of loosely linked stories cannot form. */
  minAverage: 0.2,
  /** The same two checks with rare words counting for more, which keeps separate events in one big story apart. */
  minBestRare: 0.18,
  minAverageRare: 0.08,
  /** Two stories must share this many specific words. "Man", "court" and "murder" are not specific. */
  minSharedSpecific: 2,
  windowHours: 72,
  /** Two headlines that only report the same strike join when they came out within this many hours of each other. */
  sameStrikeHours: 12,
} as const;

/** Common news words. Two stories that share only these are about the same kind of thing, not the same event. */
const COMMON = new Set(
  `man men woman women boy girl teen teenager person people child children family police officer court judge trial murder murdered
  murdering murderer kill killed killing dead death die died dies body found arrest arrested charge charged accuse accused suspicion
  suspect attack attacked injured hospital crash fire home house street city town country world year years day days week weekend month
  night today tomorrow yesterday morning new christmas boxing eve january february march april may june july august september october
  november december monday tuesday wednesday thursday friday saturday sunday first last best top next time times latest live update
  updates news report reports watch everything know need explained reveals revealed says said warns warning why what how who when where
  two three four five six seven ten one team club league premier cup match game season player players manager boss win wins goal star
  fans tv channel start uk british britain england london india indian government minister prime president pm party leader mp state
  election vote national international school student students work workers jobs money price prices cost sale deals sales open hours
  high major big set make makes take takes back get gets left right appear appears case after amid over following former old plan plans
  call calls issue issues hit hits help show shows life million thousands hundreds expert experts guide full list service services
  opening close transfer injury confirmed predicted lineup weather snow snowfall rain condition critical critically serious seriously`.split(/\s+/),
);
const COMMON_WEIGHT = 0.5;
const EXCERPT_WEIGHT = 0.5;
/** With fewer stories than this, a word used once or twice would look common. */
const MIN_CORPUS = 150;

/** Drops possessives and simple plurals, so "chancellor's" and "chancellors" both match "chancellor". */
export function singular(word: string): string {
  const w = word.replace(/['’](s)?$/, "");
  if (w.length <= 4) return w;
  if (w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (/(ss|us|is)$/.test(w)) return w;
  if (/(ches|shes|xes|sses)$/.test(w)) return w.slice(0, -2);
  return w.endsWith("s") ? w.slice(0, -1) : w;
}

let usual: Map<string, number> | null = null;
function usualShare(): Map<string, number> {
  if (usual) return usual;
  usual = new Map();
  for (const line of NEWS_WORD_COUNTS.trim().split("\n")) {
    const [count, ...words] = line.split(" ");
    for (const w of words) usual.set(w, Number(count) / NEWS_WORD_STORIES);
  }
  return usual;
}

export interface EventFeatures {
  ms: number;
  words: Set<string>;
  titleWords: Set<string>;
  specific: Set<string>;
  entities: Set<string>;
  weights: Map<string, number>;
  norm: number;
  titleWeights: Map<string, number>;
  titleNorm: number;
  /** Same key, same event: see strikeKey. */
  sameAs: string | null;
  /** Read on first use: only stories alike enough to join are checked for constraints. */
  facts: () => EventFacts;
  /** Shared by every story read together. */
  ordinary: () => ReadonlySet<string>;
}

function once<T>(make: () => T): () => T {
  let made: { value: T } | null = null;
  return () => (made ??= { value: make() }).value;
}

/** Reads each story once. Comparing them afterwards only looks words up. */
export function buildEventFeatures(stories: Pick<Story, "title" | "excerpt">[], timeOf: (index: number) => number): EventFeatures[] {
  const ordinary = once(() => everydayWords(stories, singular));
  const features = stories.map((s, i): EventFeatures => {
    const words = new Set(tokenize(`${s.title} ${s.excerpt ?? ""}`).map(singular));
    return {
      ms: timeOf(i),
      words,
      titleWords: new Set(tokenize(s.title).map(singular)),
      specific: new Set([...words].filter((w) => w.length > 2 && !COMMON.has(w) && !/^\d+$/.test(w))),
      entities: extractEntitiesFromTexts([s.title, s.excerpt ?? ""]),
      weights: new Map(),
      norm: 1,
      titleWeights: new Map(),
      titleNorm: 1,
      sameAs: strikeKey(s.title),
      facts: once(() => readEventFacts(s.title, s.excerpt ?? "", singular)),
      ordinary,
    };
  });
  const usedIn = new Map<string, number>();
  for (const f of features) for (const w of f.words) usedIn.set(w, (usedIn.get(w) ?? 0) + 1);
  const corpus = Math.max(MIN_CORPUS, features.length) + 1;
  // A word is common if it is common now ("Cuba" in the week of the strikes) or common in news generally.
  const share = (w: string) => Math.max(((usedIn.get(w) ?? 0) + 0.5) / corpus, usualShare().get(w) ?? 0);
  const rarity = (w: string) => -Math.log(share(w)) * (COMMON.has(w) ? COMMON_WEIGHT : 1);
  for (const f of features) {
    for (const w of f.words) f.weights.set(w, rarity(w) * (f.titleWords.has(w) ? 1 : EXCERPT_WEIGHT));
    for (const w of f.titleWords) f.titleWeights.set(w, rarity(w));
    f.norm = length(f.weights);
    f.titleNorm = length(f.titleWeights);
  }
  return features;
}

function length(v: Map<string, number>): number {
  let sum = 0;
  for (const x of v.values()) sum += x * x;
  return Math.sqrt(sum) || 1;
}

function shared(a: Set<string>, b: Set<string>): number {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let n = 0;
  for (const x of small) if (large.has(x)) n++;
  return n;
}

function cosine(a: Map<string, number>, aNorm: number, b: Map<string, number>, bNorm: number): number {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let sum = 0;
  for (const [w, x] of small) {
    const y = large.get(w);
    if (y !== undefined) sum += x * y;
  }
  return sum / (aNorm * bNorm);
}

/** Word overlap, shared names and closeness in time, 0 to 1. */
export function plainSimilarity(a: EventFeatures, b: EventFeatures): number {
  const common = shared(a.words, b.words);
  if (!common) return 0;
  const names = shared(a.entities, b.entities);
  const allNames = a.entities.size + b.entities.size - names;
  const hours = Math.abs(a.ms - b.ms) / 3600_000;
  return (0.6 * common) / Math.min(a.words.size, b.words.size) + (allNames ? (0.25 * names) / allNames : 0) + 0.15 * Math.exp(-hours / 12);
}

/** Similarity with rare words counting for more, 0 to 1. */
export function rareWordSimilarity(a: EventFeatures, b: EventFeatures): number {
  return 0.3 * cosine(a.titleWeights, a.titleNorm, b.titleWeights, b.titleNorm) + 0.7 * cosine(a.weights, a.norm, b.weights, b.norm);
}

/** How well a story fits a group, or null if it does not belong. */
export function fitToGroup(story: EventFeatures, group: EventFeatures[], minBest: number = EVENT_MATCH.minBest): number | null {
  if (story.sameAs && group.some((m) => m.sameAs === story.sameAs && Math.abs(m.ms - story.ms) <= EVENT_MATCH.sameStrikeHours * 3600_000)) return 2;
  // A report of a strike and one country's reaction to it are separate events.
  if (story.sameAs && group.some((m) => m.sameAs && m.sameAs !== story.sameAs)) return null;
  let best = 0;
  let sum = 0;
  let bestRare = 0;
  let sumRare = 0;
  for (const member of group) {
    let plain = plainSimilarity(story, member);
    if (plain >= 0.15 && shared(story.specific, member.specific) < EVENT_MATCH.minSharedSpecific) plain = 0.15;
    const rare = rareWordSimilarity(story, member);
    best = Math.max(best, plain);
    bestRare = Math.max(bestRare, rare);
    sum += plain;
    sumRare += rare;
  }
  const average = sum / group.length;
  const averageRare = sumRare / group.length;
  if (best < minBest || average < EVENT_MATCH.minAverage || bestRare < EVENT_MATCH.minBestRare || averageRare < EVENT_MATCH.minAverageRare) return null;
  return average + averageRare;
}

/** The first thing that rules a story out of a group, however alike the wording (PRJ-5632). */
export function ruledOut(story: EventFeatures, group: EventFeatures[]): ConstraintFiring | null {
  for (const member of group) {
    const firing = cannotLink(story.facts(), member.facts(), story.ordinary());
    if (firing) return firing;
  }
  return null;
}

/** Finds groups worth comparing: those with a member that shares enough specific words. The rest can never match. */
export class GroupIndex {
  private readonly byWord = new Map<string, { group: number; member: number }[]>();
  private nextMember = 0;

  add(group: number, features: EventFeatures): void {
    const entry = { group, member: this.nextMember++ };
    for (const w of features.sameAs ? [...features.specific, `=${features.sameAs}`] : features.specific) {
      const list = this.byWord.get(w);
      if (list) list.push(entry);
      else this.byWord.set(w, [entry]);
    }
  }

  candidates(features: EventFeatures): number[] {
    const counts = new Map<number, number>();
    const groups = new Set<number>();
    for (const w of features.specific) {
      for (const { group, member } of this.byWord.get(w) ?? []) {
        const n = (counts.get(member) ?? 0) + 1;
        counts.set(member, n);
        if (n >= EVENT_MATCH.minSharedSpecific) groups.add(group);
      }
    }
    if (features.sameAs) for (const { group } of this.byWord.get(`=${features.sameAs}`) ?? []) groups.add(group);
    return [...groups].sort((a, b) => a - b);
  }
}

export interface MergeCandidate {
  clusterIds: [string, string];
  /** The closest story from each group. */
  storyIds: [string, string];
  /** 0 to 1. How alike the two closest stories are. */
  similarity: number;
  /** 0 to 1. How alike every story in one group is to every story in the other. */
  average: number;
  sharedNames: string[];
  sharedWords: string[];
}

/**
 * When two whole groups are worth joining (PRJ-5631). Chosen on the tuning headlines, where it helps. The check set is unchanged by it.
 * On 1,837 real stories grouped from scratch it finds 10 pairs, about 7 of them right: good enough to suggest, not to apply.
 */
export const MERGE_SUGGEST = { version: "group-repair-v2", minClosest: 0.4, minAverage: 0.25 } as const;

/**
 * Separate groups that may be about one event, best match first. For a person to judge, never merged from here (PRJ-5956).
 * Pairs in `apart` (as pairKeyFor writes them) are never suggested.
 */
export function mergeCandidates(
  stories: Pick<Story, "id" | "title" | "excerpt" | "publishedAt" | "fetchedAt" | "clusterId">[],
  opts: { now: Date; limit?: number; apart?: ReadonlySet<string> },
): MergeCandidate[] {
  const at = (s: (typeof stories)[number]) => Date.parse(s.publishedAt ?? s.fetchedAt);
  const since = opts.now.getTime() - EVENT_MATCH.windowHours * 3600_000;
  const recent = stories.filter((s) => s.clusterId && at(s) >= since);
  const features = buildEventFeatures(recent, (i) => at(recent[i]!));
  const similarity = (i: number, j: number) => (plainSimilarity(features[i]!, features[j]!) + rareWordSimilarity(features[i]!, features[j]!)) / 2;
  const groups = new Map<string, number[]>();
  recent.forEach((s, i) => {
    const members = groups.get(s.clusterId!);
    if (members) members.push(i);
    else groups.set(s.clusterId!, [i]);
  });
  const keys = new Map([...groups].map(([id, members]) => [id, new Set(members.flatMap((i) => features[i]!.sameAs ?? []))]));
  // A strike and a reaction to it are never offered as one event, nor are two countries' reactions.
  const differ = (a: string, b: string) => [...keys.get(a)!].some((k) => [...keys.get(b)!].some((other) => other !== k));
  const index = new GroupIndex();
  const closest = new Map<string, { a: number; b: number; similarity: number }>();
  recent.forEach((story, i) => {
    for (const j of index.candidates(features[i]!)) {
      const other = recent[j]!;
      if (other.clusterId === story.clusterId || differ(story.clusterId!, other.clusterId!)) continue;
      const key = pairKeyFor(story.clusterId!, other.clusterId!);
      if (opts.apart?.has(key)) continue;
      const alike = similarity(i, j);
      if (alike < MERGE_SUGGEST.minClosest || alike <= (closest.get(key)?.similarity ?? 0) || ruledOut(features[i]!, [features[j]!])) continue;
      closest.set(key, { a: j, b: i, similarity: alike });
    }
    index.add(i, features[i]!);
  });
  const round = (n: number) => Math.min(1, Math.round(n * 100) / 100);
  const both = (x: Set<string>, y: Set<string>) => [...x].filter((w) => y.has(w)).slice(0, 8);
  return [...closest.entries()]
    .map(([key, pair]) => {
      const [left, right] = [groups.get(recent[pair.a]!.clusterId!)!, groups.get(recent[pair.b]!.clusterId!)!];
      let sum = 0;
      for (const i of left) for (const j of right) sum += similarity(i, j);
      return { key, ...pair, average: sum / (left.length * right.length) };
    })
    .filter((c) => c.average >= MERGE_SUGGEST.minAverage)
    .sort((x, y) => y.average - x.average || x.key.localeCompare(y.key))
    .slice(0, opts.limit ?? 50)
    .map((c) => ({
      clusterIds: [recent[c.a]!.clusterId!, recent[c.b]!.clusterId!],
      storyIds: [recent[c.a]!.id, recent[c.b]!.id],
      similarity: round(c.similarity),
      average: round(c.average),
      sharedNames: both(features[c.a]!.entities, features[c.b]!.entities),
      sharedWords: both(features[c.a]!.specific, features[c.b]!.specific),
    }));
}
