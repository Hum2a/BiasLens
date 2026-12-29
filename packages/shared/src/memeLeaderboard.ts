/** Memeability leaderboard with time windows, format filter and spectrum-spread bonus (PRJ-5969). */
import type { Story, StoryCluster } from "./schemas";
import { resolveFormatId, suggestFormatsForStory } from "./formatCatalogue";

export const MEME_LEADERBOARD_VERSION = "memeability-leaderboard-v1";
export const MEME_LEADERBOARD_DEFAULT_LIMIT = 20;
export const MEME_LEADERBOARD_MAX_LIMIT = 100;

export const MEME_LEADERBOARD_WINDOWS = {
  "1h": { key: "1h" as const, hours: 1, label: "Last hour" },
  "24h": { key: "24h" as const, hours: 24, label: "Last 24 hours" },
  week: { key: "week" as const, hours: 168, label: "Last 7 days" },
};

export type MemeLeaderboardWindow = keyof typeof MEME_LEADERBOARD_WINDOWS;

export function resolveLeaderboardWindow(raw: unknown): MemeLeaderboardWindow {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "1h" || s === "hour" || s === "1") return "1h";
  if (s === "week" || s === "7d" || s === "7" || s === "168h") return "week";
  return "24h";
}

export interface MemeLeaderboardItem {
  rank: number;
  clusterId: string;
  representativeHeadline: string;
  representativeStoryId: string;
  clusterUrl: string;
  storyUrl: string;
  lifecycle: string;
  firstSeenAt: string;
  lastSeenAt: string;
  sourceCount: number;
  sourceIds: string[];
  memberCount: number;
  topics: string[];
  memeability: number;
  virality: number | null;
  freshness: number | null;
  risk: number | null;
  biasSpread: number;
  spreadBonus: number;
  spreadBonusIndicator: "high" | "medium" | "low";
  leaderboardScore: number;
  suggestedFormats: string[];
  topFormat: string | null;
  summary: string | null;
}

export interface MemeabilityLeaderboard {
  version: string;
  generatedAt: string;
  window: { key: MemeLeaderboardWindow; hours: number; label: string; from: string; to: string };
  formatFilter: string | null;
  minMeme: number;
  excludeHighRisk: boolean;
  totalActiveClusters: number;
  totalCandidates: number;
  totalRanked: number;
  items: MemeLeaderboardItem[];
  emptyState: { empty: boolean; code: string | null; message: string; suggestion: string };
  notes: string[];
}

/**
 * Rank active clusters by memeability for a time window (1h/24h/week), with optional format filter
 * and a visible spectrum-spread bonus indicator. Deterministic; no random inputs.
 */
export function buildMemeabilityLeaderboard(input: {
  clusters: StoryCluster[];
  storiesById: Map<string, Story> | Record<string, Story>;
  now?: Date;
  window?: MemeLeaderboardWindow;
  format?: string | null;
  limit?: number;
  minMeme?: number;
  excludeHighRisk?: boolean;
  riskExcludeThreshold?: number;
}): MemeabilityLeaderboard {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const windowKey = input.window ?? "24h";
  const windowDef = MEME_LEADERBOARD_WINDOWS[windowKey] ?? MEME_LEADERBOARD_WINDOWS["24h"];
  const cutoffMs = nowMs - windowDef.hours * 3600_000;
  const limitRaw = Number(input.limit ?? MEME_LEADERBOARD_DEFAULT_LIMIT);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(MEME_LEADERBOARD_MAX_LIMIT, Math.floor(limitRaw))) : MEME_LEADERBOARD_DEFAULT_LIMIT;
  const minMemeRaw = Number(input.minMeme ?? 0);
  const minMeme = Number.isFinite(minMemeRaw) ? Math.max(0, Math.min(100, minMemeRaw)) : 0;
  const excludeHighRisk = input.excludeHighRisk !== false;
  const riskThreshold = Math.max(0, Math.min(100, Number(input.riskExcludeThreshold ?? 60)));
  const formatFilter = input.format ? resolveFormatId(input.format) : null;
  const storyMap = input.storiesById instanceof Map ? input.storiesById : new Map(Object.entries(input.storiesById));
  const active = (input.clusters ?? []).filter((c) => c.lifecycle !== "takedown" && c.lifecycle !== "quarantined" && c.lifecycle !== "archived");
  const candidates: MemeLeaderboardItem[] = [];
  for (const cluster of active) {
    const lastMs = Date.parse(cluster.lastSeenAt);
    if (!Number.isFinite(lastMs) || lastMs < cutoffMs) continue;
    const rep = storyMap.get(cluster.representativeArticleId) ?? cluster.articleIds.map((id) => storyMap.get(id)).find((s): s is Story => Boolean(s));
    if (!rep) continue;
    const risk = cluster.scores?.risk ?? rep.scores?.risk.score ?? null;
    if (excludeHighRisk && risk !== null && risk >= riskThreshold) continue;
    const memeability = Math.max(0, Math.min(100, Number(cluster.scores?.memeability ?? 0)));
    if (memeability < minMeme) continue;
    const biasSpread = Math.max(0, Math.min(100, Number(cluster.bias?.spread ?? 0)));
    const spreadBonus = Math.max(0, Math.min(10, Math.round((biasSpread / 100) * 10)));
    const fits = suggestFormatsForStory(
      {
        title: rep.title,
        excerpt: rep.excerpt ?? null,
        topics: cluster.topics ?? [],
        biasSpread,
        memberCount: cluster.articleIds.length,
        riskScore: risk ?? 0,
      },
      { limit: 3 },
    );
    const suggestedFormats = fits.map((f) => f.formatId);
    if (formatFilter && !suggestedFormats.includes(formatFilter)) continue;
    const leaderboardScore = Math.round((memeability + spreadBonus) * 100) / 100;
    const spreadBonusIndicator: MemeLeaderboardItem["spreadBonusIndicator"] = spreadBonus >= 7 ? "high" : spreadBonus >= 3 ? "medium" : "low";
    candidates.push({
      rank: 0,
      clusterId: cluster.id,
      representativeHeadline: cluster.representativeHeadline,
      representativeStoryId: rep.id,
      clusterUrl: `/api/v1/clusters/${cluster.id}/bundle`,
      storyUrl: `/api/v1/stories/${rep.id}`,
      lifecycle: cluster.lifecycle,
      firstSeenAt: cluster.firstSeenAt,
      lastSeenAt: cluster.lastSeenAt,
      sourceCount: cluster.sourceIds.length,
      sourceIds: cluster.sourceIds,
      memberCount: cluster.articleIds.length,
      topics: cluster.topics ?? [],
      memeability,
      virality: cluster.scores?.virality ?? null,
      freshness: cluster.scores?.freshness ?? null,
      risk,
      biasSpread,
      spreadBonus,
      spreadBonusIndicator,
      leaderboardScore,
      suggestedFormats,
      topFormat: suggestedFormats[0] ?? null,
      summary: cluster.summaryStale ? null : cluster.summary,
    });
  }
  candidates.sort((a, b) => b.leaderboardScore - a.leaderboardScore || b.memeability - a.memeability || b.sourceCount - a.sourceCount || a.clusterId.localeCompare(b.clusterId));
  const ranked = candidates.slice(0, limit).map((item, i) => ({ ...item, rank: i + 1 }));
  const empty = ranked.length === 0;
  return {
    version: MEME_LEADERBOARD_VERSION,
    generatedAt: now.toISOString(),
    window: { key: windowDef.key, hours: windowDef.hours, label: windowDef.label, from: new Date(cutoffMs).toISOString(), to: now.toISOString() },
    formatFilter,
    minMeme,
    excludeHighRisk,
    totalActiveClusters: active.length,
    totalCandidates: candidates.length,
    totalRanked: ranked.length,
    items: ranked,
    emptyState: empty
      ? {
          empty: true,
          code: "EMPTY_WINDOW",
          message: formatFilter
            ? `No memeable clusters matched format "${formatFilter}" in the ${windowDef.label.toLowerCase()} window.`
            : `No memeable clusters in the ${windowDef.label.toLowerCase()} window yet.`,
          suggestion: "Try a wider window (24h or week), lower minMeme, or clear the format filter; feeds may still be ingesting.",
        }
      : { empty: false, code: null, message: `${ranked.length} ranked cluster${ranked.length === 1 ? "" : "s"}.`, suggestion: "" },
    notes: [
      "Leaderboard is a discovery aid ranked by memeability + a transparent spectrum-spread bonus (0–10, 1 point per 10% bias spread); not a verdict on news importance or truth.",
      "High-risk clusters (risk >= 60 by default) are excluded from the default board; use admin/risk-aware views rather than promoting them to meme agents.",
    ],
  };
}
