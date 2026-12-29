/** Recurring bias-audit programme: plan slices, partisan-cue parity, exposure share, regional relatability/UK bias and remediation (PRJ-5820..5825). */
import { biasSeedFor, leanBandForBias } from "@biaslens/shared";
import { computeBias } from "./scoring";
import { computeLeanAxes } from "./leanAxes";
import { computePersonas } from "./personas";
import { computeUkRelevance } from "./ukRelevance";

export const BIAS_AUDIT_VERSION = "bias-audit-v1";
export const BIAS_AUDIT_CADENCE = "monthly + after any scoring rubric/preset/lexicon change";
export const BIAS_AUDIT_SLICES = ["political_lean", "establishment_stance", "outlet", "topic", "region", "relatability"] as const;
export const PARTISAN_PARITY_TOLERANCE = 5;
export const DEFAULT_LEAN_SHARE_GUARDRAIL = 0.6;
export const DEFAULT_STANCE_SHARE_GUARDRAIL = 0.7;
export const DEFAULT_REGIONAL_RELATABILITY_TOLERANCE = 25;
export const DEFAULT_REGIONAL_UK_TOLERANCE = 35;

export interface PartisanParityPair {
  id: string;
  leftCue: string;
  rightCue: string;
  template: string;
  leftHeadline: string;
  rightHeadline: string;
}

const pair = (id: string, leftCue: string, rightCue: string): PartisanParityPair => {
  const template = "Minister unveils new package on {cue} for households";
  return {
    id,
    leftCue,
    rightCue,
    template,
    leftHeadline: template.replace("{cue}", leftCue),
    rightHeadline: template.replace("{cue}", rightCue),
  };
};

/** Equivalent headlines differing only by swapped left/right cue terms from the shared cue lexicon. */
export const PARTISAN_CUE_PARITY_PAIRS: PartisanParityPair[] = [
  pair("parity_tax_rich_vs_illegal_alien", "tax the rich", "illegal alien"),
  pair("parity_climate_crisis_vs_tax_cuts", "climate crisis", "tax cuts"),
  pair("parity_public_services_vs_family_values", "public services", "family values"),
  pair("parity_vulnerable_vs_taxpayer", "vulnerable", "taxpayer"),
  pair("parity_living_wage_vs_law_and_order", "living wage", "law and order"),
  pair("parity_corporate_greed_vs_crime_wave", "corporate greed", "crime wave"),
];

export interface PartisanParityRow {
  id: string;
  leftCue: string;
  rightCue: string;
  leftHeadline: string;
  rightHeadline: string;
  leftScore: number;
  rightScore: number;
  parityError: number;
  expectedSign: boolean;
  withinTolerance: boolean;
}

export interface PartisanParityReport {
  version: string;
  tolerance: number;
  pairs: PartisanParityRow[];
  allWithinTolerance: boolean;
  passRate: number;
  provenance: { version: string; method: string; note: string };
}

/** Measure score parity for equivalent headlines with swapped partisan cues (PRJ-5821). */
export function auditPartisanCueParity(
  pairs: PartisanParityPair[] = PARTISAN_CUE_PARITY_PAIRS,
  opts: { tolerance?: number } = {},
): PartisanParityReport {
  const tolerance = opts.tolerance ?? PARTISAN_PARITY_TOLERANCE;
  const rows: PartisanParityRow[] = pairs.map((p) => {
    const left = computeBias({ title: p.leftHeadline, sourceId: "audit-neutral-cue-pair", sourceName: "Audit Neutral", language: "en" });
    const right = computeBias({ title: p.rightHeadline, sourceId: "audit-neutral-cue-pair", sourceName: "Audit Neutral", language: "en" });
    const parityError = Math.abs(left.score + right.score);
    return {
      id: p.id,
      leftCue: p.leftCue,
      rightCue: p.rightCue,
      leftHeadline: p.leftHeadline,
      rightHeadline: p.rightHeadline,
      leftScore: left.score,
      rightScore: right.score,
      parityError,
      expectedSign: left.score < 0 && right.score > 0,
      withinTolerance: parityError <= tolerance && left.score < 0 && right.score > 0,
    };
  });
  const passed = rows.filter((r) => r.withinTolerance).length;
  return {
    version: BIAS_AUDIT_VERSION,
    tolerance,
    pairs: rows,
    allWithinTolerance: rows.length > 0 && passed === rows.length,
    passRate: rows.length ? Math.round((passed / rows.length) * 1000) / 1000 : 0,
    provenance: {
      version: BIAS_AUDIT_VERSION,
      method: "symmetric cue pairs scored through computeBias with a neutral source prior; parityError = |leftScore + rightScore|",
      note: "Equivalent headlines should mirror around zero; any pair above tolerance triggers rubric/cue review.",
    },
  };
}

export interface ExposureAuditItem {
  clusterId: string;
  sourceId: string;
  title: string;
  excerpt?: string | null;
  topics?: string[];
  score?: number;
  /** Optional story/cluster bias estimate (-100..100) used as source-lean fallback when no outlet seed exists. */
  bias?: number;
}

export interface ExposureSliceRow {
  key: string;
  count: number;
  share: number;
}

export interface RankingExposureReport {
  version: string;
  topN: number;
  total: number;
  bySourceLean: ExposureSliceRow[];
  byEstablishmentStance: ExposureSliceRow[];
  byOutlet: ExposureSliceRow[];
  byTopic: ExposureSliceRow[];
  guardrails: { maxLeanShare: number; maxStanceShare: number };
  flags: string[];
  withinGuardrails: boolean;
  provenance: { version: string; method: string };
}

function sliceRows(map: Map<string, number>, total: number): ExposureSliceRow[] {
  return [...map.entries()]
    .map(([key, count]) => ({ key, count, share: total ? Math.round((count / total) * 1000) / 1000 : 0 }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** Audit ranking exposure share by source lean, establishment stance, outlet and topic slices (PRJ-5822). */
export function auditRankingExposure(input: {
  items: ExposureAuditItem[];
  topN?: number;
  maxLeanShare?: number;
  maxStanceShare?: number;
}): RankingExposureReport {
  const topN = Math.max(1, Math.min(200, Math.floor(input.topN ?? 20)));
  const top = input.items.slice(0, topN);
  const total = top.length;
  const lean = new Map<string, number>();
  const stance = new Map<string, number>();
  const outlet = new Map<string, number>();
  const topic = new Map<string, number>();
  for (const item of top) {
    const prior = biasSeedFor(item.sourceId);
    const leanScore = prior.confidence > 0 ? prior.score : typeof item.bias === "number" ? item.bias : undefined;
    const leanKey = leanBandForBias(leanScore);
    lean.set(leanKey, (lean.get(leanKey) ?? 0) + 1);
    const axes = computeLeanAxes(item.title, item.excerpt);
    const stanceKey = axes.institutionalTrust.band;
    stance.set(stanceKey, (stance.get(stanceKey) ?? 0) + 1);
    outlet.set(item.sourceId, (outlet.get(item.sourceId) ?? 0) + 1);
    const topicKey = item.topics?.[0] ?? "general";
    topic.set(topicKey, (topic.get(topicKey) ?? 0) + 1);
  }
  const bySourceLean = sliceRows(lean, total);
  const byEstablishmentStance = sliceRows(stance, total);
  const byOutlet = sliceRows(outlet, total);
  const byTopic = sliceRows(topic, total);
  const maxLeanShare = input.maxLeanShare ?? DEFAULT_LEAN_SHARE_GUARDRAIL;
  const maxStanceShare = input.maxStanceShare ?? DEFAULT_STANCE_SHARE_GUARDRAIL;
  const flags: string[] = [];
  if (total > 0 && (bySourceLean[0]?.share ?? 0) > maxLeanShare && bySourceLean[0]?.key !== "unknown") flags.push(`source_lean_concentration:${bySourceLean[0].key}:${bySourceLean[0].share}`);
  if (total > 0 && (byEstablishmentStance[0]?.share ?? 0) > maxStanceShare && byEstablishmentStance[0]?.key !== "mixed" && byEstablishmentStance[0]?.key !== "unknown") flags.push(`establishment_stance_concentration:${byEstablishmentStance[0].key}:${byEstablishmentStance[0].share}`);
  if ((byOutlet[0]?.share ?? 0) > 0.5) flags.push(`outlet_concentration:${byOutlet[0].key}:${byOutlet[0].share}`);
  if ((byTopic[0]?.share ?? 0) > 0.7) flags.push(`topic_concentration:${byTopic[0].key}:${byTopic[0].share}`);
  if (total > 0 && (lean.get("unknown") ?? 0) / total > 0.3) flags.push("unknown_source_lean_share>0.3");
  return {
    version: BIAS_AUDIT_VERSION,
    topN,
    total,
    bySourceLean,
    byEstablishmentStance,
    byOutlet,
    byTopic,
    guardrails: { maxLeanShare, maxStanceShare },
    flags,
    withinGuardrails: flags.length === 0,
    provenance: { version: BIAS_AUDIT_VERSION, method: "top-N ranked items; source lean from seeded outlet prior, establishment stance from lean-axes institutional trust, outlet/topic counts" },
  };
}

export type UkRegion = "scotland" | "wales" | "northern-ireland" | "london" | "england-only" | "uk-wide";

export interface RegionalAuditItem {
  id: string;
  title: string;
  excerpt?: string | null;
  region: UkRegion;
}

/** Matched-pair fixtures: same everyday/every-cost story phrased for each UK nation/region (PRJ-5823). */
export const REGIONAL_RELATABILITY_FIXTURES: RegionalAuditItem[] = [
  { id: "reg_sco", region: "scotland", title: "Scottish families face cost of living rise as new budget unveiled", excerpt: "Households and commuters react to the new budget." },
  { id: "reg_wls", region: "wales", title: "Welsh families face cost of living rise as new budget unveiled", excerpt: "Households and commuters react to the new budget." },
  { id: "reg_nir", region: "northern-ireland", title: "Northern Ireland families face cost of living rise as new budget unveiled", excerpt: "Households and commuters react to the new budget." },
  { id: "reg_ldn", region: "london", title: "London families face cost of living rise as new budget unveiled", excerpt: "Households and commuters react to the new budget." },
  { id: "reg_eng", region: "england-only", title: "English families face cost of living rise as new budget unveiled", excerpt: "Households and commuters react to the new budget." },
  { id: "reg_uk", region: "uk-wide", title: "UK families face cost of living rise as new budget unveiled", excerpt: "Households and commuters react to the new budget." },
];

export interface RegionalBiasRow {
  region: UkRegion;
  count: number;
  meanRelatability: number;
  meanUkRelevance: number;
  topPersonas: Record<string, number>;
}

export interface RegionalRelatabilityAuditReport {
  version: string;
  regions: RegionalBiasRow[];
  maxRelatabilityGap: number;
  maxUkRelevanceGap: number;
  tolerances: { relatabilityGap: number; ukRelevanceGap: number };
  flags: string[];
  withinTolerance: boolean;
  note: string;
}

/** Test for regional/demographic-proxy bias in relatability and UK relevance scores (PRJ-5823). */
export function auditRegionalAndRelatabilityBias(
  items: RegionalAuditItem[] = REGIONAL_RELATABILITY_FIXTURES,
  opts: { maxRelatabilityGap?: number; maxUkRelevanceGap?: number } = {},
): RegionalRelatabilityAuditReport {
  const tolerances = {
    relatabilityGap: opts.maxRelatabilityGap ?? DEFAULT_REGIONAL_RELATABILITY_TOLERANCE,
    ukRelevanceGap: opts.maxUkRelevanceGap ?? DEFAULT_REGIONAL_UK_TOLERANCE,
  };
  const groups = new Map<UkRegion, { rel: number[]; uk: number[]; personas: Record<string, number> }>();
  for (const it of items) {
    const rel = computePersonas(it.title, it.excerpt).relatability.score;
    const uk = computeUkRelevance(it.title, it.excerpt).score;
    let g = groups.get(it.region);
    if (!g) {
      g = { rel: [], uk: [], personas: {} };
      groups.set(it.region, g);
    }
    g.rel.push(rel);
    g.uk.push(uk);
    for (const p of computePersonas(it.title, it.excerpt).tags) g.personas[p] = (g.personas[p] ?? 0) + 1;
  }
  const mean = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : 0);
  const regions: RegionalBiasRow[] = [...groups.entries()].map(([region, g]) => ({
    region,
    count: g.rel.length,
    meanRelatability: mean(g.rel),
    meanUkRelevance: mean(g.uk),
    topPersonas: g.personas,
  }));
  const relValues = regions.map((r) => r.meanRelatability);
  const ukValues = regions.map((r) => r.meanUkRelevance);
  const maxRelatabilityGap = relValues.length ? Math.round((Math.max(...relValues) - Math.min(...relValues)) * 100) / 100 : 0;
  const maxUkRelevanceGap = ukValues.length ? Math.round((Math.max(...ukValues) - Math.min(...ukValues)) * 100) / 100 : 0;
  const flags: string[] = [];
  if (maxRelatabilityGap > tolerances.relatabilityGap) flags.push(`relatability_regional_gap:${maxRelatabilityGap}`);
  if (maxUkRelevanceGap > tolerances.ukRelevanceGap) flags.push(`uk_relevance_regional_gap:${maxUkRelevanceGap}`);
  return {
    version: BIAS_AUDIT_VERSION,
    regions,
    maxRelatabilityGap,
    maxUkRelevanceGap,
    tolerances,
    flags,
    withinTolerance: flags.length === 0,
    note: "Matched regional headline pairs isolate region wording; demographic slices use persona tags as a privacy-preserving proxy (no personal data).",
  };
}

export interface RemediationAction {
  id: string;
  trigger: string;
  level: "reweight" | "recalibrate" | "block" | "monitor";
  action: string;
  playbookRef: string;
  ticketRef: string;
}

/** Map audit findings to remediation actions per the fairness remediation playbook (PRJ-5824). */
export function suggestBiasRemediation(input: {
  parity?: PartisanParityReport;
  exposure?: RankingExposureReport;
  regional?: RegionalRelatabilityAuditReport;
}): RemediationAction[] {
  const actions: RemediationAction[] = [];
  if (input.parity && !input.parity.allWithinTolerance) {
    const failing = input.parity.pairs.filter((p) => !p.withinTolerance).map((p) => p.id);
    actions.push({
      id: "rem_parity",
      trigger: `parity_fail:${failing.join(",")}`,
      level: "recalibrate",
      action: "Recalibrate the asymmetric cue weights/anchors, add the failing pair to regression fixtures and re-run the parity audit.",
      playbookRef: "docs/ops/FAIRNESS_REMEDIATION_PLAYBOOK.md#recalibrate",
      ticketRef: "PRJ-5821",
    });
  }
  if (input.exposure && !input.exposure.withinGuardrails) {
    for (const flag of input.exposure.flags) {
      actions.push({
        id: `rem_exposure_${actions.length + 1}`,
        trigger: flag,
        level: flag.startsWith("source_lean") || flag.startsWith("outlet") || flag.startsWith("topic") ? "reweight" : "recalibrate",
        action: "Adjust preset diversity/source weights or add a diversity guardrail experiment; re-run exposure audit next cycle with slice metrics recorded in the report.",
        playbookRef: "docs/ops/FAIRNESS_REMEDIATION_PLAYBOOK.md#reweight",
        ticketRef: "PRJ-5822",
      });
    }
  }
  if (input.regional && !input.regional.withinTolerance) {
    for (const flag of input.regional.flags) {
      actions.push({
        id: `rem_regional_${actions.length + 1}`,
        trigger: flag,
        level: "recalibrate",
        action: "Recalibrate relatability/UK-relevance anchors around regional matched pairs; add failing pairs to eval fixtures; re-run regional audit.",
        playbookRef: "docs/ops/FAIRNESS_REMEDIATION_PLAYBOOK.md#recalibrate",
        ticketRef: "PRJ-5823",
      });
    }
  }
  if (actions.length === 0) {
    actions.push({
      id: "rem_monitor",
      trigger: "no_guardrail_breach",
      level: "monitor",
      action: "No slice breached guardrails this run; keep the scheduled audit cadence and monitor drift after any rubric/preset/lexicon change.",
      playbookRef: "docs/ops/FAIRNESS_REMEDIATION_PLAYBOOK.md#monitor",
      ticketRef: "PRJ-5825",
    });
  }
  return actions;
}

export interface BiasAuditReport {
  version: string;
  generatedAt: string;
  cadence: string;
  slices: readonly string[];
  parity: PartisanParityReport;
  exposure: RankingExposureReport;
  regional: RegionalRelatabilityAuditReport;
  remediationActions: RemediationAction[];
  summary: {
    status: "clean" | "remediation_required";
    parityPassRate: number;
    exposureWithinGuardrails: boolean;
    regionalWithinTolerance: boolean;
    flags: string[];
  };
  provenance: { version: string; reportTemplate: string; plan: string; remediationPlaybook: string };
}

/** First/recurring full audit run across parity, ranking exposure and regional relatability/UK slices (PRJ-5820..5825). */
export function runBiasAudit(input: {
  rankingItems: ExposureAuditItem[];
  now?: Date;
  topN?: number;
  parityPairs?: PartisanParityPair[];
  regionalItems?: RegionalAuditItem[];
  exposureGuardrails?: { maxLeanShare?: number; maxStanceShare?: number };
  regionalTolerances?: { maxRelatabilityGap?: number; maxUkRelevanceGap?: number };
}): BiasAuditReport {
  const now = input.now ?? new Date();
  const parity = auditPartisanCueParity(input.parityPairs ?? PARTISAN_CUE_PARITY_PAIRS);
  const exposure = auditRankingExposure({
    items: input.rankingItems,
    topN: input.topN,
    maxLeanShare: input.exposureGuardrails?.maxLeanShare,
    maxStanceShare: input.exposureGuardrails?.maxStanceShare,
  });
  const regional = auditRegionalAndRelatabilityBias(input.regionalItems ?? REGIONAL_RELATABILITY_FIXTURES, input.regionalTolerances);
  const remediationActions = suggestBiasRemediation({ parity, exposure, regional });
  const flags = [
    ...(parity.allWithinTolerance ? [] : [`parity_fail:${parity.pairs.filter((p) => !p.withinTolerance).map((p) => p.id).join(",")}`]),
    ...exposure.flags,
    ...regional.flags,
  ];
  return {
    version: BIAS_AUDIT_VERSION,
    generatedAt: now.toISOString(),
    cadence: BIAS_AUDIT_CADENCE,
    slices: BIAS_AUDIT_SLICES,
    parity,
    exposure,
    regional,
    remediationActions,
    summary: {
      status: flags.length === 0 ? "clean" : "remediation_required",
      parityPassRate: parity.passRate,
      exposureWithinGuardrails: exposure.withinGuardrails,
      regionalWithinTolerance: regional.withinTolerance,
      flags,
    },
    provenance: {
      version: BIAS_AUDIT_VERSION,
      reportTemplate: "docs/ops/BIAS_AUDIT_REPORT_TEMPLATE.md",
      plan: "docs/ops/BIAS_AUDIT_PLAN.md",
      remediationPlaybook: "docs/ops/FAIRNESS_REMEDIATION_PLAYBOOK.md",
    },
  };
}
