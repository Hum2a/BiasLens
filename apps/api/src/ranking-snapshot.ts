/** Saved rankings, so every reader gets the same order without ranking thousands of stories again (PRJ-6081). */
import type { RankResult } from "@biaslens/core";
import type { RankedItem, Story, StoryCluster } from "@biaslens/shared";

export const RANKING_SNAPSHOT_VERSION = "ranking-snapshot-v3";
/** Freshness falls with time, so a ranking is redone after this long even if no story changed. */
export const RANKING_SNAPSHOT_MAX_AGE_MINUTES = 30;
/** Stories kept per preset. The feed shows 60. `pick_for_meme` ranks live if it runs out. */
export const RANKING_SNAPSHOT_ITEMS = 120;

/** What each run did. Kept for 7 days. */
export interface RankingRun {
  snapshotId: string;
  preset: string;
  stateKey: string;
  createdAt: string;
  builtBy: "ingestion" | "request";
  durationMs: number;
  /** Groups considered, before risk limits. */
  candidates: number;
  ranked: number;
  excluded: number;
  presetVersion: string;
}

export interface RankingSnapshot extends RankingRun {
  weights: RankResult["weights"];
  items: RankedItem[];
  /** Outlets behind every ranked story, including those past `items`. Needed for the outlet diversity check. */
  sourceIds: string[][];
  /** The groups and stories behind `items`, with the scores used to rank them. */
  clusters: StoryCluster[];
  stories: Story[];
  latestFetchedAt: string | null;
  /** Set while new weights are on trial for this preset (PRJ-6209). */
  experiment?: { name: string; arm: "current" | "trial" };
}

export function buildRankingSnapshot(input: {
  run: Omit<RankingRun, "candidates" | "ranked" | "excluded" | "presetVersion">;
  ranked: RankResult;
  clusters: StoryCluster[];
  storiesById: ReadonlyMap<string, Story>;
}): RankingSnapshot {
  const { run, ranked } = input;
  const clusterById = new Map(input.clusters.map((c) => [c.id, c]));
  const items = ranked.items.slice(0, RANKING_SNAPSHOT_ITEMS);
  const clusters = items.map((i) => clusterById.get(i.clusterId)!);
  let latestFetchedAt: string | null = null;
  for (const s of input.storiesById.values()) if (!latestFetchedAt || s.fetchedAt > latestFetchedAt) latestFetchedAt = s.fetchedAt;
  return {
    ...run,
    candidates: input.clusters.length,
    ranked: ranked.items.length,
    excluded: ranked.excludedCount,
    presetVersion: ranked.presetVersion,
    weights: ranked.weights,
    items,
    sourceIds: ranked.items.map((i) => clusterById.get(i.clusterId)?.sourceIds ?? []),
    clusters,
    stories: [...new Set(clusters.flatMap((c) => c.articleIds))].map((id) => input.storiesById.get(id)).filter((s): s is Story => Boolean(s)),
    latestFetchedAt,
  };
}

/** Gzip, then base64 because D1 is read as text. About a sixth of the size. */
export async function packText(text: string): Promise<string> {
  const bytes = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export async function unpackText(packed: string): Promise<string> {
  const bytes = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

/** Cuts text into parts of at most `maxBytes` UTF-8 bytes. */
export function cutText(text: string, maxBytes = 900_000): string[] {
  const parts: string[] = [];
  // A UTF-16 unit takes at most 3 bytes in UTF-8.
  const step = Math.floor(maxBytes / 3);
  for (let i = 0; i < text.length; ) {
    let end = Math.min(text.length, i + step);
    // Do not cut an emoji in half: a lone surrogate is replaced when stored.
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    parts.push(text.slice(i, end));
    i = end;
  }
  return parts;
}
