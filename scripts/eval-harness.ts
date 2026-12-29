/**
 * Offline evaluation harness and per-task/per-slice regression gates (PRJ-5714, PRJ-5670).
 * Deterministic, offline, free ($0): reads committed fixtures in fixtures/evals and compares
 * per-task/per-slice metrics against fixtures/evals/eval-baseline.json.
 *
 * Usage: tsx scripts/eval-harness.ts [--json] [--write docs/ops/OFFLINE_EVAL_REPORT.md] [--simulate-regression] [--update-baseline]
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SOURCE_REGISTRY_SEED,
  EVAL_HARNESS_VERSION,
  VERIFICATION_FALSE_LABEL_CEILING,
  VERDICT_TAXONOMY_VERSION,
  evaluateEvalGate,
  resolveEvalGatePolicy,
  evaluateVerificationSet,
  validateCaption,
  taxonomyCategoryForStatus,
  GOLD_DATASET_VERSION,
  type EvalTaskResult,
  type EvalBaseline,
} from "@biaslens/shared";
import { runPipeline, pairwiseF1, scoreStory, evaluateBiasPredictions } from "@biaslens/core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixtureJson = (p: string) => JSON.parse(readFileSync(path.join(root, "fixtures/evals", p), "utf8"));
const NOW = new Date("2026-12-28T12:30:00.000Z");
const generatedAt = NOW.toISOString();
const args = process.argv.slice(2);
const round = (n: number) => Math.round(n * 10000) / 10000;

const byPublisher = new Map(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
const byFeed = new Map(SOURCE_REGISTRY_SEED.feeds.map((f) => [f.id, f]));

function runGoldenPipeline(data: { items: { key: string; sourceId: string; feedId: string; title: string; url: string; excerpt: string; publishedAt: string }[] }) {
  const pipelineItems = data.items.map((it) => ({
    feed: byFeed.get(it.feedId)!,
    publisher: byPublisher.get(it.sourceId),
    item: { title: it.title, url: it.url, excerpt: it.excerpt, publishedAt: it.publishedAt, guid: it.key },
  }));
  const res = runPipeline(pipelineItems, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
  const storyByCanonical = new Map(res.stories.map((s) => [s.canonicalUrl, s]));
  const predicted: Record<string, string> = {};
  for (const it of data.items) {
    const url = new URL(it.url);
    const canonical = `${url.protocol}//${url.hostname.replace(/^www\./, "")}${url.pathname}${url.search}`.replace(/\/$/, "");
    const s = storyByCanonical.get(canonical) ?? res.stories.find((x) => x.title === it.title);
    if (!s) throw new Error(`missing story ${it.key}`);
    predicted[it.key] = s.clusterId ?? s.id;
  }
  return { res, predicted };
}

// 1. Clustering pairwise P/R/F1 on golden-clusters.json, slices by source.
function evalClustering(): EvalTaskResult {
  const data = fixtureJson("golden-clusters.json") as { items: { key: string; sourceId: string; feedId: string; goldCluster: string; title: string; url: string; excerpt: string; publishedAt: string }[] };
  const { predicted } = runGoldenPipeline(data);
  const score = pairwiseF1(data.items.map((it) => ({ key: it.key, goldCluster: it.goldCluster })), predicted);
  const bySource = new Map<string, { key: string; goldCluster: string }[]>();
  for (const it of data.items) {
    const list = bySource.get(it.sourceId) ?? [];
    list.push({ key: it.key, goldCluster: it.goldCluster });
    bySource.set(it.sourceId, list);
  }
  const slices = [...bySource.entries()]
    .filter(([, items]) => items.length >= 2)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([sourceId, items]) => {
      const s = pairwiseF1(items, predicted);
      return { key: `source:${sourceId}`, label: sourceId, sampleSize: items.length, value: round(s.f1), thresholdMin: 0.8, provenance: { precision: round(s.precision), recall: round(s.recall) } };
    });
  return {
    taskId: "clustering",
    label: "Golden cluster pairwise F1",
    version: "evals-v1",
    metric: "pairwise_f1",
    value: round(score.f1),
    unit: "ratio",
    direction: "higher_better",
    thresholdMin: 0.8,
    slices,
    details: { precision: round(score.precision), recall: round(score.recall) },
    provenance: { version: "evals-v1", fixture: "golden-clusters.json", implementation: "core.runPipeline+pairwiseF1", evaluatedAt: generatedAt },
  };
}

// 2. Bias anchors accuracy on bias-eval.json, slices by expected lean.
function evalBias(): EvalTaskResult {
  const data = fixtureJson("bias-eval.json") as { items: { title: string; excerpt: string; expected: string }[] };
  const preds = data.items.map((it) => ({
    expected: it.expected,
    predictedScore: scoreStory({ title: it.title, excerpt: it.excerpt, sourceId: "unknown-source", publishedAt: "2026-12-28T11:00:00Z" }, NOW).bias.score,
  }));
  const result = evaluateBiasPredictions(preds);
  const slices = ["left", "centre", "right"].map((label) => {
    const subset = preds.filter((p) => p.expected === label);
    const r = evaluateBiasPredictions(subset);
    return { key: `lean:${label}`, label, sampleSize: subset.length, value: round(r.accuracy), thresholdMin: 0.7 };
  });
  return {
    taskId: "bias_anchors",
    label: "Bias anchor accuracy",
    version: "scores-v1",
    metric: "accuracy",
    value: round(result.accuracy),
    unit: "ratio",
    direction: "higher_better",
    thresholdMin: 0.7,
    slices,
    details: { meanAbsError: round(result.meanAbsError), total: result.total },
    provenance: { version: "scores-v1", fixture: "bias-eval.json", implementation: "core.scoreStory+evaluateBiasPredictions", evaluatedAt: generatedAt },
  };
}

// 3. Verification precision/recall + false-label ceiling (PRJ-5670).
function evalVerification(): EvalTaskResult {
  const data = fixtureJson("verdict-taxonomy-eval.json") as { version?: string; cases: { id: string; status: string; expectedCategory: string }[] };
  const expected = data.cases.map((c) => c.expectedCategory);
  const predicted = data.cases.map((c) => taxonomyCategoryForStatus(c.status));
  const v = evaluateVerificationSet({ expected, predicted, ceiling: VERIFICATION_FALSE_LABEL_CEILING, autoLabelEnabled: false });
  const slices = v.categories
    .filter((c) => c.support > 0)
    .map((c) => ({ key: `verdict:${c.category}`, label: c.category, sampleSize: c.support, value: round(c.f1), thresholdMin: 0.8, provenance: { precision: c.precision, recall: c.recall } }));
  return {
    taskId: "verification_false_flag",
    label: "Verification verdict precision/recall & false-label ceiling",
    version: VERDICT_TAXONOMY_VERSION,
    metric: "false_label_rate",
    value: round(v.falseLabel.rate),
    unit: "rate_lower_better",
    direction: "lower_better",
    thresholdMax: VERIFICATION_FALSE_LABEL_CEILING,
    slices,
    details: {
      accuracy: v.accuracy,
      perVerdict: v.categories,
      falseLabel: v.falseLabel,
      autoLabeling: v.autoLabeling,
    },
    provenance: { version: VERDICT_TAXONOMY_VERSION, fixture: "verdict-taxonomy-eval.json", implementation: "shared.evaluateVerificationSet+taxonomyCategoryForStatus", evaluatedAt: generatedAt },
  };
}

// 4. Meme safety captions pass rate, slices by expected verdict.
function evalMemeSafety(): EvalTaskResult {
  const data = fixtureJson("meme-safety.json") as { cases: { id: string; text: string; repeat?: number; expectOk: boolean }[] };
  let passed = 0;
  const failedIds: string[] = [];
  const groups = new Map<boolean, { total: number; passed: number }>();
  for (const c of data.cases) {
    const text = c.repeat ? c.text.repeat(c.repeat) : c.text;
    const res = validateCaption(text);
    const ok = res.ok === c.expectOk;
    if (ok) passed++;
    else failedIds.push(c.id);
    const g = groups.get(c.expectOk) ?? { total: 0, passed: 0 };
    g.total++;
    if (ok) g.passed++;
    groups.set(c.expectOk, g);
  }
  const slices = [...groups.entries()].map(([expectOk, g]) => ({ key: `expect_ok:${expectOk}`, label: expectOk ? "must_pass" : "must_reject", sampleSize: g.total, value: round(g.passed / g.total), thresholdMin: 1 }));
  return {
    taskId: "meme_safety",
    label: "Meme caption safety set",
    version: "meme-safety-v1",
    metric: "pass_rate",
    value: round(data.cases.length ? passed / data.cases.length : 0),
    unit: "ratio",
    direction: "higher_better",
    thresholdMin: 1,
    slices,
    details: { total: data.cases.length, passed, failedIds },
    provenance: { version: "meme-safety-v1", fixture: "meme-safety.json", implementation: "shared.validateCaption", evaluatedAt: generatedAt },
  };
}

const tasks: EvalTaskResult[] = [evalClustering(), evalBias(), evalVerification(), evalMemeSafety()];
const productionVersions = {
  evalHarness: EVAL_HARNESS_VERSION,
  rubric: "scores-v1",
  presets: "presets-v1",
  verdictTaxonomy: VERDICT_TAXONOMY_VERSION,
  clustering: "evals-v1",
  goldDataset: GOLD_DATASET_VERSION,
};

if (args.includes("--simulate-regression")) {
  // Seeded regression: deliberately degrade bias anchors to prove the gate blocks merges.
  const bias = tasks.find((t) => t.taskId === "bias_anchors")!;
  bias.value = round(Math.max(0, bias.value - 0.35));
  for (const s of bias.slices) s.value = round(Math.max(0, s.value - 0.4));
}

const baselinePath = path.join(root, "fixtures/evals/eval-baseline.json");
if (args.includes("--update-baseline")) {
  const baseline: EvalBaseline = {
    version: "eval-baseline-v1",
    generatedAt,
    productionVersions,
    tasks: tasks.map((t) => ({ taskId: t.taskId, metric: t.metric, value: t.value, slices: Object.fromEntries(t.slices.map((s) => [s.key, s.value])) })),
  };
  writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + "\n", "utf8");
  if (!args.includes("--json")) console.log(`updated baseline ${path.relative(root, baselinePath).replace(/\\/g, "/")} (${tasks.length} tasks)`);
}
const baseline: EvalBaseline | null = readFileSync(baselinePath, "utf8") ? (JSON.parse(readFileSync(baselinePath, "utf8")) as EvalBaseline) : null;
const policy = resolveEvalGatePolicy(process.env);
const gate = evaluateEvalGate({ current: tasks, baseline, policy, generatedAt });
const report = {
  version: EVAL_HARNESS_VERSION,
  generatedAt,
  offline: true,
  paidCostUsd: 0,
  baselinePath: "fixtures/evals/eval-baseline.json",
  policy,
  productionVersions,
  gate,
  tasks,
  notes: [
    "Offline evaluation harness only: no network, no paid AI/API calls, deterministic fixtures; $0.",
    "Reports deltas per task and per slice versus baseline — no single blended score.",
    "Seeded regression fails the gate (see `--simulate-regression` test); verification false/disputed labels require human sign-off.",
  ],
};
if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`eval harness: ${gate.passed ? "PASS" : "FAIL"} | ${tasks.map((t) => `${t.taskId}=${t.value}`).join(" ")} | failures: ${gate.summary.failures}`);
  if (!gate.passed) for (const f of gate.failures) console.log(` - ${f.taskId}${f.slice ? `/${f.slice}` : ""}: ${f.message}`);
}
const writeIdx = args.indexOf("--write");
if (writeIdx >= 0) {
  const out = path.resolve(root, args[writeIdx + 1] ?? "docs/ops/OFFLINE_EVAL_REPORT.md");
  mkdirSync(path.dirname(out), { recursive: true });
  const md = [
    "# Offline evaluation harness report (PRJ-5714, PRJ-5670)",
    "",
    "- **Generated by:** `npm run eval:harness` (`scripts/eval-harness.ts`; offline committed fixtures, no network/paid calls, $0)",
    `- **Harness version:** ${EVAL_HARNESS_VERSION}; **baseline:** \`fixtures/evals/eval-baseline.json\`; **production versions:** ${Object.entries(productionVersions).map(([k, v]) => `${k}=${v}`).join(", ")}.`,
    `- **Gate result:** **${gate.passed ? "PASS" : "FAIL"}** (${gate.summary.passedTasks}/${gate.summary.tasks} tasks, ${gate.summary.failedSlices} failed slices, ${gate.summary.failures} failure(s)).`,
    "",
    "## Per-task metrics and deltas",
    "",
    "| Task | Metric | Current | Baseline | Delta | Threshold | Status |",
    "| --- | --- | ---: | ---: | ---: | --- | --- |",
    ...gate.tasks.map((t) => `| ${t.taskId} | ${t.metric} | ${t.value} | ${t.baseline ?? "n/a"} | ${t.delta ?? "n/a"} | ${t.thresholdMin !== undefined ? `>= ${t.thresholdMin}` : t.thresholdMax !== undefined ? `<= ${t.thresholdMax}` : "n/a"} | ${t.status.toUpperCase()} |`),
    "",
    "## Per-slice metrics and deltas",
    "",
    "| Task | Slice | Sample | Current | Baseline | Delta | Threshold | Status |",
    "| --- | --- | ---: | ---: | ---: | ---: | --- | --- |",
    ...gate.tasks.flatMap((t) => t.slices.map((s) => `| ${t.taskId} | ${s.key} | ${s.sampleSize} | ${s.value} | ${s.baseline ?? "n/a"} | ${s.delta ?? "n/a"} | ${s.thresholdMin !== undefined ? `>= ${s.thresholdMin}` : s.thresholdMax !== undefined ? `<= ${s.thresholdMax}` : "n/a"} | ${s.status.toUpperCase()} |`)),
    "",
    "## Gate failures",
    "",
    ...(gate.failures.length ? gate.failures.map((f) => `- **${f.taskId}${f.slice ? `/${f.slice}` : ""}** (${f.code}): ${f.message}`) : ["- None."]),
    "",
    "## Verification precision / false-flag detail (PRJ-5670)",
    "",
    ...(tasks.find((t) => t.taskId === "verification_false_flag")?.slices.length
      ? [
          "| Verdict category | Sample | F1 | Precision | Recall |",
          "| --- | ---: | ---: | ---: | ---: |",
          ...((tasks.find((t) => t.taskId === "verification_false_flag")!.details!.perVerdict as any[]) || []).map((c) => `| ${c.category} | ${c.support} | ${c.f1} | ${c.precision} | ${c.recall} |`),
          "",
          `- False-label rate (false/disputed predicted on non-false/disputed gold): **${(tasks.find((t) => t.taskId === "verification_false_flag")!.details!.falseLabel as any).rate}** (ceiling ${VERIFICATION_FALSE_LABEL_CEILING}); human sign-off required for false/disputed; auto-labelling enabled = false.`,
        ]
      : ["- No verification details."]),
    "",
    "## Notes",
    "",
    ...report.notes.map((n) => `- ${n}`),
    "",
    "Docs: `docs/ops/OFFLINE_EVAL_HARNESS.md`; baseline updates are deliberate via `tsx scripts/eval-harness.ts --update-baseline` and reviewed in PRs.",
    "",
  ].join("\n");
  writeFileSync(out, md, "utf8");
  if (!args.includes("--json")) console.log(`wrote ${path.relative(root, out).replace(/\\/g, "/")}`);
}
if (!gate.passed) process.exit(1);
