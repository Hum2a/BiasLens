/** Publisher ownership graph with effective dates + provenance, used for independence counts (PRJ-5707, PRJ-5664). */
export const OWNERSHIP_GRAPH_VERSION = "ownership-graph-v1";

export interface OwnershipGroup {
  id: string;
  name: string;
  sourceIds: string[];
  aliases: string[];
}

export const OWNERSHIP_GROUPS: OwnershipGroup[] = [
  { id: "news-uk", name: "News UK", sourceIds: ["the-times", "the-sun", "talkradio", "times-radio"], aliases: ["news uk", "times newspapers"] },
  { id: "reach", name: "Reach plc", sourceIds: ["daily-mirror", "mirror", "daily-express", "express", "daily-star", "ok", "manchester-evening-news", "liverpool-echo"], aliases: ["reach plc", "reach"] },
  { id: "guardian-media-group", name: "Guardian Media Group", sourceIds: ["the-guardian", "guardian", "observer", "guardian-australia", "guardian-us"], aliases: ["guardian media group"] },
  { id: "telegraph-media-group", name: "Telegraph Media Group", sourceIds: ["the-telegraph", "telegraph"], aliases: ["telegraph media group"] },
  { id: "dmg-media", name: "DMG Media", sourceIds: ["daily-mail", "mail-online", "metro", "metro-uk"], aliases: ["dmg media", "associated newspapers"] },
  { id: "independent-digital", name: "Independent Digital News & Media", sourceIds: ["independent", "the-independent"], aliases: ["independent digital"] },
  { id: "evening-standard", name: "Evening Standard", sourceIds: ["standard", "evening-standard"], aliases: ["evening standard"] },
  { id: "bbc", name: "BBC", sourceIds: ["bbc-news", "bbc-world", "bbc-politics", "bbc-business", "bbc-sport"], aliases: ["bbc"] },
  { id: "reuters", name: "Reuters", sourceIds: ["reuters"], aliases: ["reuters", "thomson reuters"] },
  { id: "ap", name: "Associated Press", sourceIds: ["ap", "associated-press"], aliases: ["associated press"] },
  { id: "afp", name: "AFP", sourceIds: ["afp"], aliases: ["afp"] },
  { id: "al-jazeera", name: "Al Jazeera Media Network", sourceIds: ["al-jazeera", "aljazeera"], aliases: ["al jazeera"] },
  { id: "npr", name: "NPR", sourceIds: ["npr"], aliases: ["npr", "national public radio"] },
  { id: "sky-news", name: "Sky News (Comcast)", sourceIds: ["sky-news", "sky"], aliases: ["sky news", "comcast", "sky"] },
  { id: "itv", name: "ITV plc", sourceIds: ["itv-news", "itv"], aliases: ["itv"] },
  { id: "rnz", name: "Radio New Zealand", sourceIds: ["rnz"], aliases: ["radio new zealand"] },
  { id: "abc-au", name: "Australian Broadcasting Corporation", sourceIds: ["abc-au", "abc-australia"], aliases: ["abc"] },
];

/** Dated ownership edges (effectiveFrom inclusive, effectiveTo exclusive) with provenance sources. */
export interface OwnershipEdge {
  sourceIds: string[];
  ownerId: string;
  ownerName: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  source: string;
}

export const OWNERSHIP_HISTORY: OwnershipEdge[] = [
  {
    sourceIds: ["daily-express", "express"],
    ownerId: "northern-shell",
    ownerName: "Northern & Shell",
    effectiveFrom: "1998-01-01",
    effectiveTo: "2018-02-26",
    source: "Northern & Shell ownership record (fixture reference)",
  },
  {
    sourceIds: ["daily-express", "express"],
    ownerId: "reach",
    ownerName: "Reach plc",
    effectiveFrom: "2018-02-26",
    effectiveTo: null,
    source: "Reach plc acquisition of Northern & Shell titles (2018)",
  },
  {
    sourceIds: ["the-observer", "observer"],
    ownerId: "guardian-media-group",
    ownerName: "Guardian Media Group",
    effectiveFrom: "1993-06-01",
    effectiveTo: null,
    source: "Guardian Media Group ownership of The Observer",
  },
  {
    sourceIds: ["the-times", "the-sun"],
    ownerId: "news-uk",
    ownerName: "News UK",
    effectiveFrom: "1981-02-13",
    effectiveTo: null,
    source: "News UK ownership record",
  },
  {
    sourceIds: ["daily-mirror", "mirror", "daily-star", "manchester-evening-news", "liverpool-echo"],
    ownerId: "reach",
    ownerName: "Reach plc",
    effectiveFrom: "2000-01-01",
    effectiveTo: null,
    source: "Reach plc (formerly Trinity Mirror) ownership record",
  },
  {
    sourceIds: ["daily-mail", "mail-online", "metro", "metro-uk"],
    ownerId: "dmg-media",
    ownerName: "DMG Media",
    effectiveFrom: "1970-01-01",
    effectiveTo: null,
    source: "DMG Media / Associated Newspapers ownership record",
  },
];

const STATIC_EDGE_SOURCE = "registry ownership graph (static)";
const DEFAULT_EFFECTIVE_FROM = "1970-01-01";

export interface OwnershipResolution {
  version: string;
  groupId: string;
  groupName: string;
  matched: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  source: string;
  asOf: string;
}

function toIsoDate(input?: string | Date): string {
  if (!input) return new Date().toISOString();
  if (input instanceof Date) return input.toISOString();
  const t = Date.parse(input);
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
}

function inEffect(iso: string, effectiveFrom: string, effectiveTo: string | null): boolean {
  const t = Date.parse(iso);
  if (t < Date.parse(effectiveFrom)) return false;
  if (effectiveTo && t >= Date.parse(effectiveTo)) return false;
  return true;
}

export function inferOwnershipGroup(input: {
  sourceId?: string | null;
  sourceName?: string | null;
  publisherOwnership?: string | null;
  at?: string | Date;
}): OwnershipResolution {
  const sourceId = (input.sourceId ?? "").toLowerCase();
  const name = (input.sourceName ?? "").toLowerCase();
  const ownership = (input.publisherOwnership ?? "").toLowerCase();
  const asOf = toIsoDate(input.at);
  // 1) Dated historical edges (respect effective dates)
  for (const edge of OWNERSHIP_HISTORY) {
    const hitSource = edge.sourceIds.some((id) => sourceId === id || sourceId.startsWith(`${id}-`));
    if (hitSource && inEffect(asOf, edge.effectiveFrom, edge.effectiveTo)) {
      return {
        version: OWNERSHIP_GRAPH_VERSION,
        groupId: edge.ownerId,
        groupName: edge.ownerName,
        matched: `history:${sourceId}`,
        effectiveFrom: edge.effectiveFrom,
        effectiveTo: edge.effectiveTo,
        source: edge.source,
        asOf,
      };
    }
  }
  // 2) Static ownership registry
  for (const g of OWNERSHIP_GROUPS) {
    if (g.sourceIds.some((id) => sourceId === id || sourceId.startsWith(`${id}-`))) {
      return {
        version: OWNERSHIP_GRAPH_VERSION,
        groupId: g.id,
        groupName: g.name,
        matched: `source:${sourceId}`,
        effectiveFrom: DEFAULT_EFFECTIVE_FROM,
        effectiveTo: null,
        source: STATIC_EDGE_SOURCE,
        asOf,
      };
    }
    if (g.aliases.some((a) => ownership === a || ownership.includes(a) || name === a)) {
      return {
        version: OWNERSHIP_GRAPH_VERSION,
        groupId: g.id,
        groupName: g.name,
        matched: `owner:${g.name}`,
        effectiveFrom: DEFAULT_EFFECTIVE_FROM,
        effectiveTo: null,
        source: `publisher ownership field (${g.name})`,
        asOf,
      };
    }
  }
  const fallbackId = sourceId || name || "unknown";
  return {
    version: OWNERSHIP_GRAPH_VERSION,
    groupId: `independent:${fallbackId}`,
    groupName: input.publisherOwnership || input.sourceName || input.sourceId || "Independent",
    matched: null,
    effectiveFrom: DEFAULT_EFFECTIVE_FROM,
    effectiveTo: null,
    source: "fallback (unmapped source)",
    asOf,
  };
}

/** Owner -> titles graph active at a date, including all dated edges for auditability. */
export function ownershipGraphAt(at?: string | Date) {
  const asOf = toIsoDate(at);
  const knownSources = [...new Set([...OWNERSHIP_GROUPS.flatMap((g) => g.sourceIds), ...OWNERSHIP_HISTORY.flatMap((e) => e.sourceIds)])].sort();
  const byOwner = new Map<string, { ownerId: string; ownerName: string; sources: { sourceId: string; effectiveFrom: string; effectiveTo: string | null; source: string; active: boolean }[] }>();
  for (const sid of knownSources) {
    const res = inferOwnershipGroup({ sourceId: sid, at: asOf });
    // For sources with historical edges, include all dated edges (active + inactive) under their owner for audit.
    const edges = OWNERSHIP_HISTORY.filter((e) => e.sourceIds.includes(sid));
    const relevant = edges.length
      ? edges.map((e) => ({ sourceId: sid, effectiveFrom: e.effectiveFrom, effectiveTo: e.effectiveTo, source: e.source, active: inEffect(asOf, e.effectiveFrom, e.effectiveTo), ownerId: e.ownerId, ownerName: e.ownerName }))
      : [
          {
            sourceId: sid,
            effectiveFrom: res.effectiveFrom,
            effectiveTo: res.effectiveTo,
            source: res.source,
            active: res.groupId === inferOwnershipGroup({ sourceId: sid, at: asOf }).groupId,
            ownerId: res.groupId,
            ownerName: res.groupName,
          },
        ];
    for (const e of relevant) {
      let owner = byOwner.get(e.ownerId);
      if (!owner) {
        owner = { ownerId: e.ownerId, ownerName: e.ownerName, sources: [] };
        byOwner.set(e.ownerId, owner);
      }
      owner.sources.push({ sourceId: e.sourceId, effectiveFrom: e.effectiveFrom, effectiveTo: e.effectiveTo, source: e.source, active: e.active });
    }
  }
  const owners = [...byOwner.values()]
    .map((o) => ({
      ...o,
      sources: o.sources.sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.effectiveFrom.localeCompare(b.effectiveFrom)),
      activeSourceIds: [...new Set(o.sources.filter((s) => s.active).map((s) => s.sourceId))].sort(),
    }))
    .filter((o) => o.sources.length > 0)
    .sort((a, b) => a.ownerId.localeCompare(b.ownerId));
  return {
    version: OWNERSHIP_GRAPH_VERSION,
    asOf,
    owners,
    provenance: {
      version: OWNERSHIP_GRAPH_VERSION,
      rule: "dated ownership edges (effectiveFrom inclusive, effectiveTo exclusive); active owners resolved at asOf; static registry fallback; sources recorded per edge",
      historyEdges: OWNERSHIP_HISTORY.length,
    },
  };
}
