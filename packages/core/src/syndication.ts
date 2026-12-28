/** Syndicated wire-copy detection, grouping and corroboration-credit counting (PRJ-5619). */
import { inferSourceRole, type Story, type SyndicationGraph } from "@biaslens/shared";

export const SYNDICATION_VERSION = "syndication-v1";
export const SYNDICATION_GRAPH_VERSION = "syndication-graph-v1";

export interface SyndicationInfo {
  version: string;
  originAgency: string | null;
  wireCopy: boolean;
  credits: string[];
  confidence: number;
  provenance: { version: string; rule: string };
}

export interface SyndicationGroup {
  groupId: string;
  originAgency: string | null;
  memberStoryIds: string[];
  memberSourceIds: string[];
  attribution: string;
  confidence: number;
}

export const SYNDICATION_RULE =
  "agency credits/boilerplate in author/headline/excerpt or wire source role -> wire copy; duplicate groups spanning >=2 outlets with agency/wire credit or exact title+date/guid collapse -> one syndication group";

const AGENCY_PATTERNS: { pattern: RegExp; agency: string; credit: string }[] = [
  { pattern: /\bthomson reuters\b|\breuters\b|\(reuters\)/i, agency: "Reuters", credit: "Reuters" },
  { pattern: /\bassociated press\b|\(ap\)|\bap news\b/i, agency: "Associated Press", credit: "Associated Press" },
  { pattern: /\bafp\b|\bagence france-presse\b/i, agency: "AFP", credit: "AFP" },
  { pattern: /\bpa media\b|\bpress association\b/i, agency: "PA Media", credit: "PA Media" },
  { pattern: /\bbloomberg\b/i, agency: "Bloomberg", credit: "Bloomberg" },
  { pattern: /\bdpa\b|\bdeutsche presse-agentur\b/i, agency: "DPA", credit: "DPA" },
];

const BOILERPLATE_PATTERNS: { pattern: RegExp; credit: string }[] = [
  { pattern: /\breporting by\b/i, credit: "reporting by line" },
  { pattern: /\bediting by\b/i, credit: "editing by line" },
  { pattern: /\badditional reporting by\b/i, credit: "additional reporting line" },
  { pattern: /\bvia (reuters|ap|afp|pa media|bloomberg|dpa)\b/i, credit: "via-agency credit" },
  { pattern: /\((reuters|ap|afp|pa media|bloomberg|dpa)\)/i, credit: "parenthetical agency credit" },
];

export function detectSyndication(input: {
  title: string;
  excerpt?: string | null;
  author?: string | null;
  sourceId?: string | null;
  sourceName?: string | null;
  url?: string | null;
}): SyndicationInfo {
  const hay = `${input.title ?? ""}\n${input.excerpt ?? ""}\n${input.author ?? ""}`;
  const credits: string[] = [];
  const agencies: string[] = [];
  for (const def of AGENCY_PATTERNS) {
    if (def.pattern.test(hay)) {
      agencies.push(def.agency);
      credits.push(def.credit);
    }
  }
  for (const b of BOILERPLATE_PATTERNS) {
    if (b.pattern.test(hay)) credits.push(b.credit);
  }
  const role = inferSourceRole({ sourceId: input.sourceId, sourceName: input.sourceName, url: input.url });
  const originAgency = agencies[0] ?? (role.role === "wire" ? role.roleName : null);
  const wireCopy = originAgency !== null || role.role === "wire";
  const confidence = agencies.length > 0 ? 0.92 : role.role === "wire" ? 0.85 : hasBoilerplateLine(input) ? 0.6 : 0.05;
  return {
    version: SYNDICATION_VERSION,
    originAgency,
    wireCopy,
    credits: [...new Set(credits)],
    confidence,
    provenance: { version: SYNDICATION_VERSION, rule: SYNDICATION_RULE },
  };
}

function hasBoilerplateLine(input: { title: string; excerpt?: string | null; author?: string | null }): boolean {
  const hay = `${input.title ?? ""}\n${input.excerpt ?? ""}\n${input.author ?? ""}`;
  return /\breporting by\b|\bediting by\b|\badditional reporting by\b/i.test(hay);
}

/**
 * Build syndication groups from duplicate groups spanning multiple outlets.
 * A group forms when duplicate members span >=2 sources and either carry an agency/wire credit or
 * are exact title+date/guid copies (boilerplate fingerprints). Groups count once toward corroboration.
 */
export function buildSyndicationGroups(input: {
  stories: Story[];
  duplicateGroups: { canonicalId: string; memberIds: string[]; reason: string }[];
}): SyndicationGroup[] {
  const byId = new Map(input.stories.map((s) => [s.id, s]));
  const groups: SyndicationGroup[] = [];
  const used = new Set<string>();
  for (const dg of input.duplicateGroups) {
    const dupKey = [...dg.memberIds].sort().join("|");
    if (used.has(dupKey)) continue;
    const members = dg.memberIds.map((id) => byId.get(id)).filter((s): s is Story => Boolean(s));
    const sourceIds = [...new Set(members.map((m) => m.sourceId))];
    if (sourceIds.length < 2) continue;
    const agency = members.map((m) => m.syndication?.originAgency).find((a): a is string => Boolean(a)) ?? null;
    const anyWireCredit = members.some((m) => m.syndication?.wireCopy || (m.syndication?.credits?.length ?? 0) > 0);
    const sameTitleDate =
      members.length >= 2 &&
      members.every(
        (m) =>
          m.title.trim().toLowerCase() === members[0].title.trim().toLowerCase() &&
          (m.publishedAt ?? "").slice(0, 10) === (members[0].publishedAt ?? "").slice(0, 10) &&
          (m.publishedAt ?? "") !== "",
      );
    const exactCopy = dg.reason === "title_date" || dg.reason === "guid" || sameTitleDate;
    const wireRole = members.some((m) => inferSourceRole({ sourceId: m.sourceId }).role === "wire");
    if (!agency && !anyWireCredit && !wireRole && !exactCopy) continue;
    const attribution = agency
      ? `Wire copy credited to ${agency}`
      : wireRole
        ? "Wire agency copy across outlets"
        : `Near-identical copy across ${sourceIds.length} outlets`;
    groups.push({
      groupId: `sg_${dg.canonicalId.replace(/^st_/, "")}`,
      originAgency: agency,
      memberStoryIds: members.map((m) => m.id).sort(),
      memberSourceIds: sourceIds.sort(),
      attribution,
      confidence: agency ? 0.9 : wireRole ? 0.8 : 0.65,
    });
    used.add(dupKey);
  }
  return groups.sort((a, b) => a.groupId.localeCompare(b.groupId));
}

/**
 * Outlet -> agency / syndication relationships graph (PRJ-5707): every syndication group becomes an edge
 * linking its member outlets to one origin agency (or to an uncredited shared-copy group), and agencyOutlets
 * indexes outlets by agency for independence queries.
 */
export function buildSyndicationGraph(groups: SyndicationGroup[]): SyndicationGraph {
  const edges = groups
    .map((g) => ({
      groupId: g.groupId,
      agency: g.originAgency,
      sourceIds: [...new Set(g.memberSourceIds)].sort(),
      storyIds: [...new Set(g.memberStoryIds)].sort(),
      attribution: g.attribution,
      confidence: g.confidence,
    }))
    .sort((a, b) => a.groupId.localeCompare(b.groupId));
  const agencyOutlets: Record<string, string[]> = {};
  for (const e of edges) {
    if (!e.agency) continue;
    const set = new Set([...(agencyOutlets[e.agency] ?? []), ...e.sourceIds]);
    agencyOutlets[e.agency] = [...set].sort();
  }
  const sortedAgencyOutlets = Object.fromEntries(Object.entries(agencyOutlets).sort(([a], [b]) => a.localeCompare(b)));
  return {
    version: SYNDICATION_GRAPH_VERSION,
    edges,
    agencyOutlets: sortedAgencyOutlets,
    provenance: {
      version: SYNDICATION_GRAPH_VERSION,
      rule: "each syndication group yields one edge from origin agency/wire credit to member outlets; agencyOutlets indexes outlets per agency; shared uncredited copy groups have agency=null",
    },
  };
}

/** Count distinct factual corroboration credits: each syndication group counts once; satire never counts. */
export function computeCorroborationCredits(
  stories: Pick<Story, "id" | "sourceId" | "satire">[],
  groups: SyndicationGroup[],
): { distinctSources: number; credits: number; sourceIds: string[] } {
  const factual = stories.filter((s) => !s.satire?.isSatire);
  const sourceIds = [...new Set(factual.map((s) => s.sourceId))];
  // Only count groups whose member sources are present in this story set.
  const sourceToGroup = new Map<string, string>();
  for (const g of groups) {
    // A group collapses its member sources into one credit when at least 2 of them are in the factual set.
    const present = g.memberSourceIds.filter((sid) => sourceIds.includes(sid));
    if (present.length >= 2) for (const sid of present) sourceToGroup.set(sid, g.groupId);
  }
  const tokens = new Set<string>();
  for (const sid of sourceIds) tokens.add(sourceToGroup.get(sid) ?? `src:${sid}`);
  return { distinctSources: sourceIds.length, credits: tokens.size, sourceIds };
}
