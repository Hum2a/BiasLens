/** Ranking links, before/after comparison and each reader's own outlet trust (PRJ-5961, PRJ-5963, PRJ-5964). */
import { PRESETS } from "@biaslens/shared";
import { SLIDER_FACTORS, type FeedItem } from "./lib";

const FACTORS = new Set(Object.values(PRESETS).flatMap((p) => Object.keys(p.weights)));

export interface SharedRanking {
  preset: string;
  weights: Record<string, number>;
}

/** A link that carries the preset and its weights and nothing else: no searches, outlets, follows or trust. */
export function rankingLink(origin: string, preset: string, weights: Record<string, number>): string {
  const w = Object.entries(weights)
    .filter(([f, v]) => FACTORS.has(f as never) && v > 0)
    .map(([f, v]) => `${f}:${Math.round(v * 100)}`)
    .join(",");
  return `${origin}/?rank=${encodeURIComponent(preset)}&w=${w}`;
}

/** Reads a ranking link. Anything unknown or out of range makes the whole link invalid. */
export function readRankingLink(search: string): SharedRanking | null {
  const p = new URLSearchParams(search);
  const preset = p.get("rank") ?? "";
  if (!Object.hasOwn(PRESETS, preset)) return null;
  const weights: Record<string, number> = {};
  for (const part of (p.get("w") ?? "").split(",")) {
    const m = /^([a-zA-Z]+):(\d{1,3})$/.exec(part);
    if (!m || !FACTORS.has(m[1] as never) || Number(m[2]) > 100) return null;
    weights[m[1]] = Number(m[2]) / 100;
  }
  if (!Object.values(weights).some((v) => v > 0)) return null;
  // The link leaves out sliders set to 0. Say so, or the server would put the preset's own weight back.
  return { preset, weights: { ...Object.fromEntries(SLIDER_FACTORS.map((f) => [f.id, 0])), ...weights } };
}

export interface RankingMove {
  clusterId: string;
  headline: string;
  sourceName: string;
  /** Places moved; positive is up. Null for a story that is only in one of the two lists. */
  moved: number | null;
  text: string;
}

/** The first `top` places before and after, each story with its movement in words. */
export function compareRankings(before: FeedItem[], after: FeedItem[], top = 10): { before: RankingMove[]; after: RankingMove[]; changed: number } {
  const was = new Map(before.map((i, n) => [i.clusterId, n + 1]));
  const now = new Map(after.map((i, n) => [i.clusterId, n + 1]));
  const row = (i: FeedItem, own: number, other: number | undefined, side: "before" | "after"): RankingMove => {
    const moved = other === undefined ? null : side === "after" ? other - own : own - other;
    const text =
      moved === null
        ? side === "after" ? "new to the list" : "leaves the list"
        : moved === 0 ? "same place" : side === "after" ? `${moved > 0 ? "up" : "down"} ${Math.abs(moved)} from ${other}` : `goes to ${other}`;
    return { clusterId: i.clusterId, headline: i.headline, sourceName: i.sourceName, moved, text };
  };
  const b = before.slice(0, top).map((i, n) => row(i, n + 1, now.get(i.clusterId), "before"));
  const a = after.slice(0, top).map((i, n) => row(i, n + 1, was.get(i.clusterId), "after"));
  return { before: b, after: a, changed: a.filter((r) => r.moved !== 0).length };
}

/** Adds the reader's own points for each outlet and puts the list back in order. Nothing is sent to BiasLens. */
export function applyTrust(items: FeedItem[], trust: Record<string, number>): FeedItem[] {
  if (!items.some((i) => trust[i.sourceName])) return items;
  return items
    .map((item, n) => ({ item, n, points: trust[item.sourceName] ?? 0 }))
    .sort((a, b) => b.item.composite + b.points - (a.item.composite + a.points) || a.n - b.n)
    .map(({ item, points }, n) => ({ ...item, rank: n + 1, ...(points || item.rank !== n + 1 ? { yourTrust: { points, rankBefore: item.rank } } : {}) }));
}
