/** Token-bounded evidence pack per claim for MCP agents (PRJ-5668). */
import { verdictTaxonomyAnnotation, type Story, type StoryCluster } from "@biaslens/shared";
import { explainStoryLabels } from "./labels";
import { buildIndependentCorroboration, type CorroborationOrigin } from "./corroboration";

export const EVIDENCE_PACK_VERSION = "evidence-pack-v1";
export const VERDICT_VERSION = "verdict-v1";
export const EVIDENCE_PACK_TOKEN_BUDGET = 1200;

export type VerdictStatus =
  | "corroborated"
  | "supported"
  | "single_source"
  | "unverified"
  | "disputed"
  | "false"
  | "missing_context"
  | "corrected"
  | "retracted"
  | "satire";

export interface EvidencePackCorrection {
  sourceId: string;
  type: "correction" | "retraction";
  severity: "minor" | "major" | "critical";
  note: string;
  correctedHeadline?: string | null;
  sourceUrl?: string | null;
  publishedAt?: string;
}

export interface EvidencePack {
  version: string;
  storyId: string;
  clusterId: string;
  headline: string;
  verdict: {
    status: VerdictStatus;
    label: string;
    confidence: number;
    rationale: string;
    provenance: { version: string; rule: string; inputs: Record<string, unknown>; computedAt: string };
    /** Verdict taxonomy annotation (supported/disputed/false/unverified/missing_context + criteria/re-review) PRJ-5667. */
    taxonomy: {
      version: string;
      category: string;
      label: string;
      displayWording: string;
      criteria: string;
      requiredEvidence: string[];
      reReviewAfterDays: number | null;
      reviewDueAt: string | null;
      firstClass: boolean;
    };
  };
  factCheckLinks: { source: string; url: string | null; type: string; severity: string; note: string; publishedAt?: string }[];
  primaryEvidence: {
    storyId: string;
    sourceId: string;
    sourceName: string;
    url: string;
    headline: string;
    excerpt: string | null;
    publishedAt: string | null;
    role: "representative" | "corroborating";
    biasScore: number | null;
  }[];
  corroboration: {
    distinctSources: number;
    /** Factual corroboration credits after collapsing syndication groups (PRJ-5619). */
    credits: number;
    sourceIds: string[];
    origins: { sourceId: string; sourceName: string; url: string; headline: string; publishedAt: string | null }[];
    independentOriginCount: number;
    independentOrigins: CorroborationOrigin[];
    syndicationGroups: {
      groupId: string;
      originAgency: string | null;
      memberStoryIds: string[];
      memberSourceIds: string[];
      attribution: string;
      confidence: number;
    }[];
    totalMembers: number;
  };
  stanceSplit: { left: number; centre: number; right: number; total: number; spread: number; median: number };
  riskNotes: { id: string; label: string; severity: string; explanation: string }[];
  meta: { version: string; computedAt: string; tokenBudget: number; estimatedTokens: number; truncated: boolean };
}

export function estimateTokens(value: unknown): number {
  return Math.ceil(JSON.stringify(value).length / 4);
}

const UNCERTAINTY_FLAGS = new Set(["defamation_legal", "election_integrity", "health_misinfo", "prompt_injection"]);

export function buildEvidencePack(input: {
  story: Story;
  cluster: StoryCluster;
  members: Story[];
  sourceNameBySource?: Record<string, string>;
  corrections?: EvidencePackCorrection[];
  labels?: { id: string; label: string; severity: string; explanation: string }[];
  now?: Date;
  budgetTokens?: number;
}): EvidencePack {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const budget = input.budgetTokens ?? EVIDENCE_PACK_TOKEN_BUDGET;
  const src = (id: string) => input.sourceNameBySource?.[id] ?? id;
  const members = input.members.length ? input.members : [input.story];
  // Satire never corroborates a factual claim (PRJ-5674) and syndication groups count once (PRJ-5619).
  const factualMembers = members.filter((m) => !m.satire?.isSatire);
  const distinctSourceIds = [...new Set(factualMembers.map((m) => m.sourceId))];
  const syndicationGroups = input.cluster.syndicationGroups ?? [];
  const independent = buildIndependentCorroboration(factualMembers, syndicationGroups, { sourceNameBySource: input.sourceNameBySource });
  const corroborationCredits = input.story.satire?.isSatire ? 0 : independent.independentOriginCount;
  const corrections = input.corrections ?? [];
  const storyFlags = input.story.scores?.risk.flags ?? [];
  const riskTypes = [...new Set(storyFlags.map((f) => f.type))];
  const uncertaintyFlags = riskTypes.filter((t) => UNCERTAINTY_FLAGS.has(t));
  const retraction = corrections.find((c) => c.type === "retraction");
  const correction = corrections.find((c) => c.type === "correction");

  // Verdict: corrections/retractions > uncertainty risk flags > single-source > corroboration.
  let status: VerdictStatus;
  let label: string;
  let confidence: number;
  let rationale: string;
  const terms = storyFlags.map((f) => f.term).filter((t): t is string => Boolean(t));
  if (input.story.satire?.isSatire) {
    status = "satire";
    label = "Satire / parody";
    confidence = 0.95;
    rationale = `Satire/parody (${input.story.satire.kind}, confidence ${input.story.satire.confidence}); excluded from factual corroboration.`;
  } else if (retraction) {
    status = "retracted";
    label = "Retracted";
    confidence = 0.95;
    rationale = `Retraction recorded by ${src(retraction.sourceId)}: ${retraction.note}`.slice(0, 280);
  } else if (correction) {
    status = "corrected";
    label = "Corrected";
    confidence = 0.85;
    rationale = `Correction recorded by ${src(correction.sourceId)}: ${correction.note}`.slice(0, 280);
  } else if (uncertaintyFlags.length > 0) {
    status = "disputed";
    label = "Disputed / uncertain";
    confidence = 0.75;
    rationale = `Uncertainty flags fired (${uncertaintyFlags.join(", ")})${terms.length ? ` on terms: ${terms.slice(0, 4).join(", ")}` : ""}; treat claims as disputed until primary evidence confirms them.`;
  } else if (corroborationCredits <= 1) {
    status = "unverified";
    label = "Single-source / unverified";
    confidence = 0.7;
    const syndicatedOrigin = independent.origins.some((o) => o.kind === "syndication_group");
    if (distinctSourceIds.length > 1 && syndicatedOrigin) {
      rationale = `Syndicated wire copy: ${distinctSourceIds.length} outlets share one independent origin (${corroborationCredits} credit); no independent corroboration yet.`;
    } else if (distinctSourceIds.length > 1) {
      rationale = `Single-origin coverage: ${distinctSourceIds.length} outlets belong to one ownership/copy origin (${independent.origins[0]?.ownerGroup ?? "shared owner"}; ${corroborationCredits} credit); no independent corroboration yet.`;
    } else {
      rationale = `Single-source story: only ${distinctSourceIds.length} factual source (${src(distinctSourceIds[0] ?? input.story.sourceId)}) covers it; no independent corroboration yet.`;
    }
  } else {
    status = "corroborated";
    label = "Corroborated";
    confidence = Math.min(0.95, Math.round((0.55 + 0.1 * corroborationCredits) * 100) / 100);
    rationale = `${corroborationCredits} independent origin(s) from ${distinctSourceIds.length} factual source(s): ${independent.origins.map((o) => o.sourceNames.join(" + ")).join("; ")}.`;
  }
  const verdict = {
    status,
    label,
    confidence,
    rationale,
    provenance: {
      version: VERDICT_VERSION,
      rule: "satire exclusion > retraction > correction > uncertainty risk flags > independent origin corroboration (ownership graph + syndication + copy detection) > corroboration",
      inputs: {
        distinctSources: distinctSourceIds.length,
        corroborationCredits,
        independentOriginCount: independent.independentOriginCount,
        origins: independent.origins.map((o) => ({ kind: o.kind, sources: o.sourceNames })),
        syndicationGroups: syndicationGroups.length,
        satire: Boolean(input.story.satire?.isSatire),
        riskFlags: uncertaintyFlags,
        corrections: corrections.map((c) => c.type),
      },
      computedAt: nowIso,
    },
    taxonomy: verdictTaxonomyAnnotation(status, nowIso),
  };

  const factCheckLinks = corrections.map((c) => ({
    source: src(c.sourceId),
    url: c.sourceUrl ?? null,
    type: c.type,
    severity: c.severity,
    note: c.note.slice(0, 200),
    publishedAt: c.publishedAt,
  }));

  // Primary evidence: representative first, then earliest from each additional factual source.
  const evidencePool = factualMembers.length ? factualMembers : members;
  const rep = evidencePool.find((m) => m.id === input.cluster.representativeArticleId) ?? evidencePool[0] ?? input.story;
  const ordered: Story[] = [rep];
  const seenSources = new Set([rep.sourceId]);
  const others = evidencePool.filter((m) => m.id !== rep.id).sort((a, b) => (a.publishedAt ?? a.fetchedAt).localeCompare(b.publishedAt ?? b.fetchedAt));
  for (const m of others) {
    if (!seenSources.has(m.sourceId)) {
      ordered.push(m);
      seenSources.add(m.sourceId);
    }
  }
  for (const m of others) if (!ordered.includes(m)) ordered.push(m);

  const makeEvidence = (limit: number, excerptCap: number) =>
    ordered.slice(0, limit).map((m) => ({
      storyId: m.id,
      sourceId: m.sourceId,
      sourceName: src(m.sourceId),
      url: m.canonicalUrl || m.url,
      headline: m.title,
      excerpt: m.excerpt ? m.excerpt.slice(0, excerptCap) : null,
      publishedAt: m.publishedAt ?? null,
      role: (m.id === rep.id ? "representative" : "corroborating") as "representative" | "corroborating",
      biasScore: m.scores?.bias.score ?? null,
    }));

  const origins = distinctSourceIds.map((sid) => {
    const m = factualMembers.find((x) => x.sourceId === sid) ?? members.find((x) => x.sourceId === sid)!;
    return { sourceId: sid, sourceName: src(sid), url: m.canonicalUrl || m.url, headline: m.title, publishedAt: m.publishedAt ?? null };
  });

  const biasValues = (factualMembers.length ? factualMembers : members).map((m) => m.scores?.bias.score).filter((n): n is number => typeof n === "number");
  const stance = { left: 0, centre: 0, right: 0 };
  for (const v of biasValues) {
    if (v <= -15) stance.left++;
    else if (v >= 15) stance.right++;
    else stance.centre++;
  }
  const sortedBias = [...biasValues].sort((a, b) => a - b);
  const median = sortedBias.length ? sortedBias[Math.floor((sortedBias.length - 1) / 2)] : 0;
  const stanceSplit = {
    ...stance,
    total: biasValues.length,
    spread: input.cluster.bias?.spread ?? (sortedBias.length ? sortedBias[sortedBias.length - 1] - sortedBias[0] : 0),
    median,
  };

  const labels = input.labels ?? explainStoryLabels(input.story, input.cluster);
  const riskNotes = labels.slice(0, 6).map((l) => ({ id: l.id, label: l.label, severity: l.severity, explanation: l.explanation }));

  const buildPack = (opts: { evidenceLimit: number; excerptCap: number; originLimit: number; noteLimit: number; truncated: boolean }): EvidencePack => {
    const pack: EvidencePack = {
      version: EVIDENCE_PACK_VERSION,
      storyId: input.story.id,
      clusterId: input.cluster.id,
      headline: input.story.title,
      verdict,
      factCheckLinks: factCheckLinks.slice(0, 4),
      primaryEvidence: makeEvidence(opts.evidenceLimit, opts.excerptCap),
      corroboration: {
        distinctSources: distinctSourceIds.length,
        credits: corroborationCredits,
        sourceIds: distinctSourceIds,
        origins: origins.slice(0, opts.originLimit),
        independentOriginCount: independent.independentOriginCount,
        independentOrigins: independent.origins.slice(0, opts.originLimit),
        syndicationGroups: syndicationGroups.slice(0, opts.originLimit),
        totalMembers: members.length,
      },
      stanceSplit,
      riskNotes: riskNotes.slice(0, opts.noteLimit),
      meta: {
        version: EVIDENCE_PACK_VERSION,
        computedAt: nowIso,
        tokenBudget: budget,
        estimatedTokens: 0,
        truncated: opts.truncated,
      },
    };
    pack.meta.estimatedTokens = estimateTokens(pack);
    return pack;
  };

  const steps = [
    { evidenceLimit: 6, excerptCap: 180, originLimit: 6, noteLimit: 6, truncated: false },
    { evidenceLimit: 4, excerptCap: 140, originLimit: 4, noteLimit: 4, truncated: true },
    { evidenceLimit: 3, excerptCap: 100, originLimit: 3, noteLimit: 3, truncated: true },
    { evidenceLimit: 2, excerptCap: 80, originLimit: 2, noteLimit: 2, truncated: true },
    { evidenceLimit: 1, excerptCap: 60, originLimit: 1, noteLimit: 1, truncated: true },
    { evidenceLimit: 1, excerptCap: 40, originLimit: 1, noteLimit: 0, truncated: true },
  ];
  let pack = buildPack(steps[0]);
  for (let i = 1; i < steps.length && pack.meta.estimatedTokens > budget; i++) pack = buildPack(steps[i]);
  return pack;
}
