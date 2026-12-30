/** The same text from several little-known outlets at the same moment (PRJ-5673). A signal, not proof of intent. See docs/ops/COORDINATED_REPETITION.md. */
import { inferOwnershipGroup } from "@biaslens/shared";
import { jaccard, shingles, tokenize } from "./text";

export const COORDINATION_VERSION = "coordination-v1";
export const COORDINATION = {
  /** How alike two texts must be: shared three-word runs out of all of them. */
  minSimilarity: 0.7,
  /** Shorter headlines match by chance. */
  minWords: 5,
  minOutlets: 3,
  windowMinutes: 30,
  /** Trust tiers from here up are outlets we have little record of. */
  littleKnownTier: 3,
  minLittleKnownShare: 0.6,
} as const;

export interface CoordinationItem {
  id: string;
  sourceId: string;
  title: string;
  excerpt?: string | null;
  at: string;
  url: string;
  trustTier: number;
  ownership?: string | null;
  /** The agency credited, if any. Outlets printing agency copy together is normal. */
  agency?: string | null;
}
export interface CoordinationSignal {
  signal: "same_text_same_time";
  headline: string;
  storyIds: string[];
  sourceIds: string[];
  littleKnown: string[];
  firstAt: string;
  spreadMinutes: number;
  similarity: number;
  /** Things these outlets have in common beyond the text. */
  shared: { websites: string[]; owners: string[] };
  confidence: number;
}
export interface CoordinationReport {
  version: string;
  status: "found" | "none";
  checked: number;
  items: CoordinationSignal[];
  /** Repeats that were looked at and have an ordinary explanation. */
  ordinary: { agencyCopy: number; knownOutlet: number; spreadOut: number };
  rules: typeof COORDINATION;
  note: string;
}

const site = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

/** Groups texts that are nearly the same. Pairs are only compared when they share a three-word run, so a whole day is quick. */
function sameText(items: readonly CoordinationItem[]) {
  const runs = items.map((s) => {
    const words = tokenize(s.title);
    return words.length >= COORDINATION.minWords ? shingles(words) : new Set<string>();
  });
  const parent = items.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const seen = new Map<string, number[]>();
  runs.forEach((set, i) => {
    const near = new Set<number>();
    for (const run of set) {
      const at = seen.get(run) ?? [];
      for (const j of at) near.add(j);
      at.push(i);
      seen.set(run, at);
    }
    for (const j of near) if (root(i) !== root(j) && jaccard(set, runs[j]!) >= COORDINATION.minSimilarity) parent[root(i)] = root(j);
  });
  const groups = new Map<number, number[]>();
  items.forEach((_, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), i]));
  return [...groups.values()].filter((g) => new Set(g.map((i) => items[i]!.sourceId)).size >= COORDINATION.minOutlets).map((g) => ({ members: g.map((i) => items[i]!), runs: g.map((i) => runs[i]!) }));
}

const repeated = (values: (string | null)[]): string[] => [...new Set(values.filter((v, i): v is string => Boolean(v) && values.indexOf(v) !== i))].sort();

export function findCoordination(input: readonly CoordinationItem[]): CoordinationReport {
  const items = [...new Map(input.filter((s) => Number.isFinite(Date.parse(s.at))).map((s) => [s.id, s])).values()].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  const ordinary = { agencyCopy: 0, knownOutlet: 0, spreadOut: 0 };
  const found: CoordinationSignal[] = [];
  for (const { members, runs } of sameText(items)) {
    if (members.some((m) => m.agency)) {
      ordinary.agencyCopy++;
      continue;
    }
    // The half hour with the most outlets in it. Each outlet counts once, from its first copy.
    const firsts = members.filter((m, i) => members.findIndex((x) => x.sourceId === m.sourceId) === i);
    let burst: CoordinationItem[] = [];
    for (const start of firsts) {
      const end = Date.parse(start.at) + COORDINATION.windowMinutes * 60_000;
      const inside = firsts.filter((m) => m.at >= start.at && Date.parse(m.at) <= end);
      if (inside.length > burst.length) burst = inside;
    }
    if (burst.length < COORDINATION.minOutlets) {
      ordinary.spreadOut++;
      continue;
    }
    const unknown = burst.filter((m) => m.trustTier >= COORDINATION.littleKnownTier);
    // Small sites copying a well-known outlet's headline is ordinary too.
    const knownFirst = firsts[0]!.trustTier < COORDINATION.littleKnownTier;
    if (knownFirst || unknown.length < COORDINATION.minOutlets || unknown.length / burst.length < COORDINATION.minLittleKnownShare) {
      ordinary.knownOutlet++;
      continue;
    }
    const ids = new Set(burst.map((m) => m.id));
    const kept = members.flatMap((m, i) => (ids.has(m.id) ? [runs[i]!] : []));
    const similarity = Math.min(...kept.slice(1).map((r) => jaccard(kept[0]!, r)));
    const spreadMinutes = Math.round((Date.parse(burst.at(-1)!.at) - Date.parse(burst[0]!.at)) / 60_000);
    const shared = {
      websites: repeated(burst.map((m) => site(m.url))),
      owners: repeated(burst.map((m) => (m.ownership ? inferOwnershipGroup({ sourceId: m.sourceId, publisherOwnership: m.ownership, at: m.at }).groupName : null))),
    };
    const confidence = 0.5 + 0.05 * Math.min(4, burst.length - COORDINATION.minOutlets) + (spreadMinutes <= 5 ? 0.1 : 0) + (shared.websites.length || shared.owners.length ? 0.15 : 0);
    found.push({
      signal: "same_text_same_time",
      headline: burst[0]!.title,
      storyIds: burst.map((m) => m.id),
      sourceIds: burst.map((m) => m.sourceId),
      littleKnown: unknown.map((m) => m.sourceId),
      firstAt: burst[0]!.at,
      spreadMinutes,
      similarity: Math.round(similarity * 100) / 100,
      shared,
      confidence: Math.round(confidence * 100) / 100,
    });
  }
  return {
    version: COORDINATION_VERSION,
    status: found.length ? "found" : "none",
    checked: items.length,
    items: found.sort((a, b) => b.sourceIds.length - a.sourceIds.length || a.firstAt.localeCompare(b.firstAt)),
    ordinary,
    rules: COORDINATION,
    note: "Several little-known outlets published almost the same words at almost the same time. That can be a paid campaign, or sites sharing a supplier we do not know. It says nothing about whether the story is true, and does not change ranking.",
  };
}
