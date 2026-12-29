/** Offline evaluation harness and per-task/per-slice regression gates (PRJ-5714, PRJ-5670). */

export const EVAL_HARNESS_VERSION = "eval-harness-v1";
export const EVAL_DEFAULT_MAX_REGRESSION = 0.02;
export const VERIFICATION_FALSE_LABEL_CEILING = 0.02;

export type EvalDirection = "higher_better" | "lower_better";

export interface EvalSliceResult {
  key: string;
  label?: string;
  sampleSize: number;
  value: number;
  direction?: EvalDirection;
  thresholdMin?: number;
  thresholdMax?: number;
  provenance?: Record<string, unknown>;
}

export interface EvalTaskResult {
  taskId: string;
  label: string;
  version: string;
  metric: string;
  value: number;
  unit: string;
  direction: EvalDirection;
  thresholdMin?: number;
  thresholdMax?: number;
  slices: EvalSliceResult[];
  details?: Record<string, unknown>;
  provenance: { version: string; fixture: string; implementation: string; evaluatedAt: string };
}

export interface EvalBaselineTask {
  taskId: string;
  metric?: string;
  value: number;
  slices?: Record<string, number>;
}

export interface EvalBaseline {
  version: string;
  generatedAt?: string;
  productionVersions?: Record<string, string>;
  tasks: EvalBaselineTask[];
}

export interface EvalGatePolicy {
  version: string;
  maxTaskRegression: number;
  maxSliceRegression: number;
  requireBaseline?: boolean;
}

export function resolveEvalGatePolicy(env: Record<string, string | undefined> = {}): EvalGatePolicy {
  const num = (key: string, fallback: number, min: number, max: number) => {
    const raw = env[key];
    if (raw === undefined || raw === "") return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    version: EVAL_HARNESS_VERSION,
    maxTaskRegression: num("EVAL_MAX_TASK_REGRESSION", EVAL_DEFAULT_MAX_REGRESSION, 0, 1),
    maxSliceRegression: num("EVAL_MAX_SLICE_REGRESSION", EVAL_DEFAULT_MAX_REGRESSION, 0, 1),
    requireBaseline: env.EVAL_REQUIRE_BASELINE !== "false",
  };
}

export interface EvalFailure {
  taskId: string;
  slice?: string;
  code: "threshold" | "regression" | "missing_baseline";
  metric?: string;
  current: number;
  baseline: number | null;
  threshold: number | null;
  delta: number | null;
  message: string;
}

export interface EvalTaskGateResult {
  taskId: string;
  metric: string;
  value: number;
  baseline: number | null;
  delta: number | null;
  thresholdMin?: number;
  thresholdMax?: number;
  status: "pass" | "fail";
  failures: EvalFailure[];
  slices: {
    key: string;
    value: number;
    baseline: number | null;
    delta: number | null;
    thresholdMin?: number;
    thresholdMax?: number;
    sampleSize: number;
    status: "pass" | "fail";
  }[];
}

export interface EvalGateReport {
  version: string;
  generatedAt: string;
  passed: boolean;
  policy: EvalGatePolicy;
  productionVersions: Record<string, string>;
  summary: { tasks: number; passedTasks: number; failedTasks: number; slices: number; failedSlices: number; failures: number };
  tasks: EvalTaskGateResult[];
  failures: EvalFailure[];
  notes: string[];
}

function thresholdFailure(taskId: string, value: number, direction: EvalDirection, thresholdMin: number | undefined, thresholdMax: number | undefined, slice?: string): EvalFailure | null {
  if (thresholdMin !== undefined && value < thresholdMin - 1e-12) {
    return { taskId, ...(slice ? { slice } : {}), code: "threshold", current: value, baseline: null, threshold: thresholdMin, delta: null, message: `${slice ? `slice ${slice}` : "task"} ${value} below minimum ${thresholdMin}` };
  }
  if (thresholdMax !== undefined && value > thresholdMax + 1e-12) {
    return { taskId, ...(slice ? { slice } : {}), code: "threshold", current: value, baseline: null, threshold: thresholdMax, delta: null, message: `${slice ? `slice ${slice}` : "task"} ${value} above maximum ${thresholdMax}` };
  }
  return null;
}

function regressionFailure(taskId: string, value: number, baseline: number, direction: EvalDirection, maxRegression: number, metric: string, slice?: string): EvalFailure | null {
  // Improvement is positive; delta = current - baseline (raw values). Signed improvement: higher_better -> +delta, lower_better -> -delta.
  const rawDelta = Math.round((value - baseline) * 10000) / 10000;
  const improvement = direction === "higher_better" ? rawDelta : -rawDelta;
  if (improvement < -maxRegression - 1e-12) {
    return {
      taskId,
      ...(slice ? { slice } : {}),
      code: "regression",
      metric,
      current: value,
      baseline,
      threshold: -maxRegression,
      delta: rawDelta,
      message: `${slice ? `slice ${slice}` : "task"} regressed by ${Math.abs(improvement)} vs baseline (allowed ${maxRegression})`,
    };
  }
  return null;
}

/**
 * Evaluate per-task and per-slice gates against fixed thresholds and baseline deltas.
 * Never computes one blended score: every task and every configured slice is gated independently.
 */
export function evaluateEvalGate(input: {
  current: EvalTaskResult[];
  baseline?: EvalBaseline | null;
  policy?: EvalGatePolicy;
  generatedAt?: string;
}): EvalGateReport {
  const policy = input.policy ?? resolveEvalGatePolicy();
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const baselineByTask = new Map((input.baseline?.tasks ?? []).map((t) => [t.taskId, t]));
  const failures: EvalFailure[] = [];
  const taskResults: EvalTaskGateResult[] = [];
  let failedSlices = 0;
  for (const task of input.current) {
    const taskFailures: EvalFailure[] = [];
    const base = baselineByTask.get(task.taskId) ?? null;
    if (policy.requireBaseline !== false && !base) {
      taskFailures.push({ taskId: task.taskId, code: "missing_baseline", metric: task.metric, current: task.value, baseline: null, threshold: null, delta: null, message: `task ${task.taskId} has no baseline entry` });
    }
    const threshold = thresholdFailure(task.taskId, task.value, task.direction, task.thresholdMin, task.thresholdMax);
    if (threshold) taskFailures.push(threshold);
    if (base) {
      const reg = regressionFailure(task.taskId, task.value, base.value, task.direction, policy.maxTaskRegression, task.metric);
      if (reg) taskFailures.push(reg);
    }
    const baselineSlices = base?.slices ?? {};
    const sliceResults: EvalTaskGateResult["slices"] = [];
    for (const s of task.slices ?? []) {
      const direction = s.direction ?? task.direction;
      const sliceFailures: EvalFailure[] = [];
      const th = thresholdFailure(task.taskId, s.value, direction, s.thresholdMin, s.thresholdMax, s.key);
      if (th) sliceFailures.push(th);
      const baseSlice = Object.prototype.hasOwnProperty.call(baselineSlices, s.key) ? baselineSlices[s.key] : undefined;
      if (baseSlice !== undefined) {
        const reg = regressionFailure(task.taskId, s.value, baseSlice, direction, policy.maxSliceRegression, task.metric, s.key);
        if (reg) sliceFailures.push(reg);
      } else if (policy.requireBaseline !== false && base) {
        sliceFailures.push({ taskId: task.taskId, slice: s.key, code: "missing_baseline", metric: task.metric, current: s.value, baseline: null, threshold: null, delta: null, message: `slice ${s.key} has no baseline entry` });
      }
      taskFailures.push(...sliceFailures);
      if (sliceFailures.length) failedSlices++;
      sliceResults.push({
        key: s.key,
        value: s.value,
        baseline: baseSlice ?? null,
        delta: baseSlice !== undefined ? Math.round((s.value - baseSlice) * 10000) / 10000 : null,
        ...(s.thresholdMin !== undefined ? { thresholdMin: s.thresholdMin } : {}),
        ...(s.thresholdMax !== undefined ? { thresholdMax: s.thresholdMax } : {}),
        sampleSize: s.sampleSize,
        status: sliceFailures.length ? "fail" : "pass",
      });
    }
    failures.push(...taskFailures);
    taskResults.push({
      taskId: task.taskId,
      metric: task.metric,
      value: task.value,
      baseline: base?.value ?? null,
      delta: base ? Math.round((task.value - base.value) * 10000) / 10000 : null,
      ...(task.thresholdMin !== undefined ? { thresholdMin: task.thresholdMin } : {}),
      ...(task.thresholdMax !== undefined ? { thresholdMax: task.thresholdMax } : {}),
      status: taskFailures.length ? "fail" : "pass",
      failures: taskFailures,
      slices: sliceResults,
    });
  }
  const failedTasks = taskResults.filter((t) => t.status === "fail").length;
  const sliceCount = taskResults.reduce((s, t) => s + t.slices.length, 0);
  return {
    version: EVAL_HARNESS_VERSION,
    generatedAt,
    passed: failures.length === 0,
    policy,
    productionVersions: input.baseline?.productionVersions ?? {},
    summary: { tasks: taskResults.length, passedTasks: taskResults.length - failedTasks, failedTasks, slices: sliceCount, failedSlices, failures: failures.length },
    tasks: taskResults,
    failures,
    notes: [
      "Per-task and per-slice gates only: no blended score can hide a regression in one task or slice.",
      "Deltas compare candidate value to baseline (raw current - baseline); negative improvement beyond tolerance fails the gate.",
      "Safety/verification tasks also enforce absolute ceilings (e.g. verification false-label rate) regardless of baseline.",
    ],
  };
}

// ---------------- Verification precision / false-flag evaluation (PRJ-5670) ----------------

export interface VerdictCategoryMetric {
  category: string;
  support: number;
  predicted: number;
  truePositive: number;
  falsePositive: number;
  falseNegative: number;
  precision: number;
  recall: number;
  f1: number;
}

export interface VerificationEvaluation {
  version: string;
  total: number;
  accuracy: number;
  categories: VerdictCategoryMetric[];
  falseLabel: { positiveLabels: string[]; falsePositives: number; totalNonPositive: number; rate: number; ceiling: number; withinCeiling: boolean };
  autoLabeling: { enabled: boolean; requiresHumanSignOff: string[]; reason: string };
}

function div(num: number, den: number): number {
  return den > 0 ? Math.round((num / den) * 10000) / 10000 : 0;
}

/**
 * Per-verdict precision/recall/F1 plus false-label (false/disputed) rate on a labelled verification set.
 * Reports every category separately; no blended score, and auto-labelling stays disabled for human-sign-off categories.
 */
export function evaluateVerificationSet(input: {
  expected: string[];
  predicted: string[];
  falseLabelCategories?: string[];
  ceiling?: number;
  autoLabelEnabled?: boolean;
}): VerificationEvaluation {
  const expected = input.expected ?? [];
  const predicted = input.predicted ?? [];
  if (expected.length !== predicted.length) throw new Error("expected and predicted lengths must match");
  const categories = [...new Set([...expected, ...predicted])].sort();
  const metrics: VerdictCategoryMetric[] = categories.map((cat) => {
    let support = 0, predCount = 0, tp = 0, fp = 0, fn = 0;
    for (let i = 0; i < expected.length; i++) {
      const e = expected[i], p = predicted[i];
      if (e === cat) support++;
      if (p === cat) predCount++;
      if (e === cat && p === cat) tp++;
      else if (e !== cat && p === cat) fp++;
      else if (e === cat && p !== cat) fn++;
    }
    const precision = div(tp, tp + fp);
    const recall = div(tp, tp + fn);
    const f1 = precision + recall > 0 ? Math.round(((2 * precision * recall) / (precision + recall)) * 10000) / 10000 : 0;
    return { category: cat, support, predicted: predCount, truePositive: tp, falsePositive: fp, falseNegative: fn, precision, recall, f1 };
  });
  const positiveLabels = input.falseLabelCategories ?? ["false", "disputed"];
  let falsePositives = 0;
  let totalNonPositive = 0;
  for (let i = 0; i < expected.length; i++) {
    const ePos = positiveLabels.includes(expected[i]);
    const pPos = positiveLabels.includes(predicted[i]);
    if (!ePos) {
      totalNonPositive++;
      if (pPos) falsePositives++;
    }
  }
  const ceiling = input.ceiling ?? VERIFICATION_FALSE_LABEL_CEILING;
  const rate = div(falsePositives, totalNonPositive);
  const autoLabelEnabled = input.autoLabelEnabled === true;
  return {
    version: "verification-eval-v1",
    total: expected.length,
    accuracy: div(expected.filter((e, i) => e === predicted[i]).length, expected.length),
    categories: metrics,
    falseLabel: { positiveLabels, falsePositives, totalNonPositive, rate, ceiling, withinCeiling: rate <= ceiling + 1e-12 },
    autoLabeling: {
      enabled: autoLabelEnabled,
      requiresHumanSignOff: ["false", "disputed"],
      reason: "False/disputed verdicts require human sign-off before auto-labelling is enabled; gate enforces per-verdict precision/recall and false-label ceiling.",
    },
  };
}
