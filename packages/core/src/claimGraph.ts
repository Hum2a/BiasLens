/**
 * What supports or contradicts each claim in a story, as a graph an agent can walk without re-reading the coverage (PRJ-5659).
 * Built on request from claims, reports, fact-checks, official publications and names already held. Nothing is stored.
 */
import type { CanonicalClaim } from "./claimDedup";
import type { FactCheckMatch } from "./factCheckMatch";
import type { PrimarySourceMatch } from "./primarySource";

export const CLAIM_GRAPH_VERSION = "claim-graph-v1";
export const CLAIM_GRAPH = { claims: 10, maxClaims: 25, maxNodes: 80, storiesPerName: 3 } as const;

export type GraphNodeKind = "claim" | "report" | "official" | "fact_check" | "name" | "story_group";
export type GraphEdgeKind = "supports" | "refutes" | "reports" | "unclear" | "published_by" | "checked_by" | "names" | "part_of" | "also_in";

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  url?: string;
}
export interface GraphEdge {
  from: string;
  to: string;
  kind: GraphEdgeKind;
  /** Where this link comes from: an outlet or body, and the rule that made it. */
  source: { id: string; name: string; rule: string };
  /** When the thing it links to was published, or when BiasLens first saw it. */
  at: string;
}
export interface ClaimGraph {
  version: string;
  groupId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Claims only one report makes, with nothing for or against: no second report, denial, fact-check or official publication. */
  orphans: string[];
  /** Claims in the story, before the limit. */
  totalClaims: number;
  truncated: boolean;
}

export interface ClaimGraphInput {
  group: { id: string; headline: string; at: string };
  claims: CanonicalClaim[];
  stories: Map<string, { title: string; url: string; at: string }>;
  factChecks: (claim: CanonicalClaim) => FactCheckMatch[];
  official: (claim: CanonicalClaim) => PrimarySourceMatch[];
  names: (claim: CanonicalClaim) => { slug: string; name: string; alsoIn: { id: string; headline: string; at: string }[] }[];
  now: Date;
  limit?: number;
  /** Return only this claim and what it touches. */
  claimId?: string;
}

export function buildClaimGraph(input: ClaimGraphInput): ClaimGraph {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const orphans: string[] = [];
  let truncated = false;
  const group = `group:${input.group.id}`;
  nodes.set(group, { id: group, kind: "story_group", label: input.group.headline });
  /** Adds the node and its link together, so no link ever points at a node that was left out. */
  const link = (from: string, node: GraphNode, edge: Omit<GraphEdge, "from" | "to">) => {
    if (!nodes.has(node.id)) {
      if (nodes.size >= CLAIM_GRAPH.maxNodes) return void (truncated = true);
      nodes.set(node.id, node);
    }
    edges.set(`${from}|${edge.kind}|${node.id}`, { from, to: node.id, ...edge });
  };
  const limit = Math.min(CLAIM_GRAPH.maxClaims, Math.max(1, input.limit ?? CLAIM_GRAPH.claims));
  const wanted = input.claimId ? input.claims.filter((c) => c.canonicalId === input.claimId) : input.claims;
  // Orphans are listed for the whole story, so the limit never hides one.
  const evidence = wanted.map((c) => {
    const checks = input.factChecks(c).filter((m) => m.band === "match");
    const official = input.official(c);
    const reports = new Set([...c.mentions, ...c.denials].map((m) => m.storyId));
    if (reports.size < 2 && !checks.length && !official.length) orphans.push(c.canonicalId);
    return { c, checks, official };
  });
  if (evidence.length > limit) truncated = true;
  const nowIso = input.now.toISOString();
  for (const { c, checks, official } of evidence.slice(0, limit)) {
    if (nodes.size >= CLAIM_GRAPH.maxNodes) {
      truncated = true;
      break;
    }
    const id = `claim:${c.canonicalId}`;
    nodes.set(id, { id, kind: "claim", label: c.text });
    edges.set(`${id}|part_of`, { from: id, to: group, kind: "part_of", source: { id: c.firstSource.sourceId, name: c.firstSource.sourceName, rule: "claim-dedup" }, at: c.firstSource.publishedAt ?? input.stories.get(c.firstSource.storyId)?.at ?? input.group.at });
    const report = (m: { storyId: string; sourceId: string; sourceName: string }, kind: GraphEdgeKind) => {
      const s = input.stories.get(m.storyId);
      if (s) link(id, { id: `report:${m.storyId}`, kind: "report", label: s.title, url: s.url }, { kind, source: { id: m.sourceId, name: m.sourceName, rule: "claim-stance" }, at: s.at });
    };
    for (const m of c.denials) report(m, m.deniedBy ? "reports" : "refutes");
    for (const m of c.mentions) report(m, m.stance);
    for (const f of checks) link(id, { id: `check:${f.reviewId}`, kind: "fact_check", label: `${f.originalRating}: ${f.claimReviewed}`, url: f.url }, { kind: "checked_by", source: { id: f.reviewId, name: f.sourceName, rule: f.version }, at: f.reviewDate ?? nowIso });
    for (const o of official) link(id, { id: `official:${o.storyId}`, kind: "official", label: o.title, url: o.url }, { kind: "published_by", source: { id: o.sourceId, name: o.body, rule: "primary-source" }, at: o.publishedAt ?? nowIso });
    for (const n of input.names(c)) {
      const name = `name:${n.slug}`;
      link(id, { id: name, kind: "name", label: n.name }, { kind: "names", source: { id: c.firstSource.sourceId, name: c.firstSource.sourceName, rule: "name-pages" }, at: c.firstSource.publishedAt ?? input.group.at });
      if (nodes.has(name)) for (const g of n.alsoIn.slice(0, CLAIM_GRAPH.storiesPerName)) link(name, { id: `group:${g.id}`, kind: "story_group", label: g.headline }, { kind: "also_in", source: { id: "biaslens", name: "BiasLens", rule: "name-pages" }, at: g.at });
    }
  }
  return { version: CLAIM_GRAPH_VERSION, groupId: input.group.id, nodes: [...nodes.values()], edges: [...edges.values()], orphans, totalClaims: input.claims.length, truncated };
}
