/** Inter-rater reliability: Cohen/Fleiss kappa per label type + guideline revision triggers (PRJ-5722). */
export const RELIABILITY_VERSION = "reliability-v1";
export const RELIABILITY_THRESHOLD = 0.6;

function r4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface CohenKappaResult {
  n: number;
  observedAgreement: number;
  expectedAgreement: number;
  kappa: number;
}

export function computeCohenKappa(raterA: string[], raterB: string[]): CohenKappaResult {
  if (raterA.length !== raterB.length) throw new Error("cohenKappa: raters must rate the same number of items");
  const n = raterA.length;
  if (n === 0) return { n: 0, observedAgreement: 0, expectedAgreement: 0, kappa: 0 };
  const cats = [...new Set([...raterA, ...raterB])];
  let agree = 0;
  const pA: Record<string, number> = {};
  const pB: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    if (raterA[i] === raterB[i]) agree++;
    pA[raterA[i]] = (pA[raterA[i]] ?? 0) + 1 / n;
    pB[raterB[i]] = (pB[raterB[i]] ?? 0) + 1 / n;
  }
  const po = agree / n;
  let pe = 0;
  for (const c of cats) pe += (pA[c] ?? 0) * (pB[c] ?? 0);
  const kappa = pe >= 1 ? (po >= 1 ? 1 : 0) : (po - pe) / (1 - pe);
  return { n, observedAgreement: r4(po), expectedAgreement: r4(pe), kappa: r4(kappa) };
}

/** Agreement on an ordered scale. Being two steps apart counts four times as much as one step (quadratic weights). */
export function computeWeightedKappa(raterA: number[], raterB: number[]): number {
  if (raterA.length !== raterB.length) throw new Error("weightedKappa: raters must rate the same number of items");
  const n = raterA.length;
  if (n === 0) return 0;
  const observed = raterA.reduce((sum, a, i) => sum + (a - raterB[i]) ** 2, 0) / n;
  const expected = raterA.reduce((sum, a) => sum + raterB.reduce((inner, b) => inner + (a - b) ** 2, 0), 0) / (n * n);
  return expected === 0 ? 1 : r4(1 - observed / expected);
}

export interface FleissKappaResult {
  items: number;
  raters: number;
  observedAgreement: number;
  expectedAgreement: number;
  kappa: number;
}

/** ratings = one array per item containing each rater's label (equal rater counts >= 2). */
export function computeFleissKappa(ratings: string[][]): FleissKappaResult {
  const items = ratings.length;
  if (items === 0) return { items: 0, raters: 0, observedAgreement: 0, expectedAgreement: 0, kappa: 0 };
  const R = ratings[0].length;
  if (R < 2 || ratings.some((r) => r.length !== R)) throw new Error("fleissKappa: every item needs the same number of raters (>=2)");
  const cats = [...new Set(ratings.flat())];
  const totals: Record<string, number> = Object.fromEntries(cats.map((c) => [c, 0]));
  let pSum = 0;
  for (const row of ratings) {
    const counts: Record<string, number> = {};
    for (const label of row) {
      counts[label] = (counts[label] ?? 0) + 1;
      totals[label] += 1;
    }
    const sq = cats.reduce((n, c) => n + (counts[c] ?? 0) ** 2, 0);
    pSum += (sq - R) / (R * (R - 1));
  }
  const pBar = pSum / items;
  const totalAssignments = items * R;
  const pe = cats.reduce((n, c) => n + (totals[c] / totalAssignments) ** 2, 0);
  const kappa = pe >= 1 ? (pBar >= 1 ? 1 : 0) : (pBar - pe) / (1 - pe);
  return { items, raters: R, observedAgreement: r4(pBar), expectedAgreement: r4(pe), kappa: r4(kappa) };
}

export interface ReliabilityDatasetItem {
  labelType: string;
  itemId: string;
  ratings: string[];
}

export interface ReliabilityDataset {
  version: string;
  items: ReliabilityDatasetItem[];
}

export interface ReliabilityReportRow {
  labelType: string;
  method: "cohen_kappa" | "fleiss_kappa";
  raters: number;
  items: number;
  percentAgreement: number;
  kappa: number;
  meetsThreshold: boolean;
  threshold: number;
  guidelineRevision: {
    required: boolean;
    action: "none" | "revise_guidelines";
    reason: string;
    followUp: string | null;
  };
}

export interface ReliabilityReport {
  version: string;
  threshold: number;
  generatedAt: string;
  reports: ReliabilityReportRow[];
  belowThreshold: string[];
  guidelineRevisions: { labelType: string; reason: string; followUp: string }[];
}

export function computeReliabilityReport(dataset: ReliabilityDataset, opts: { threshold?: number; generatedAt?: string } = {}): ReliabilityReport {
  const threshold = opts.threshold ?? RELIABILITY_THRESHOLD;
  const byType = new Map<string, ReliabilityDatasetItem[]>();
  for (const item of dataset.items) {
    const arr = byType.get(item.labelType) ?? [];
    arr.push(item);
    byType.set(item.labelType, arr);
  }
  const reports: ReliabilityReportRow[] = [];
  for (const [labelType, items] of [...byType.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const R = items[0]?.ratings.length ?? 0;
    let kappa = 0;
    let observed = 0;
    let method: ReliabilityReportRow["method"];
    if (R === 2) {
      method = "cohen_kappa";
      const a = items.map((i) => i.ratings[0]);
      const b = items.map((i) => i.ratings[1]);
      const res = computeCohenKappa(a, b);
      kappa = res.kappa;
      observed = res.observedAgreement;
    } else {
      method = "fleiss_kappa";
      const res = computeFleissKappa(items.map((i) => i.ratings));
      kappa = res.kappa;
      observed = res.observedAgreement;
    }
    const meets = kappa >= threshold;
    reports.push({
      labelType,
      method,
      raters: R,
      items: items.length,
      percentAgreement: r2(observed * 100),
      kappa,
      meetsThreshold: meets,
      threshold,
      guidelineRevision: meets
        ? { required: false, action: "none", reason: "kappa meets threshold", followUp: null }
        : {
            required: true,
            action: "revise_guidelines",
            reason: `kappa ${kappa} is below threshold ${threshold} for ${labelType}`,
            followUp: `follow-up: revise ${labelType} labelling guidelines and re-measure agreement`,
          },
    });
  }
  const belowThreshold = reports.filter((r) => !r.meetsThreshold).map((r) => r.labelType);
  return {
    version: RELIABILITY_VERSION,
    threshold,
    generatedAt: opts.generatedAt ?? new Date().toISOString(),
    reports,
    belowThreshold,
    guidelineRevisions: reports.filter((r) => r.guidelineRevision.required).map((r) => ({ labelType: r.labelType, reason: r.guidelineRevision.reason, followUp: r.guidelineRevision.followUp! })),
  };
}

/** Seeded dual-review dataset used by GET /api/v1/admin/reliability and tests. */
export const RELIABILITY_SAMPLE_DATASET: ReliabilityDataset = {
  version: "reliability-dataset-v1",
  items: [
    // bias_label: 2 raters, strong agreement (kappa 0.75)
    { labelType: "bias_label", itemId: "bl1", ratings: ["left", "left"] },
    { labelType: "bias_label", itemId: "bl2", ratings: ["right", "right"] },
    { labelType: "bias_label", itemId: "bl3", ratings: ["centre", "centre"] },
    { labelType: "bias_label", itemId: "bl4", ratings: ["left", "left"] },
    { labelType: "bias_label", itemId: "bl5", ratings: ["right", "centre"] },
    { labelType: "bias_label", itemId: "bl6", ratings: ["centre", "centre"] },
    // topic_label: 2 raters, poor agreement (kappa ~0.2 -> guideline revision required)
    { labelType: "topic_label", itemId: "tl1", ratings: ["politics", "politics"] },
    { labelType: "topic_label", itemId: "tl2", ratings: ["business", "health"] },
    { labelType: "topic_label", itemId: "tl3", ratings: ["health", "business"] },
    { labelType: "topic_label", itemId: "tl4", ratings: ["tech", "sport"] },
    { labelType: "topic_label", itemId: "tl5", ratings: ["sport", "tech"] },
    { labelType: "topic_label", itemId: "tl6", ratings: ["culture", "culture"] },
    // verdict: 3 raters -> Fleiss kappa
    { labelType: "verdict", itemId: "v1", ratings: ["supported", "supported", "supported"] },
    { labelType: "verdict", itemId: "v2", ratings: ["disputed", "disputed", "unverified"] },
    { labelType: "verdict", itemId: "v3", ratings: ["unverified", "unverified", "unverified"] },
    { labelType: "verdict", itemId: "v4", ratings: ["supported", "disputed", "supported"] },
    { labelType: "verdict", itemId: "v5", ratings: ["supported", "supported", "supported"] },
  ],
};
