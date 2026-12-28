import type { Story, StoryCluster } from "@biaslens/shared";

export interface LabeledClusterItem {
  key: string;
  goldCluster: string;
}

export function pairwiseF1(
  items: LabeledClusterItem[],
  predictedClusterByKey: Record<string, string>,
): { precision: number; recall: number; f1: number; truePositives: number; falsePositives: number; falseNegatives: number } {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      const goldSame = a.goldCluster === b.goldCluster;
      const predSame = predictedClusterByKey[a.key] !== undefined && predictedClusterByKey[a.key] === predictedClusterByKey[b.key];
      if (goldSame && predSame) tp++;
      else if (!goldSame && predSame) fp++;
      else if (goldSame && !predSame) fn++;
    }
  }
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1, truePositives: tp, falsePositives: fp, falseNegatives: fn };
}

export function cohenKappa(a: string[], b: string[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 1;
  const labels = [...new Set([...a, ...b])];
  let agree = 0;
  const countA: Record<string, number> = {};
  const countB: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) agree++;
    countA[a[i]] = (countA[a[i]] ?? 0) + 1;
    countB[b[i]] = (countB[b[i]] ?? 0) + 1;
  }
  const po = agree / n;
  let pe = 0;
  for (const l of labels) pe += ((countA[l] ?? 0) / n) * ((countB[l] ?? 0) / n);
  if (pe === 1) return 1;
  return (po - pe) / (1 - pe);
}

export function labelFromBiasScore(score: number, threshold = 18): "left" | "centre" | "right" {
  if (score <= -threshold) return "left";
  if (score >= threshold) return "right";
  return "centre";
}

export interface BiasEvalResult {
  total: number;
  correct: number;
  accuracy: number;
  meanAbsError: number;
  byExpected: Record<string, { total: number; correct: number }>;
}

export function evaluateBiasPredictions(items: { expected: string; predictedScore: number }[], threshold = 18): BiasEvalResult {
  let correct = 0;
  let absErr = 0;
  const byExpected: Record<string, { total: number; correct: number }> = {};
  for (const it of items) {
    const pred = labelFromBiasScore(it.predictedScore, threshold);
    const ok = pred === it.expected;
    if (ok) correct++;
    absErr += Math.abs(it.predictedScore);
    byExpected[it.expected] ??= { total: 0, correct: 0 };
    byExpected[it.expected].total++;
    if (ok) byExpected[it.expected].correct++;
  }
  return { total: items.length, correct, accuracy: items.length ? correct / items.length : 0, meanAbsError: items.length ? absErr / items.length : 0, byExpected };
}

export interface ExposureSlice {
  slice: string;
  count: number;
  share: number;
}

/** Compute exposure share by a slice key (e.g. source lean bucket or topic) across ranked clusters. */
export function exposureBySlice(clusters: StoryCluster[], sliceOf: (c: StoryCluster) => string): ExposureSlice[] {
  const counts = new Map<string, number>();
  for (const c of clusters) {
    const k = sliceOf(c);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const total = clusters.length || 1;
  return [...counts.entries()]
    .map(([slice, count]) => ({ slice, count, share: count / total }))
    .sort((a, b) => a.slice.localeCompare(b.slice));
}

/** Attribution/faithfulness check for a meme brief: facts cite the story itself and captions pass guardrails. */
export function checkAttribution(
  brief: { storyId: string; facts: { citation: { sourceId: string; url: string; field: string } }[]; captionDrafts: { passesGuardrails: boolean }[] },
  story: Story,
): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (brief.facts.length === 0) problems.push("no facts cited");
  for (const f of brief.facts) {
    if (f.citation.sourceId !== story.sourceId) problems.push(`fact cites wrong source ${f.citation.sourceId}`);
    if (f.citation.url !== (story.canonicalUrl || story.url)) problems.push("fact cites wrong url");
    if (f.citation.field !== "headline" && f.citation.field !== "excerpt") problems.push(`invalid citation field ${f.citation.field}`);
  }
  for (const c of brief.captionDrafts) if (!c.passesGuardrails) problems.push("caption draft failed guardrails");
  return { ok: problems.length === 0, problems };
}
