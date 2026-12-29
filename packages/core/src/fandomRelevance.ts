/** Fandom relevance: community size/cadence weighting, deep-cut vs surface, spoiler/canon flags (PRJ-5802). */
export const FANDOM_VERSION = "fandom-v1";

export interface FandomCommunityDef {
  id: string;
  name: string;
  communitySize: number;
  postingCadencePerHour: number;
  terms: string[];
  deepTerms: string[];
}

export const FANDOM_COMMUNITIES: FandomCommunityDef[] = [
  {
    id: "anime",
    name: "Anime & manga",
    communitySize: 4200000,
    postingCadencePerHour: 240,
    terms: ["anime", "manga", "shonen", "otaku", "crunchyroll"],
    deepTerms: ["filler arc", "canon", "manga chapter", "sub vs dub", "power scaling", "light novel", "studio"],
  },
  {
    id: "gaming",
    name: "Gaming",
    communitySize: 3500000,
    postingCadencePerHour: 300,
    terms: ["gaming", "game", "xbox", "playstation", "nintendo", "steam", "esports"],
    deepTerms: ["speedrun", "meta build", "patch notes", "dlc", "lore", "hitbox", "nerf"],
  },
  {
    id: "superhero",
    name: "Superhero franchises",
    communitySize: 2800000,
    postingCadencePerHour: 180,
    terms: ["marvel", "dc", "mcu", "batman", "superman", "avengers", "spider-man"],
    deepTerms: ["multiverse", "cameo", "post-credits", "retcon", "canon", "variant cover"],
  },
  {
    id: "star-wars",
    name: "Star Wars",
    communitySize: 1600000,
    postingCadencePerHour: 120,
    terms: ["star wars", "jedi", "sith", "mandalorian", "skywalker"],
    deepTerms: ["order 66", "canon", "timeline", "lore", "high republic"],
  },
  {
    id: "football",
    name: "Football",
    communitySize: 2400000,
    postingCadencePerHour: 220,
    terms: ["football", "premier league", "transfer", "derby", "fifa", "champions league"],
    deepTerms: ["xg", "tactical", "formation", "academy", "ffp", "gegenpressing"],
  },
  {
    id: "pop-music",
    name: "Pop music",
    communitySize: 1900000,
    postingCadencePerHour: 90,
    terms: ["album", "tour", "single", "billboard", "grammy", "concert"],
    deepTerms: ["b-side", "demo", "deep cut", "mastering", "vinyl"],
  },
  {
    id: "fantasy",
    name: "Fantasy & sci-fi books",
    communitySize: 1200000,
    postingCadencePerHour: 70,
    terms: ["fantasy", "sci-fi", "dragon", "wizard", "book series", "adaptation"],
    deepTerms: ["lore", "canon", "worldbuilding", "fan theory", "magic system"],
  },
  {
    id: "reality-tv",
    name: "Reality TV",
    communitySize: 900000,
    postingCadencePerHour: 40,
    terms: ["reality tv", "love island", "big brother", "strictly", "reality show"],
    deepTerms: ["contestant", "recoupling", "coupling", "vote off"],
  },
];

export const FANDOM_SPOILER_TERMS = ["spoiler", "spoilers", "leak", "leaked", "finale", "ending", "dies", "death", "twist", "revealed", "cameo"];
export const FANDOM_CANON_TERMS = ["canon", "lore", "timeline", "retcon", "continuity"];

export interface FandomEvidence {
  term: string;
  kind: "surface" | "deep";
  field: "headline" | "excerpt";
  start: number;
  end: number;
}

export interface FandomCommunityScore {
  id: string;
  name: string;
  communitySize: number;
  postingCadencePerHour: number;
  score: number;
  depthScore: number;
  sizeScore: number;
  cadenceFitScore: number;
  evidence: FandomEvidence[];
}

export interface FandomRelevanceResult {
  version: string;
  hasFandom: boolean;
  topFandom: string | null;
  score: number;
  depth: { band: "deep_cut" | "surface" | "none"; score: number; deepHits: number; surfaceHits: number; evidence: FandomEvidence[] };
  spoilers: { flagged: boolean; terms: string[]; canonSensitivity: "high" | "medium" | "low" };
  communities: FandomCommunityScore[];
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findSpans(term: string, field: "headline" | "excerpt", text: string, kind: "surface" | "deep"): FandomEvidence[] {
  if (!text) return [];
  const out: FandomEvidence[] = [];
  const rx = new RegExp(`(?:^|[^a-z0-9])(${escapeRegex(term)})(?=$|[^a-z0-9])`, "gi");
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    const start = m.index + m[0].lastIndexOf(m[1]);
    out.push({ term, kind, field, start, end: start + m[1].length });
    if (out.length >= 4) break;
  }
  return out;
}

export function computeFandomRelevance(input: {
  title: string;
  excerpt?: string | null;
  freshness?: number;
  spoilerTerms?: string[];
}): FandomRelevanceResult {
  const fields: { field: "headline" | "excerpt"; text: string }[] = [
    { field: "headline", text: input.title ?? "" },
    { field: "excerpt", text: input.excerpt ?? "" },
  ];
  const freshness = Math.max(0, Math.min(100, input.freshness ?? 60));
  const communities: FandomCommunityScore[] = [];
  let allDeepHits = 0;
  let allSurfaceHits = 0;
  const allEvidence: FandomEvidence[] = [];
  for (const c of FANDOM_COMMUNITIES) {
    const evidence: FandomEvidence[] = [];
    let surfaceHits = 0;
    let deepHits = 0;
    for (const t of c.terms) {
      let hit = false;
      for (const f of fields) {
        const spans = findSpans(t, f.field, f.text, "surface");
        if (spans.length) {
          hit = true;
          evidence.push(...spans);
        }
      }
      if (hit) surfaceHits++;
    }
    for (const t of c.deepTerms) {
      let hit = false;
      for (const f of fields) {
        const spans = findSpans(t, f.field, f.text, "deep");
        if (spans.length) {
          hit = true;
          evidence.push(...spans);
        }
      }
      if (hit) deepHits++;
    }
    if (surfaceHits === 0 && deepHits === 0) continue;
    allDeepHits += deepHits;
    allSurfaceHits += surfaceHits;
    allEvidence.push(...evidence);
    const depthScore = Math.min(100, surfaceHits * 20 + deepHits * 40);
    const sizeScore = Math.min(100, Math.round((Math.log10(c.communitySize + 1) / 7) * 100));
    const speedFactor = Math.min(1, Math.log10(c.postingCadencePerHour + 1) / 2.3);
    const cadenceFitScore = Math.max(0, Math.min(100, Math.round(freshness * (0.55 + 0.45 * speedFactor))));
    const score = Math.max(0, Math.min(100, Math.round(0.5 * depthScore + 0.3 * sizeScore + 0.2 * cadenceFitScore)));
    communities.push({
      id: c.id,
      name: c.name,
      communitySize: c.communitySize,
      postingCadencePerHour: c.postingCadencePerHour,
      score,
      depthScore,
      sizeScore,
      cadenceFitScore,
      evidence: evidence.slice(0, 12),
    });
  }
  communities.sort((a, b) => b.score - a.score || b.depthScore - a.depthScore || a.id.localeCompare(b.id));
  const hay = `${input.title ?? ""} ${input.excerpt ?? ""}`.toLowerCase();
  const spoilerList = [...(input.spoilerTerms ?? []), ...FANDOM_SPOILER_TERMS];
  const spoilerTerms = [...new Set(spoilerList.filter((t) => new RegExp(`(?:^|[^a-z0-9])${escapeRegex(t)}(?=$|[^a-z0-9])`, "i").test(hay)))];
  const canonHits = FANDOM_CANON_TERMS.filter((t) => new RegExp(`(?:^|[^a-z0-9])${escapeRegex(t)}(?=$|[^a-z0-9])`, "i").test(hay));
  const canonSensitivity: "high" | "medium" | "low" = canonHits.length >= 1 || allDeepHits >= 2 ? "high" : allDeepHits === 1 ? "medium" : "low";
  const depthBand: "deep_cut" | "surface" | "none" = allDeepHits >= 1 ? "deep_cut" : allSurfaceHits >= 1 ? "surface" : "none";
  const depthScore = Math.min(100, allSurfaceHits * 20 + allDeepHits * 40);
  return {
    version: FANDOM_VERSION,
    hasFandom: communities.length > 0,
    topFandom: communities[0]?.id ?? null,
    score: communities[0]?.score ?? 0,
    depth: { band: depthBand, score: depthScore, deepHits: allDeepHits, surfaceHits: allSurfaceHits, evidence: allEvidence.slice(0, 16) },
    spoilers: { flagged: spoilerTerms.length > 0, terms: spoilerTerms, canonSensitivity },
    communities,
  };
}

/**
 * Audit recency bias for the fandom scorer (PRJ-5803): compares fresh vs stale fandom headlines and checks that
 * deep-cut mentions still outscore surface mentions in each recency bucket and that stale scores do not collapse
 * (stale/fresh mean ratio >= minStaleRatio). Uses publishedAt age when freshness is not supplied.
 */
export function auditFandomRecencyBias(
  items: { title: string; excerpt?: string | null; publishedAt?: string | null; freshness?: number }[],
  opts: { now?: Date; minStaleRatio?: number } = {},
) {
  const now = opts.now ?? new Date();
  const minStaleRatio = opts.minStaleRatio ?? 0.5;
  const freshnessFor = (it: { publishedAt?: string | null; freshness?: number }): number => {
    if (typeof it.freshness === "number" && Number.isFinite(it.freshness)) return it.freshness;
    if (it.publishedAt && Number.isFinite(Date.parse(it.publishedAt))) {
      const ageHours = Math.max(0, (now.getTime() - Date.parse(it.publishedAt)) / 3600_000);
      return ageHours <= 6 ? 90 : ageHours <= 24 ? 70 : ageHours <= 72 ? 45 : 25;
    }
    return 70;
  };
  const buckets: Record<"fresh" | "stale", { scores: number[]; deep: number[]; surface: number[]; spoilerFlags: number }> = {
    fresh: { scores: [], deep: [], surface: [], spoilerFlags: 0 },
    stale: { scores: [], deep: [], surface: [], spoilerFlags: 0 },
  };
  for (const it of items) {
    const freshness = freshnessFor(it);
    const res = computeFandomRelevance({ title: it.title, excerpt: it.excerpt, freshness });
    if (!res.hasFandom) continue;
    const bucket = freshness >= 70 ? "fresh" : freshness <= 45 ? "stale" : null;
    if (!bucket) continue;
    buckets[bucket].scores.push(res.score);
    if (res.depth.band === "deep_cut") buckets[bucket].deep.push(res.score);
    if (res.depth.band === "surface") buckets[bucket].surface.push(res.score);
    if (res.spoilers.flagged) buckets[bucket].spoilerFlags++;
  }
  const mean = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : 0);
  const freshMean = mean(buckets.fresh.scores);
  const staleMean = mean(buckets.stale.scores);
  const ratio = freshMean > 0 ? Math.round((staleMean / freshMean) * 1000) / 1000 : 1;
  const deepBeatsSurfaceFresh = !buckets.fresh.deep.length || !buckets.fresh.surface.length || mean(buckets.fresh.deep) > mean(buckets.fresh.surface);
  const deepBeatsSurfaceStale = !buckets.stale.deep.length || !buckets.stale.surface.length || mean(buckets.stale.deep) > mean(buckets.stale.surface);
  const withinTolerance = deepBeatsSurfaceFresh && deepBeatsSurfaceStale && (freshMean === 0 || ratio >= minStaleRatio);
  return {
    version: FANDOM_VERSION,
    now: now.toISOString(),
    counts: { fresh: buckets.fresh.scores.length, stale: buckets.stale.scores.length, freshDeep: buckets.fresh.deep.length, staleDeep: buckets.stale.deep.length },
    fresh: { meanScore: freshMean, deepMean: mean(buckets.fresh.deep), surfaceMean: mean(buckets.fresh.surface), spoilerFlags: buckets.fresh.spoilerFlags, deepBeatsSurface: deepBeatsSurfaceFresh },
    stale: { meanScore: staleMean, deepMean: mean(buckets.stale.deep), surfaceMean: mean(buckets.stale.surface), spoilerFlags: buckets.stale.spoilerFlags, deepBeatsSurface: deepBeatsSurfaceStale },
    recencyRatio: ratio,
    minStaleRatio,
    withinTolerance,
  };
}

/** Audit franchise favouritism: checks no single fandom dominates fandom-scored coverage beyond tolerance. */
export function auditFandomFavouritism(
  items: { topFandom: string | null }[],
  opts: { tolerance?: number } = {},
): { total: number; counts: Record<string, number>; shares: Record<string, number>; topFandom: string | null; topShare: number; tolerance: number; withinTolerance: boolean } {
  const tolerance = opts.tolerance ?? 0.5;
  const scored = items.filter((i) => i.topFandom);
  const counts: Record<string, number> = {};
  for (const i of scored) counts[i.topFandom!] = (counts[i.topFandom!] ?? 0) + 1;
  const total = scored.length;
  const shares: Record<string, number> = {};
  for (const [k, v] of Object.entries(counts)) shares[k] = total ? Math.round((v / total) * 100) / 100 : 0;
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const topShare = top && total ? Math.round((top[1] / total) * 100) / 100 : 0;
  const distinct = Object.keys(counts).length;
  const withinTolerance = total === 0 || topShare <= tolerance || (distinct >= 3 && total <= 2);
  return { total, counts, shares, topFandom: top?.[0] ?? null, topShare, tolerance, withinTolerance };
}
