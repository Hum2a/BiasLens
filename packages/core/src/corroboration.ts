/** Independent corroboration counting: syndication groups, ownership graph + text-similarity copying (PRJ-5664). */
import { inferOwnershipGroup, type Story } from "@biaslens/shared";
import { jaccard, shingles, tokenize } from "./text";
import { sha256Hex } from "./hash";
import type { SyndicationGroup } from "./syndication";

export const CORROBORATION_VERSION = "corroboration-v1";
export const COPY_SIMILARITY_THRESHOLD = 0.85;

export interface CorroborationOrigin {
  originId: string;
  kind: "syndication_group" | "owner_group" | "outlet";
  ownerGroup: string;
  sourceIds: string[];
  sourceNames: string[];
  attribution?: string;
  storyIds: string[];
  confidence: number;
  ownershipSource?: string;
  effectiveFrom?: string;
  effectiveTo?: string | null;
}

export interface CorroborationResult {
  version: string;
  independentOriginCount: number;
  distinctSources: number;
  origins: CorroborationOrigin[];
  provenance: { version: string; rule: string };
}

export interface CorroborationOptions {
  sourceNameBySource?: Record<string, string>;
  /** Explicit owner overrides keyed by source id (legacy callers). */
  ownershipBySource?: Record<string, string>;
  /** Publisher ownership field (e.g. "Reach plc") used when a sourceId is not mapped directly. */
  publisherOwnershipBySource?: Record<string, string>;
  /** Timestamp used to resolve dated ownership edges per source (defaults to earliest member story time). */
  ownershipAsOfBySource?: Record<string, string>;
}

function copySimilarity(a: Story, b: Story): number {
  const ta = shingles(tokenize(`${a.title} ${a.excerpt ?? ""}`));
  const tb = shingles(tokenize(`${b.title} ${b.excerpt ?? ""}`));
  return jaccard(ta, tb);
}

/**
 * Count corroboration over independent origins only:
 * satire excluded; syndication groups collapse to one origin; near-identical text copies collapse;
 * multiple outlets under the same ownership group collapse to one origin. Origins are listed by name.
 */
export function buildIndependentCorroboration(
  stories: Story[],
  syndicationGroups: SyndicationGroup[],
  opts: CorroborationOptions = {},
): CorroborationResult {
  const srcName = (sid: string) => opts.sourceNameBySource?.[sid] ?? sid;
  const factual = stories.filter((s) => !s.satire?.isSatire);
  const sourceIds = [...new Set(factual.map((s) => s.sourceId))];
  // Map source -> contributor key + metadata
  const contrib = new Map<
    string,
    {
      key: string;
      kind: CorroborationOrigin["kind"];
      ownerGroup: string;
      attribution?: string;
      confidence: number;
      storyIds: Set<string>;
      ownershipSource?: string;
      effectiveFrom?: string;
      effectiveTo?: string | null;
    }
  >();
  const assigned = new Set<string>();
  // 1) Syndication groups (collapse all member sources into one origin)
  for (const g of syndicationGroups) {
    const present = g.memberSourceIds.filter((sid) => sourceIds.includes(sid));
    if (!present.length) continue;
    // A syndication group collapses sources when it has >=2 member sources (present in cluster or duplicates listed in group).
    const gSources = g.memberSourceIds.length >= 2 ? g.memberSourceIds.filter((sid) => sourceIds.includes(sid) || g.memberSourceIds.length >= 2) : present;
    const includeSources = gSources.length ? gSources : present;
    const key = `sg:${g.groupId}`;
    for (const sid of includeSources) {
      if (!sourceIds.includes(sid)) continue;
      if (assigned.has(sid)) continue;
      assigned.add(sid);
      const stIds = new Set(factual.filter((s) => s.sourceId === sid).map((s) => s.id));
      for (const id of g.memberStoryIds) if (g.memberSourceIds.includes(sid)) stIds.add(id);
      contrib.set(sid, { key, kind: "syndication_group", ownerGroup: g.originAgency ?? g.attribution, ...(g.attribution ? { attribution: g.attribution } : {}), confidence: g.confidence, storyIds: stIds });
    }
  }
  // 2) Near-identical text copies across outlets not already collapsed (greedy union by similarity >= threshold)
  const remaining = sourceIds.filter((sid) => !assigned.has(sid));
  const repBySource = new Map<string, Story>();
  for (const sid of remaining) {
    const s = factual.find((x) => x.sourceId === sid);
    if (s) repBySource.set(sid, s);
  }
  for (let i = 0; i < remaining.length; i++) {
    const a = remaining[i];
    if (assigned.has(a)) continue;
    const sa = repBySource.get(a);
    if (!sa) continue;
    for (let j = i + 1; j < remaining.length; j++) {
      const b = remaining[j];
      if (assigned.has(b)) continue;
      const sb = repBySource.get(b);
      if (!sb) continue;
      const sim = copySimilarity(sa, sb);
      if (sim >= COPY_SIMILARITY_THRESHOLD) {
        const key = `copy:${sha256Hex([a, b].sort().join("|")).slice(0, 12)}`;
        for (const [sid, story] of [[a, sa], [b, sb]] as const) {
          if (assigned.has(sid)) continue;
          assigned.add(sid);
          contrib.set(sid, {
            key,
            kind: "syndication_group",
            ownerGroup: "Near-identical copy",
            attribution: `Near-identical text across ${srcName(a)} and ${srcName(b)} (similarity ${Math.round(sim * 100)}%)`,
            confidence: 0.75,
            storyIds: new Set([story.id]),
          });
        }
      }
    }
  }
  // 3) Ownership graph: outlets sharing an owner collapse to one origin; single-source owners stay one outlet origin.
  // Dated edges (PRJ-5707): each source is resolved at the time of its earliest story (publishedAt/fetchedAt)
  // so historical ownership changes (e.g. Daily Express before/after 2018) respect effective dates.
  const ownerBuckets = new Map<string, string[]>();
  const ownerMeta = new Map<string, { groupName: string; ownershipSource?: string; effectiveFrom?: string; effectiveTo?: string | null }>();
  for (const sid of sourceIds) {
    if (assigned.has(sid)) continue;
    const sourceStories = factual.filter((s) => s.sourceId === sid);
    const defaultAt = sourceStories
      .map((s) => s.publishedAt ?? s.fetchedAt)
      .filter((x): x is string => Boolean(x))
      .sort()[0];
    const asOf = opts.ownershipAsOfBySource?.[sid] ?? defaultAt;
    const owner = opts.ownershipBySource?.[sid]
      ? { groupId: opts.ownershipBySource[sid], groupName: opts.ownershipBySource[sid] }
      : inferOwnershipGroup({
          sourceId: sid,
          sourceName: srcName(sid),
          publisherOwnership: opts.publisherOwnershipBySource?.[sid],
          at: asOf,
        });
    if (!ownerMeta.has(owner.groupId)) {
      ownerMeta.set(owner.groupId, {
        groupName: owner.groupName,
        ownershipSource: "source" in owner ? (owner as { source?: string }).source : undefined,
        effectiveFrom: "effectiveFrom" in owner ? (owner as { effectiveFrom?: string }).effectiveFrom : undefined,
        effectiveTo: "effectiveTo" in owner ? (owner as { effectiveTo?: string | null }).effectiveTo : undefined,
      });
    }
    const arr = ownerBuckets.get(owner.groupId) ?? [];
    arr.push(sid);
    ownerBuckets.set(owner.groupId, arr);
  }
  for (const [ownerId, sids] of ownerBuckets.entries()) {
    const kind: CorroborationOrigin["kind"] = sids.length > 1 ? "owner_group" : "outlet";
    const key = `own:${ownerId}`;
    const meta = ownerMeta.get(ownerId);
    for (const sid of sids) {
      const stIds = new Set(factual.filter((s) => s.sourceId === sid).map((s) => s.id));
      contrib.set(sid, {
        key,
        kind,
        ownerGroup: meta?.groupName ?? ownerId,
        attribution: kind === "owner_group" ? `Shared ownership (${meta?.groupName ?? ownerId})` : undefined,
        confidence: kind === "owner_group" ? 0.8 : 0.9,
        storyIds: stIds,
        ...(meta?.ownershipSource ? { ownershipSource: meta.ownershipSource } : {}),
        ...(meta?.effectiveFrom ? { effectiveFrom: meta.effectiveFrom } : {}),
        ...(meta && meta.effectiveTo !== undefined ? { effectiveTo: meta.effectiveTo } : {}),
      });
    }
  }
  // 4) Aggregate origins
  const byKey = new Map<string, CorroborationOrigin>();
  for (const sid of sourceIds) {
    const c = contrib.get(sid);
    if (!c) continue;
    let origin = byKey.get(c.key);
    if (!origin) {
      origin = {
        originId: `or_${sha256Hex(c.key).slice(0, 12)}`,
        kind: c.kind,
        ownerGroup: c.ownerGroup,
        sourceIds: [],
        sourceNames: [],
        ...(c.attribution ? { attribution: c.attribution } : {}),
        storyIds: [],
        confidence: c.confidence,
        ...(c.ownershipSource ? { ownershipSource: c.ownershipSource } : {}),
        ...(c.effectiveFrom ? { effectiveFrom: c.effectiveFrom } : {}),
        ...(c.effectiveTo !== undefined ? { effectiveTo: c.effectiveTo } : {}),
      };
      byKey.set(c.key, origin);
    }
    origin.sourceIds.push(sid);
    origin.sourceNames.push(srcName(sid));
    for (const id of c.storyIds) if (!origin.storyIds.includes(id)) origin.storyIds.push(id);
  }
  const kindOrder: Record<CorroborationOrigin["kind"], number> = { syndication_group: 0, owner_group: 1, outlet: 2 };
  const origins = [...byKey.values()]
    .map((o) => ({
      ...o,
      sourceIds: [...o.sourceIds].sort(),
      sourceNames: [...o.sourceNames].sort(),
      storyIds: [...o.storyIds].sort(),
      attribution: o.attribution ?? `${o.ownerGroup}: ${[...o.sourceNames].sort().join(", ")}`,
    }))
    .sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || a.sourceNames.join(",").localeCompare(b.sourceNames.join(",")));
  return {
    version: CORROBORATION_VERSION,
    independentOriginCount: origins.length,
    distinctSources: sourceIds.length,
    origins,
    provenance: {
      version: CORROBORATION_VERSION,
      rule: "exclude satire; collapse syndication groups, near-identical text copies (>=0.85 similarity) and shared-ownership outlets into single independent origins; list origins by name",
    },
  };
}
