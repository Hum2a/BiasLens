import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  EVAL_HARNESS_VERSION,
  EVAL_DEFAULT_MAX_REGRESSION,
  VERIFICATION_FALSE_LABEL_CEILING,
  resolveEvalGatePolicy,
  evaluateEvalGate,
  evaluateVerificationSet,
  type EvalTaskResult,
  type EvalBaseline,
} from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date("2026-12-28T12:30:00.000Z");

function mkTask(over: Partial<EvalTaskResult> = {}): EvalTaskResult {
  return {
    taskId: "t1",
    label: "Task One",
    version: "v1",
    metric: "f1",
    value: 0.9,
    unit: "ratio",
    direction: "higher_better",
    thresholdMin: 0.8,
    slices: [
      { key: "s1", sampleSize: 3, value: 0.9, thresholdMin: 0.8 },
      { key: "s2", sampleSize: 4, value: 0.85, thresholdMin: 0.8 },
    ],
    provenance: { version: "v1", fixture: "f.json", implementation: "test", evaluatedAt: NOW.toISOString() },
    ...over,
  };
}

describe("Offline evaluation harness and regression gates (PRJ-5714)", () => {
  it("gates per task and per slice independently with baseline deltas and no blended score", () => {
    expect(EVAL_HARNESS_VERSION).toBe("eval-harness-v1");
    expect(EVAL_DEFAULT_MAX_REGRESSION).toBe(0.02);
    expect(resolveEvalGatePolicy({})).toEqual({ version: EVAL_HARNESS_VERSION, maxTaskRegression: 0.02, maxSliceRegression: 0.02, requireBaseline: true });
    expect(resolveEvalGatePolicy({ EVAL_MAX_TASK_REGRESSION: "0.01", EVAL_MAX_SLICE_REGRESSION: "0.05", EVAL_REQUIRE_BASELINE: "false" })).toMatchObject({ maxTaskRegression: 0.01, maxSliceRegression: 0.05, requireBaseline: false });
    expect(resolveEvalGatePolicy({ EVAL_MAX_TASK_REGRESSION: "nope", EVAL_MAX_SLICE_REGRESSION: "99" })).toMatchObject({ maxTaskRegression: 0.02, maxSliceRegression: 1 });
    const baseline: EvalBaseline = { version: "eval-baseline-v1", productionVersions: { rubric: "scores-v1" }, tasks: [{ taskId: "t1", metric: "f1", value: 0.9, slices: { s1: 0.9, s2: 0.85 } }] };
    // Passing candidate with tiny acceptable delta (within 0.02).
    const pass = evaluateEvalGate({ current: [mkTask({ value: 0.89, slices: [{ key: "s1", sampleSize: 3, value: 0.88, thresholdMin: 0.8 }, { key: "s2", sampleSize: 4, value: 0.84, thresholdMin: 0.8 }] })], baseline, generatedAt: NOW.toISOString() });
    expect(pass).toMatchObject({ version: EVAL_HARNESS_VERSION, generatedAt: NOW.toISOString(), passed: true, productionVersions: { rubric: "scores-v1" } });
    expect(pass.summary).toEqual({ tasks: 1, passedTasks: 1, failedTasks: 0, slices: 2, failedSlices: 0, failures: 0 });
    expect(pass.tasks[0]).toMatchObject({ taskId: "t1", value: 0.89, baseline: 0.9, delta: -0.01, status: "pass" });
    expect(pass.tasks[0].slices.map((s) => [s.key, s.baseline, s.delta, s.status])).toEqual([["s1", 0.9, -0.02, "pass"], ["s2", 0.85, -0.01, "pass"]]);
    expect(pass.notes.join(" ")).toMatch(/no blended score/i);

    // Seeded regression: task value below threshold and beyond baseline delta; slice regression also reported.
    const reg = evaluateEvalGate({ current: [mkTask({ value: 0.7, slices: [{ key: "s1", sampleSize: 3, value: 0.8, thresholdMin: 0.8 }, { key: "s2", sampleSize: 4, value: 0.7, thresholdMin: 0.8 }] })], baseline, generatedAt: NOW.toISOString() });
    expect(reg.passed).toBe(false);
    expect(reg.summary).toMatchObject({ tasks: 1, passedTasks: 0, failedTasks: 1, slices: 2, failedSlices: 2 });
    expect(reg.failures.map((f) => `${f.taskId}:${f.slice ?? "task"}:${f.code}`)).toEqual(expect.arrayContaining(["t1:task:threshold", "t1:task:regression", "t1:s1:regression", "t1:s2:threshold", "t1:s2:regression"]));
    expect(reg.failures.find((f) => f.taskId === "t1" && f.code === "regression")?.delta).toBe(-0.2);
    expect(reg.tasks[0].status).toBe("fail");
    expect(reg.tasks[0].slices.find((s) => s.key === "s1")?.status).toBe("fail"); // delta -0.1 exceeds regression tolerance even though threshold met
    // Lower-is-better task: increasing value beyond ceiling and baseline delta fails (false-label rate shape).
    const lowBase: EvalBaseline = { version: "eval-baseline-v1", tasks: [{ taskId: "ver", metric: "false_label_rate", value: 0.01, slices: { false: 1 } }] };
    const lowPass = evaluateEvalGate({ current: [mkTask({ taskId: "ver", metric: "false_label_rate", value: 0.0, direction: "lower_better", thresholdMin: undefined, thresholdMax: 0.02, slices: [{ key: "false", sampleSize: 3, value: 1, thresholdMin: 0.8 }] })], baseline: lowBase });
    expect(lowPass.passed).toBe(true);
    expect(lowPass.tasks[0]).toMatchObject({ value: 0, baseline: 0.01, delta: -0.01, status: "pass" });
    const lowFail = evaluateEvalGate({ current: [mkTask({ taskId: "ver", metric: "false_label_rate", value: 0.05, direction: "lower_better", thresholdMin: undefined, thresholdMax: 0.02, slices: [] })], baseline: lowBase });
    expect(lowFail.passed).toBe(false);
    expect(lowFail.failures.map((f) => f.code)).toEqual(expect.arrayContaining(["threshold", "regression"]));
    // Missing baseline entries fail when required, pass when requireBaseline=false.
    const missing = evaluateEvalGate({ current: [mkTask({ taskId: "new_task" })], baseline });
    expect(missing.passed).toBe(false);
    expect(missing.failures.filter((f) => f.code === "missing_baseline").length).toBeGreaterThanOrEqual(1);
    const optional = evaluateEvalGate({ current: [mkTask({ taskId: "new_task" })], baseline, policy: { ...resolveEvalGatePolicy({}), requireBaseline: false } });
    expect(optional.passed).toBe(true);
  });

  it("evaluates verification precision/recall per verdict and false-label ceiling with human sign-off", () => {
    expect(VERIFICATION_FALSE_LABEL_CEILING).toBe(0.02);
    const exact = evaluateVerificationSet({ expected: ["supported", "false", "disputed", "unverified"], predicted: ["supported", "false", "disputed", "unverified"] });
    expect(exact).toMatchObject({ version: "verification-eval-v1", total: 4, accuracy: 1 });
    expect(exact.categories.map((c) => c.category)).toEqual(["disputed", "false", "supported", "unverified"]);
    for (const c of exact.categories) expect(c).toMatchObject({ support: 1, predicted: 1, truePositive: 1, falsePositive: 0, falseNegative: 0, precision: 1, recall: 1, f1: 1 });
    expect(exact.falseLabel).toMatchObject({ positiveLabels: ["false", "disputed"], falsePositives: 0, totalNonPositive: 2, rate: 0, ceiling: 0.02, withinCeiling: true });
    expect(exact.autoLabeling).toMatchObject({ enabled: false, requiresHumanSignOff: ["false", "disputed"] });
    expect(exact.autoLabeling.reason).toMatch(/human sign-off/i);

    // One false/disputed prediction on a non-false/disputed gold -> 50% false-label rate above ceiling; per-verdict precision/recall update.
    const worse = evaluateVerificationSet({ expected: ["supported", "missing_context", "false", "supported"], predicted: ["supported", "false", "false", "disputed"] });
    expect(worse.falseLabel).toMatchObject({ falsePositives: 2, totalNonPositive: 3, rate: 0.6667, withinCeiling: false });
    const falseCat = worse.categories.find((c) => c.category === "false")!;
    expect(falseCat).toMatchObject({ support: 1, predicted: 2, truePositive: 1, falsePositive: 1, falseNegative: 0, precision: 0.5, recall: 1, f1: 0.6667 });
    const supported = worse.categories.find((c) => c.category === "supported")!;
    expect(supported).toMatchObject({ support: 2, predicted: 1, truePositive: 1, falsePositive: 0, falseNegative: 1, precision: 1, recall: 0.5, f1: 0.6667 });
    const missing = worse.categories.find((c) => c.category === "missing_context")!;
    expect(missing).toMatchObject({ support: 1, predicted: 0, falseNegative: 1, precision: 0, recall: 0, f1: 0 });
    expect(worse.accuracy).toBe(0.5);
    // Custom ceiling/categories and length mismatch safety.
    const custom = evaluateVerificationSet({ expected: ["false", "miss"], predicted: ["false", "false"], falseLabelCategories: ["false"], ceiling: 0.5 });
    expect(custom.falseLabel).toMatchObject({ rate: 1, ceiling: 0.5, withinCeiling: false });
    expect(() => evaluateVerificationSet({ expected: ["a"], predicted: [] })).toThrow(/lengths must match/);
  });

  it("runs the CLI harness, seeded regression fails, and report/baseline/docs contract holds", () => {
    const baseline = JSON.parse(readFileSync(path.join(root, "fixtures/evals/eval-baseline.json"), "utf8"));
    expect(baseline.version).toBe("eval-baseline-v1");
    expect(baseline.tasks.map((t: any) => t.taskId)).toEqual(["clustering", "bias_anchors", "verification_false_flag", "meme_safety"]);
    const pass = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/eval-harness.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(pass.status, pass.stderr).toBe(0);
    const parsed = JSON.parse(pass.stdout);
    expect(parsed).toMatchObject({ version: EVAL_HARNESS_VERSION, offline: true, paidCostUsd: 0, baselinePath: "fixtures/evals/eval-baseline.json" });
    expect(parsed.gate.passed).toBe(true);
    expect(parsed.gate.tasks.map((t: any) => t.taskId)).toEqual(["clustering", "bias_anchors", "verification_false_flag", "meme_safety"]);
    expect(parsed.gate.tasks.every((t: any) => t.status === "pass" && t.delta === 0)).toBe(true);
    expect(parsed.gate.tasks.every((t: any) => Array.isArray(t.slices) && t.slices.length > 0)).toBe(true);
    expect(parsed.gate.summary).toMatchObject({ failedTasks: 0, failedSlices: 0, failures: 0 });
    expect(parsed.tasks.find((t: any) => t.taskId === "verification_false_flag").details.perVerdict.length).toBeGreaterThanOrEqual(7);
    expect(parsed.notes.join(" ")).toMatch(/no single blended score/i);
    // Seeded regression fails the gate with non-zero exit.
    const failed = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/eval-harness.ts"), "--json", "--simulate-regression"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(failed.status).toBe(1);
    const failedParsed = JSON.parse(failed.stdout);
    expect(failedParsed.gate.passed).toBe(false);
    expect(failedParsed.gate.failures.some((f: any) => f.taskId === "bias_anchors" && f.code === "threshold")).toBe(true);
    expect(failedParsed.gate.failures.some((f: any) => f.taskId === "bias_anchors" && f.code === "regression")).toBe(true);
    expect(failedParsed.gate.tasks.find((t: any) => t.taskId === "bias_anchors").status).toBe("fail");
    expect(failedParsed.gate.tasks.find((t: any) => t.taskId === "clustering").status).toBe("pass");

    const report = readFileSync(path.join(root, "docs/ops/OFFLINE_EVAL_REPORT.md"), "utf8");
    for (const term of ["PRJ-5714", "PRJ-5670", "eval-harness-v1", "PASS", "Per-task metrics and deltas", "Per-slice metrics and deltas", "clustering", "bias_anchors", "verification_false_flag", "meme_safety", "source:bbc-news", "lean:left", "verdict:false", "False-label rate", "human sign-off", "no single blended score"]) expect(report).toContain(term);
    const doc = readFileSync(path.join(root, "docs/ops/OFFLINE_EVAL_HARNESS.md"), "utf8");
    for (const term of ["PRJ-5714", "PRJ-5670", "eval-harness-v1", "verification-eval-v1", "evaluateEvalGate", "resolveEvalGatePolicy", "evaluateVerificationSet", "EVAL_MAX_TASK_REGRESSION", "EVAL_MAX_SLICE_REGRESSION", "EVAL_REQUIRE_BASELINE", "no blended score", "simulate-regression", "falseLabelCategories", "requiresHumanSignOff", "fixtures/evals/eval-baseline.json", "--update-baseline"]) expect(doc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5714", "PRJ-5670", "eval-harness-v1", "verification-eval-v1", "eval:harness", "OFFLINE_EVAL_REPORT.md", "OFFLINE_EVAL_HARNESS.md"]) expect(changelog).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["eval:harness"]).toContain("scripts/eval-harness.ts");
  });
});
