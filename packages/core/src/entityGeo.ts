/**
 * Entity salience, geographic extraction/story scope and entity/topic drift discovery
 * (PRJ-5690, PRJ-5692, PRJ-5693). Deterministic/offline; proposals need human approval.
 */
import { extractNamedEntities, type EntityMention, type EntityType } from "./ner";
import { geoTagFor, type GeoTag } from "./geo";
import type { Feed, Publisher } from "@biaslens/shared";

export const ENTITY_SALIENCE_VERSION = "entity-salience-v1";
export const GEO_SCOPE_VERSION = "geo-scope-v1";
export const DRIFT_DISCOVERY_VERSION = "entity-topic-drift-v1";

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
function hash16(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

// ---------------- Entity salience (PRJ-5690) ----------------

export interface EntitySalienceComponents {
  headlinePresence: number; // 0..1
  position: number; // 0..1 (earlier mention in headline = higher)
  frequency: number; // 0..1 normalized against max mentions in this input
  claimParticipation: number; // 0..1 fraction of claims mentioning entity
}

export interface SalientEntity {
  name: string;
  type: EntityType;
  confidence: number;
  salience: number;
  components: EntitySalienceComponents;
  evidence: { field: "headline" | "excerpt"; start: number; end: number; text: string }[];
}

export interface EntitySalienceResult {
  version: string;
  entities: SalientEntity[];
  topEntity: SalientEntity | null;
  topEntities: SalientEntity[];
  provenance: { version: string; ruleVersion: string; inputHash: string; modelVersion: string };
  notes: string[];
}

/** Score entity salience from headline presence, position, frequency and claim participation. */
export function computeEntitySalience(input: { title: string; excerpt?: string | null; claims?: string[] }): EntitySalienceResult {
  const ner = extractNamedEntities(input.title ?? "", input.excerpt);
  const title = input.title ?? "";
  const claims = (input.claims ?? []).map((c) => c.toLowerCase());
  const maxMentions = Math.max(1, ...ner.entities.map((e) => e.mentions.length));
  const entities: SalientEntity[] = ner.entities.map((e) => {
    const headlineMentions = e.mentions.filter((m) => m.field === "headline");
    const headlinePresence = headlineMentions.length > 0 ? 1 : 0;
    const firstHeadlineStart = headlineMentions.length ? Math.min(...headlineMentions.map((m) => m.start)) : null;
    const position = firstHeadlineStart !== null ? round4(clamp(1 - firstHeadlineStart / Math.max(1, title.length), 0, 1)) : 0;
    const frequency = round4(clamp(e.mentions.length / maxMentions, 0, 1));
    const claimParticipation = claims.length ? round4(claims.filter((c) => c.includes(e.name.toLowerCase())).length / claims.length) : 0;
    const salience = round4(clamp(0.4 * headlinePresence + 0.25 * position + 0.2 * frequency + 0.15 * claimParticipation, 0, 1));
    const evidence: { field: "headline" | "excerpt"; start: number; end: number; text: string }[] = e.mentions.map((m: EntityMention) => ({ field: m.field, start: m.start, end: m.end, text: m.text }));
    return { name: e.name, type: e.type, confidence: e.confidence, salience, components: { headlinePresence, position, frequency, claimParticipation }, evidence };
  });
  entities.sort((a, b) => b.salience - a.salience || b.confidence - a.confidence || a.name.localeCompare(b.name));
  const topEntity = entities[0] ?? null;
  return {
    version: ENTITY_SALIENCE_VERSION,
    entities,
    topEntity,
    topEntities: entities.slice(0, 5),
    provenance: { version: ENTITY_SALIENCE_VERSION, ruleVersion: "headline-presence(0.4)+position(0.25)+frequency(0.2)+claimParticipation(0.15)", inputHash: hash16(`${title}|${input.excerpt ?? ""}|${claims.join("|")}`), modelVersion: "ner-v1" },
    notes: ["Salience distinguishes main subjects from passing mentions; top entity is deterministic for identical input.", "Entity extraction is metadata/headline+excerpt only."],
  };
}

// ---------------- Geographic extraction + scope (PRJ-5692) ----------------

export type StoryScope = "local" | "regional" | "national" | "global" | "unknown";

export interface GazetteerEntry {
  name: string;
  country: string;
  region?: string;
  scope: StoryScope;
  terms: string[];
  contextTerms?: string[];
}

/** Seed gazetteer including ambiguous place names resolved by context terms (e.g. Springfield). */
export const DEFAULT_GAZETTEER: GazetteerEntry[] = [
  { name: "London", country: "GB", region: "England", scope: "local", terms: ["london", "londoner", "londoners"] },
  { name: "Manchester", country: "GB", region: "England", scope: "local", terms: ["manchester"] },
  { name: "Leeds", country: "GB", region: "England", scope: "local", terms: ["leeds"] },
  { name: "Edinburgh", country: "GB", region: "Scotland", scope: "local", terms: ["edinburgh"] },
  { name: "Glasgow", country: "GB", region: "Scotland", scope: "local", terms: ["glasgow"] },
  { name: "Cardiff", country: "GB", region: "Wales", scope: "local", terms: ["cardiff"] },
  { name: "Belfast", country: "GB", region: "Northern Ireland", scope: "local", terms: ["belfast"] },
  { name: "England", country: "GB", region: "England", scope: "regional", terms: ["england", "english"] },
  { name: "Scotland", country: "GB", region: "Scotland", scope: "regional", terms: ["scotland", "scottish"] },
  { name: "Wales", country: "GB", region: "Wales", scope: "regional", terms: ["wales", "welsh"] },
  { name: "Northern Ireland", country: "GB", region: "Northern Ireland", scope: "regional", terms: ["northern ireland", "northern irish"] },
  { name: "United Kingdom", country: "GB", region: "UK", scope: "national", terms: ["united kingdom", "uk", "britain", "british"] },
  { name: "United States", country: "US", region: "US", scope: "national", terms: ["united states", "usa", "us", "america", "american"] },
  { name: "Illinois", country: "US", region: "Illinois", scope: "regional", terms: ["illinois"] },
  { name: "Massachusetts", country: "US", region: "Massachusetts", scope: "regional", terms: ["massachusetts"] },
  { name: "Springfield", country: "US", region: "Illinois", scope: "local", terms: ["springfield"], contextTerms: ["illinois", "state capital", "sangamon"] },
  { name: "Springfield", country: "US", region: "Massachusetts", scope: "local", terms: ["springfield"], contextTerms: ["massachusetts", "boston", "hampden"] },
  { name: "Paris", country: "FR", region: "Ile-de-France", scope: "local", terms: ["paris"], contextTerms: ["france", "french", "elysee"] },
  { name: "Paris", country: "US", region: "Texas", scope: "local", terms: ["paris"], contextTerms: ["texas", "lone star"] },
  { name: "France", country: "FR", region: "France", scope: "national", terms: ["france", "french"] },
  { name: "Germany", country: "DE", region: "Germany", scope: "national", terms: ["germany", "german"] },
  { name: "European Union", country: "EU", region: "Europe", scope: "global", terms: ["european union", "eu", "brussels"] },
  { name: "United Nations", country: "GLOBAL", region: "Global", scope: "global", terms: ["united nations", "un", "global", "worldwide", "international"] },
];

export interface ExtractedLocation {
  name: string;
  country: string;
  region: string | null;
  scope: StoryScope;
  matchedTerm: string;
  confidence: number;
  evidence: { field: "headline" | "excerpt"; term: string; index: number }[];
  ambiguity: { candidates: { name: string; country: string; region: string | null }[]; resolvedBy: string | null; ambiguous: boolean } | null;
}

export interface StoryGeoScopeResult {
  version: string;
  locations: ExtractedLocation[];
  primaryLocation: ExtractedLocation | null;
  storyScope: StoryScope;
  publisherCountry: string;
  ambiguityResolved: { name: string; chosen: { country: string; region: string | null }; by: string }[];
  geoTag: GeoTag;
  provenance: { version: string; ruleVersion: string; gazetteerSize: number; inputHash: string };
  notes: string[];
}

function findTerm(text: string, term: string): number {
  const t = term.trim().toLowerCase();
  if (!t) return -1;
  const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").exec(text);
  return m ? m.index + (m[1]?.length ?? 0) : -1;
}

/** Extract places, resolve ambiguous names using context terms and classify local/regional/national/global scope. */
export function extractStoryGeoScope(input: {
  title: string;
  excerpt?: string | null;
  publisher?: Publisher | null;
  feed?: Pick<Feed, "region"> | null;
  gazetteer?: GazetteerEntry[];
}): StoryGeoScopeResult {
  const gazetteer = input.gazetteer ?? DEFAULT_GAZETTEER;
  const title = input.title ?? "";
  const excerpt = input.excerpt ?? "";
  const full = `${title} ${excerpt}`;
  const lower = full.toLowerCase();
  const byTerm = new Map<string, GazetteerEntry[]>();
  for (const entry of gazetteer) {
    for (const term of entry.terms) {
      const k = term.toLowerCase();
      const list = byTerm.get(k) ?? [];
      list.push(entry);
      byTerm.set(k, list);
    }
  }
  const locations: ExtractedLocation[] = [];
  const ambiguityResolved: StoryGeoScopeResult["ambiguityResolved"] = [];
  for (const [term, entries] of [...byTerm.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const hIdx = findTerm(title, term);
    const eIdx = findTerm(excerpt, term);
    if (hIdx < 0 && eIdx < 0) continue;
    let chosen = entries[0];
    let resolvedBy: string | null = null;
    let ambiguous = false;
    let candidates = entries.map((e) => ({ name: e.name, country: e.country, region: e.region ?? null }));
    if (entries.length > 1) {
      const scored = entries.map((e) => ({
        entry: e,
        score: (e.contextTerms ?? []).filter((ct) => findTerm(full, ct) >= 0).length + (e.region ? e.region.split(/\s+/).filter((w) => w.length > 2 && findTerm(full, w) >= 0).length * 0.5 : 0),
      }));
      scored.sort((a, b) => b.score - a.score || a.entry.country.localeCompare(b.entry.country) || (a.entry.region ?? "").localeCompare(b.entry.region ?? ""));
      if (scored[0].score > 0 && scored[0].score > (scored[1]?.score ?? 0)) {
        chosen = scored[0].entry;
        resolvedBy = "context_terms";
        ambiguityResolved.push({ name: term, chosen: { country: chosen.country, region: chosen.region ?? null }, by: resolvedBy });
      } else {
        chosen = scored[0].entry;
        ambiguous = true;
      }
      candidates = scored.map((s) => ({ name: s.entry.name, country: s.entry.country, region: s.entry.region ?? null }));
    }
    const evidence: ExtractedLocation["evidence"] = [];
    if (hIdx >= 0) evidence.push({ field: "headline", term, index: hIdx });
    if (eIdx >= 0) evidence.push({ field: "excerpt", term, index: eIdx });
    const confidence = round4(clamp(0.55 + (hIdx >= 0 ? 0.25 : 0) + (resolvedBy ? 0.1 : 0) - (ambiguous ? 0.25 : 0), 0.1, 0.95));
    locations.push({
      name: chosen.name,
      country: chosen.country,
      region: chosen.region ?? null,
      scope: chosen.scope,
      matchedTerm: term,
      confidence,
      evidence,
      ambiguity: entries.length > 1 ? { candidates, resolvedBy, ambiguous } : null,
    });
  }
  locations.sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name) || a.matchedTerm.localeCompare(b.matchedTerm));
  // Keep the best-scoring entry per (name,country,region) merge duplicates from aliases.
  const deduped: ExtractedLocation[] = [];
  const seen = new Set<string>();
  for (const loc of locations) {
    const k = `${loc.name}|${loc.country}|${loc.region ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(loc);
  }
  const countries = new Set(deduped.map((l) => l.country));
  const scopes = new Set(deduped.map((l) => l.scope));
  let storyScope: StoryScope = "unknown";
  if (scopes.has("global") || countries.size > 1) storyScope = "global";
  else if (scopes.has("national")) storyScope = "national";
  else if (scopes.has("regional")) storyScope = "regional";
  else if (scopes.has("local")) storyScope = "local";
  else if (/global|worldwide|international/i.test(lower)) storyScope = "global";
  const primaryLocation = deduped.find((l) => l.confidence === deduped[0]?.confidence) ?? null;
  const geoTag = geoTagFor({ title, excerpt, publisher: input.publisher, feed: input.feed });
  return {
    version: GEO_SCOPE_VERSION,
    locations: deduped,
    primaryLocation,
    storyScope,
    publisherCountry: geoTag.publisherCountry,
    ambiguityResolved,
    geoTag,
    provenance: { version: GEO_SCOPE_VERSION, ruleVersion: "gazetteer match + context-term disambiguation + scope precedence global>national>regional>local", gazetteerSize: gazetteer.length, inputHash: hash16(`${title}|${excerpt}`) },
    notes: ["Ambiguous place names resolve via context terms; unresolved ties are marked ambiguous with lower confidence.", "Longest/best confidence location becomes primary; multi-country or global entries classify story scope as global."],
  };
}

// ---------------- Entity/topic drift discovery (PRJ-5693) ----------------

export interface DriftDiscoveryCluster {
  clusterId: string;
  title: string;
  excerpt?: string | null;
  entities?: string[];
  topics?: string[];
  topicConfidences?: Record<string, number>;
}

export interface DriftProposal {
  proposalId: string;
  kind: "entity" | "topic";
  term: string;
  frequency: number;
  sampleClusterIds: string[];
  proposedType: EntityType | "topic";
  averageConfidence: number | null;
  reason: string;
  status: "pending_human_approval" | "approved" | "rejected";
  requiresHumanApproval: true;
  reviewedBy: string | null;
  reviewedAt: string | null;
  provenance: { version: string; ruleVersion: string; kind: string; sampleClusterIds: string[] };
}

export interface DriftDiscoveryReport {
  version: string;
  generatedAt: string;
  clustersScanned: number;
  emergingEntities: { term: string; frequency: number; clusterIds: string[] }[];
  lowConfidenceTopics: { term: string; frequency: number; avgConfidence: number; clusterIds: string[] }[];
  proposals: DriftProposal[];
  taxonomyUnchanged: true;
  provenance: { version: string; ruleVersion: string; minFrequency: number; minTopicConfidence: number };
  notes: string[];
}

function normTerm(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Mine frequent unlinked entities + low-confidence topics and emit approval-gated proposals. */
export function mineDriftDiscovery(input: {
  clusters: DriftDiscoveryCluster[];
  taxonomyEntities?: string[];
  taxonomyTopics?: string[];
  minFrequency?: number;
  minTopicConfidence?: number;
  now?: Date;
}): DriftDiscoveryReport {
  const now = input.now ?? new Date();
  const minFrequency = Math.max(1, Math.floor(Number(input.minFrequency ?? 2) || 2));
  const minTopicConfidence = clamp(Number(input.minTopicConfidence ?? 0.6) || 0.6, 0, 1);
  const taxEntities = new Set((input.taxonomyEntities ?? []).map(normTerm));
  const taxTopics = new Set((input.taxonomyTopics ?? []).map(normTerm));
  const entityMap = new Map<string, { display: string; clusterIds: string[]; type: EntityType }>();
  const topicMap = new Map<string, { clusterIds: string[]; confidences: number[] }>();
  for (const c of input.clusters) {
    const ner = extractNamedEntities(c.title, c.excerpt);
    const names = new Map<string, { display: string; type: EntityType }>();
    for (const e of ner.entities) names.set(normTerm(e.name), { display: e.name, type: e.type });
    for (const explicit of c.entities ?? []) {
      const k = normTerm(explicit);
      if (k && !names.has(k)) names.set(k, { display: explicit.trim(), type: "other" });
    }
    for (const [k, v] of names) {
      if (taxEntities.has(k)) continue;
      const cur = entityMap.get(k) ?? { display: v.display, clusterIds: [], type: v.type };
      if (!cur.clusterIds.includes(c.clusterId)) cur.clusterIds.push(c.clusterId);
      entityMap.set(k, cur);
    }
    for (const topic of c.topics ?? []) {
      const k = normTerm(topic);
      if (!k || taxTopics.has(k)) continue;
      const conf = c.topicConfidences?.[topic] ?? c.topicConfidences?.[k] ?? 0;
      if (conf >= minTopicConfidence) continue;
      const cur = topicMap.get(k) ?? { clusterIds: [], confidences: [] };
      if (!cur.clusterIds.includes(c.clusterId)) {
        cur.clusterIds.push(c.clusterId);
        cur.confidences.push(conf);
      }
      topicMap.set(k, cur);
    }
  }
  const emergingEntities = [...entityMap.entries()]
    .filter(([, v]) => v.clusterIds.length >= minFrequency)
    .sort((a, b) => b[1].clusterIds.length - a[1].clusterIds.length || a[0].localeCompare(b[0]))
    .map(([k, v]) => ({ term: v.display, frequency: v.clusterIds.length, clusterIds: v.clusterIds.slice().sort() }));
  const entityTypeMap = new Map([...entityMap.entries()].map(([k, v]) => [normTerm(v.display), v.type]));
  const lowConfidenceTopics = [...topicMap.entries()]
    .filter(([, v]) => v.clusterIds.length >= minFrequency)
    .sort((a, b) => b[1].clusterIds.length - a[1].clusterIds.length || a[0].localeCompare(b[0]))
    .map(([k, v]) => ({ term: k, frequency: v.clusterIds.length, avgConfidence: round4(v.confidences.reduce((s, x) => s + x, 0) / Math.max(1, v.confidences.length)), clusterIds: v.clusterIds.slice().sort() }));
  const proposals: DriftProposal[] = [
    ...emergingEntities.map((e) => ({
      proposalId: `drift_${hash16(`entity|${normTerm(e.term)}`).slice(0, 12)}`,
      kind: "entity" as const,
      term: e.term,
      frequency: e.frequency,
      sampleClusterIds: e.clusterIds.slice(0, 5),
      proposedType: entityTypeMap.get(normTerm(e.term)) ?? "other",
      averageConfidence: null,
      reason: `Entity "${e.term}" appears in ${e.frequency} clusters but is not in the taxonomy.`,
      status: "pending_human_approval" as const,
      requiresHumanApproval: true as const,
      reviewedBy: null,
      reviewedAt: null,
      provenance: { version: DRIFT_DISCOVERY_VERSION, ruleVersion: "frequent-unlinked-entity", kind: "entity", sampleClusterIds: e.clusterIds.slice(0, 5) },
    })),
    ...lowConfidenceTopics.map((t) => ({
      proposalId: `drift_${hash16(`topic|${t.term}`).slice(0, 12)}`,
      kind: "topic" as const,
      term: t.term,
      frequency: t.frequency,
      sampleClusterIds: t.clusterIds.slice(0, 5),
      proposedType: "topic" as const,
      averageConfidence: t.avgConfidence,
      reason: `Topic "${t.term}" is below confidence ${minTopicConfidence} across ${t.frequency} clusters and not in taxonomy.`,
      status: "pending_human_approval" as const,
      requiresHumanApproval: true as const,
      reviewedBy: null,
      reviewedAt: null,
      provenance: { version: DRIFT_DISCOVERY_VERSION, ruleVersion: "low-confidence-topic", kind: "topic", sampleClusterIds: t.clusterIds.slice(0, 5) },
    })),
  ].sort((a, b) => b.frequency - a.frequency || a.kind.localeCompare(b.kind) || a.term.localeCompare(b.term));
  return {
    version: DRIFT_DISCOVERY_VERSION,
    generatedAt: now.toISOString(),
    clustersScanned: input.clusters.length,
    emergingEntities,
    lowConfidenceTopics,
    proposals,
    taxonomyUnchanged: true,
    provenance: { version: DRIFT_DISCOVERY_VERSION, ruleVersion: "min-frequency unlinked entities + low-confidence topics; proposals require human approval", minFrequency, minTopicConfidence },
    notes: ["Discovery never mutates taxonomy; every proposal starts pending_human_approval.", "Approved proposals are promoted only via promoteApprovedProposals."],
  };
}

/** Review a proposal (approve/reject); taxonomy still unchanged until promotion. */
export function reviewDriftProposal(proposal: DriftProposal, decision: "approve" | "reject", reviewer: string, now: Date = new Date()): DriftProposal {
  const rev = reviewer.trim();
  if (!rev) throw new Error("reviewer is required");
  if (proposal.status !== "pending_human_approval") throw new Error("proposal already reviewed");
  return { ...proposal, status: decision === "approve" ? "approved" : "rejected", reviewedBy: rev, reviewedAt: now.toISOString() };
}

/** Apply approved proposals to taxonomy; pending/rejected proposals are never added. */
export function promoteApprovedProposals(
  proposals: DriftProposal[],
  taxonomy: { entities: string[]; topics: string[] },
): { entities: string[]; topics: string[]; promotedProposalIds: string[] } {
  const entities = new Set(taxonomy.entities.map((e) => e.trim()).filter(Boolean));
  const topics = new Set(taxonomy.topics.map((t) => t.trim()).filter(Boolean));
  const promotedProposalIds: string[] = [];
  for (const p of proposals) {
    if (p.status !== "approved") continue;
    if (p.kind === "entity") entities.add(p.term);
    else topics.add(p.term);
    promotedProposalIds.push(p.proposalId);
  }
  return { entities: [...entities].sort(), topics: [...topics].sort(), promotedProposalIds };
}
