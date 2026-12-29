import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  POST_PERFORMANCE_VERSION,
  normalisePostMetrics,
  ingestPostPerformance,
  parsePostPerformanceCsv,
  buildPostPerformanceSummary,
  type PostPerformanceInput,
} from "@biaslens/shared";
import {
  MULTILINGUAL_ROUTING_VERSION,
  MULTILINGUAL_QUALITY_VERSION,
  DEFAULT_MULTILINGUAL_MODELS,
  evaluateLanguageFeatureQuality,
  routeMultilingualTask,
  runMultilingualTask,
  buildLanguageCapabilityMatrix,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

const perfRow = (over: Partial<PostPerformanceInput> = {}): PostPerformanceInput => ({
  postId: "post_1",
  fingerprint: "fp_abc123",
  handoffId: "ho_1",
  storyId: "st_1",
  clusterId: "cl_1",
  agent: "meme-agent",
  angleId: "angle_1",
  formatId: "reaction-caption",
  platform: "instagram",
  postedAt: "2026-12-28T10:00:00.000Z",
  measuredAt: "2026-12-28T12:00:00.000Z",
  likes: 10,
  comments: 0,
  shares: 0,
  saves: 0,
  accountBaseline: { likes: 100, comments: 0, shares: 0, saves: 0 },
  source: "manual",
  ...over,
});

describe("Post-performance feedback ingestion (PRJ-5899)", () => {
  it("normalises by account baseline + post age, flags stale metrics and joins story/angle/format", () => {
    expect(POST_PERFORMANCE_VERSION).toBe("post-performance-v1");
    const rec = normalisePostMetrics(perfRow(), { now: NOW });
    expect(rec).toMatchObject({
      version: POST_PERFORMANCE_VERSION,
      postKey: "fp:fp_abc123",
      fingerprint: "fp_abc123",
      postId: "post_1",
      platform: "instagram",
      joins: { storyId: "st_1", clusterId: "cl_1", handoffId: "ho_1", agent: "meme-agent", angleId: "angle_1", formatId: "reaction-caption" },
      metrics: { likes: 10, comments: 0, shares: 0, saves: 0, weightedEngagement: 10 },
      normalised: { postAgeHours: 2, baselineEngagementPerDay: 100, engagementPerHour: 5, relativePerformance: 1.2, normalisedScore: 60, baselineUsed: true },
      stale: false,
      staleReason: null,
      source: "manual",
    });
    expect(rec.recordId).toMatch(/^perf_[a-z0-9]{16}$/);
    expect(rec.idempotencyKey).toBe("perf:fp:fp_abc123:2026-12-28T12:00:00.000Z");
    expect(rec.provenance).toMatchObject({ version: POST_PERFORMANCE_VERSION, dayBucket: "2026-12-28", ingestedAt: NOW.toISOString() });
    expect(rec.provenance.rule).toContain("likes+2*comments+3*shares+2*saves");
    const stale = normalisePostMetrics(perfRow(), { now: new Date("2026-12-28T14:00:00.000Z"), staleAfterHours: 1 });
    expect(stale.stale).toBe(true);
    expect(stale.staleReason).toContain("exceeds_1h");
    const noFingerprint = normalisePostMetrics(perfRow({ fingerprint: null, platform: "tiktok", postId: "p2" }), { now: NOW });
    expect(noFingerprint.postKey).toBe("post:tiktok:p2");
    expect(noFingerprint.joins.storyId).toBe("st_1");
    expect(() => normalisePostMetrics(perfRow({ postId: " " }), { now: NOW })).toThrow(/postId is required/);
    expect(() => normalisePostMetrics(perfRow({ postedAt: "nope" }), { now: NOW })).toThrow(/postedAt/);
    expect(() => normalisePostMetrics(perfRow({ measuredAt: "2026-12-28T09:00:00.000Z" }), { now: NOW })).toThrow(/cannot be before postedAt/);
    expect(() => normalisePostMetrics(perfRow({ likes: -1 }), { now: NOW })).toThrow(/likes must be a non-negative/);
  });

  it("imports idempotently from rows/CSV and summarises by story/angle/format", () => {
    const row = perfRow();
    const first = ingestPostPerformance([], [row, row, { ...perfRow({ postId: "bad", likes: -2 }) }], { now: NOW });
    expect(first.added).toHaveLength(1);
    expect(first.duplicates).toHaveLength(1);
    expect(first.invalid).toHaveLength(1);
    expect(first.invalid[0].postId).toBe("bad");
    expect(first.records).toHaveLength(1);
    const second = ingestPostPerformance(first.records, [row], { now: new Date(NOW.getTime() + 60_000) });
    expect(second.added).toHaveLength(0);
    expect(second.duplicates).toEqual([first.records[0].idempotencyKey]);
    const row2 = perfRow({ postId: "post_2", fingerprint: "fp_xyz", storyId: "st_2", angleId: "angle_2", formatId: "deadpan", postedAt: "2026-12-24T10:00:00.000Z", measuredAt: "2026-12-24T12:00:00.000Z", likes: 10 });
    const multi = ingestPostPerformance(first.records, [row2], { now: NOW });
    expect(multi.records).toHaveLength(2);
    const summary = buildPostPerformanceSummary(multi.records, NOW);
    expect(summary).toMatchObject({ version: POST_PERFORMANCE_VERSION, generatedAt: NOW.toISOString(), totals: { records: 2, stale: 1, platforms: ["instagram"], avgNormalisedScore: 60 } });
    expect(summary.byStory).toEqual(expect.arrayContaining([expect.objectContaining({ key: "st_1", count: 1, avgNormalisedScore: 60, staleCount: 0 }), expect.objectContaining({ key: "st_2", count: 1, staleCount: 1 })]));
    expect(summary.byAngle.map((a) => a.key).sort()).toEqual(["angle_1", "angle_2"]);
    expect(summary.byFormat.map((a) => a.key).sort()).toEqual(["deadpan", "reaction-caption"]);
    expect(summary.notes.join(" ")).toContain("metric");

    const csv = [
      "postId,fingerprint,storyId,angleId,formatId,postedAt,measuredAt,likes,comments,shares,saves",
      "csv_1,fp_csv,st_1,angle_1,reaction-caption,2026-12-28T10:00:00.000Z,2026-12-28T12:00:00.000Z,10,0,0,0",
      ",,,,2026-12-28T10:00:00.000Z,,1,0,0,0",
    ].join("\n");
    const parsed = parsePostPerformanceCsv(csv);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.errors).toEqual([{ line: 3, error: "postId and postedAt are required" }]);
    expect(parsePostPerformanceCsv("postId,likes\nx,1").errors[0].error).toContain("missing columns");
    expect(parsePostPerformanceCsv("").errors[0].error).toBe("empty CSV");
    const csvIng = ingestPostPerformance([], parsed.rows, { now: NOW });
    expect(csvIng.added[0]).toMatchObject({ source: "csv", postKey: "fp:fp_csv" });
  });

  it("exposes admin import preview over rows/CSV and rejects invalid requests", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    expect((await sandbox.req("POST", "/api/v1/admin/post-performance/import", { key: sandbox.keys.agent, body: { rows: [perfRow()] } })).status).toBe(403);
    const res = await sandbox.req("POST", "/api/v1/admin/post-performance/import", { key: sandbox.keys.admin, body: { rows: [perfRow(), perfRow()] } });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ version: POST_PERFORMANCE_VERSION, stored: false, added: 1, note: expect.stringContaining("Stateless import preview"), endpoint: "POST /api/v1/admin/post-performance/import" });
    expect(res.json.records).toHaveLength(1);
    expect(res.json.summary.totals.records).toBe(1);
    const csvRes = await sandbox.req("POST", "/api/v1/admin/post-performance/import", { key: sandbox.keys.admin, body: { csv: "postId,postedAt,likes,comments,shares,saves\np1,2026-12-28T10:00:00.000Z,5,1,1,0" } });
    expect(csvRes.status).toBe(200);
    expect(csvRes.json.added).toBe(1);
    expect((await sandbox.req("POST", "/api/v1/admin/post-performance/import", { key: sandbox.keys.admin, body: {} })).status).toBe(400);
  });
});

describe("Multilingual model routing (PRJ-5699)", () => {
  it("validates per-language quality, routes validated languages and marks unsupported unavailable", () => {
    expect(MULTILINGUAL_ROUTING_VERSION).toBe("multilingual-routing-v1");
    expect(MULTILINGUAL_QUALITY_VERSION).toBe("multilingual-quality-v1");
    expect(DEFAULT_MULTILINGUAL_MODELS).toHaveLength(3);
    const en = routeMultilingualTask({ task: "sentiment", language: "en-GB" });
    expect(en).toMatchObject({ version: MULTILINGUAL_ROUTING_VERSION, task: "sentiment", language: "en", status: "available", available: true, supported: true, featurePolicy: "compute", qualityValidated: true, model: { modelId: "multilingual-core-sentiment", provider: "deterministic-core", model: "sentiment-lexicon-v1" } });
    expect(en.quality).toBeGreaterThanOrEqual(0.8);
    const ja = routeMultilingualTask({ task: "sentiment", language: "ja" });
    expect(ja).toMatchObject({ status: "unavailable", available: false, supported: false, model: null, featurePolicy: "unavailable", reason: "language_not_supported", quality: null });
    expect(ja.notes.join(" ")).toContain("no score fabricated");
    let called = 0;
    const runJa = runMultilingualTask({ task: "topics", language: "ja", text: "テスト", executor: () => { called++; return { value: ["news"] }; }, now: NOW });
    expect(runJa).toMatchObject({ status: "unavailable", available: false, value: null, model: null, featurePolicy: "unavailable", reason: "language_not_supported" });
    expect(called).toBe(0);
    const runEn = runMultilingualTask({ task: "sentiment", language: "en", text: "Good news", executor: () => ({ value: { label: "positive" }, confidence: 0.9 }), now: NOW });
    expect(runEn).toMatchObject({ status: "computed", available: true, value: { label: "positive" }, model: { modelId: "multilingual-core-sentiment" }, provenance: { version: MULTILINGUAL_ROUTING_VERSION, timestamp: NOW.toISOString(), confidence: 0.9 } });
    expect(called).toBe(0);

    const goodPreds = [
      { id: "1", predicted: "positive", expected: "positive" },
      { id: "2", predicted: "positive", expected: "positive" },
      { id: "3", predicted: "negative", expected: "negative" },
      { id: "4", predicted: "negative", expected: "negative" },
      { id: "5", predicted: "neutral", expected: "neutral" },
      { id: "6", predicted: "positive", expected: "neutral" },
    ];
    const qGood = evaluateLanguageFeatureQuality({ task: "sentiment", language: "en", predictions: goodPreds });
    expect(qGood).toMatchObject({ version: MULTILINGUAL_QUALITY_VERSION, task: "sentiment", language: "en", sampleSize: 6, accuracy: 0.8333, validated: true, status: "validated", blockers: [], threshold: 0.8, minSample: 5 });
    expect(qGood.perLabel.find((l) => l.label === "positive")).toMatchObject({ support: 2, precision: 0.6667, recall: 1, f1: 0.8 });
    const qLow = evaluateLanguageFeatureQuality({ task: "sentiment", language: "fr", predictions: goodPreds.slice(0, 5).map((p, i) => (i < 2 ? { ...p, predicted: "negative" } : p)) });
    expect(qLow).toMatchObject({ accuracy: 0.6, validated: false, status: "below_threshold" });
    expect(qLow.blockers).toContain("accuracy_below_0.8");
    const qSmall = evaluateLanguageFeatureQuality({ task: "emotion", language: "cy", predictions: goodPreds.slice(0, 2) });
    expect(qSmall).toMatchObject({ status: "insufficient_sample", validated: false });
    expect(qSmall.blockers[0]).toContain("insufficient_sample");
    expect(evaluateLanguageFeatureQuality({ task: "topics", language: "de", predictions: [] })).toMatchObject({ status: "insufficient_sample", accuracy: 0 });

    const blockedRoute = routeMultilingualTask({ task: "sentiment", language: "fr", qualityReports: [qLow] });
    expect(blockedRoute).toMatchObject({ available: false, status: "unavailable", featurePolicy: "unavailable", qualityValidated: false, reason: "quality_not_validated:below_threshold" });
    const validatedRoute = routeMultilingualTask({ task: "sentiment", language: "en", qualityReports: [qGood] });
    expect(validatedRoute).toMatchObject({ available: true, quality: 0.8333, qualityValidated: true, featurePolicy: "compute" });
    const matrix = buildLanguageCapabilityMatrix({ languages: ["en", "ja"], reports: [qGood] });
    expect(matrix.version).toBe(MULTILINGUAL_ROUTING_VERSION);
    expect(matrix.rows).toHaveLength(6);
    expect(matrix.rows.filter((r) => r.language === "en").every((r) => r.status === "validated")).toBe(true);
    expect(matrix.rows.filter((r) => r.language === "ja").every((r) => r.status === "unavailable" && r.reason === "language_not_supported")).toBe(true);
  });

  it("exposes routing policy/capability matrix over API", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const res = await sandbox.req("GET", "/api/v1/multilingual/routing");
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      version: MULTILINGUAL_ROUTING_VERSION,
      tasks: ["sentiment", "emotion", "topics"],
      sampleDecisions: { enSentiment: { available: true, language: "en" }, jaSentiment: { available: false, reason: "language_not_supported" } },
      endpoint: "GET /api/v1/multilingual/routing",
    });
    expect(res.json.models).toHaveLength(3);
    expect(res.json.matrix.rows).toHaveLength(21);
  });
});

describe("Python SDK + docs contract (PRJ-5917)", () => {
  it("contains sync/async clients, typed errors and runs the Python sandbox workflow", () => {
    const sdkDir = path.join(root, "packages/sdk-python");
    const clientPy = readFileSync(path.join(sdkDir, "biaslens/client.py"), "utf8");
    for (const term of ["class BiasLensClient", "class AsyncBiasLensClient", "pick_claim_and_brief", "class ValidationError", "class AuthenticationError", "class ForbiddenError", "class NotFoundError", "class ConflictError", "class RateLimitError", "class ServerError", "BiasLensNetworkError", "Idempotency-Key", "retryable"]) expect(clientPy).toContain(term);
    expect(existsSync(path.join(sdkDir, "pyproject.toml"))).toBe(true);
    expect(existsSync(path.join(sdkDir, "tests/test_client.py"))).toBe(true);
    const candidates = [process.env.BIASLENS_PYTHON, "python3", "python", "py", "E:\\AI\\Applications\\Python\\python.exe"].filter((x): x is string => Boolean(x));
    let python: string | null = null;
    for (const p of candidates) {
      const probe = spawnSync(p, ["-c", "import encodings, unittest"], { encoding: "utf8", timeout: 15_000 });
      if (probe.status === 0) { python = p; break; }
    }
    if (python) {
      const run = spawnSync(python, ["-m", "unittest", "discover", "-s", "tests", "-v"], { cwd: sdkDir, encoding: "utf8", timeout: 60_000 });
      expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
      expect(`${run.stdout}\n${run.stderr}`).toContain("Ran 3 tests");
      expect(`${run.stdout}\n${run.stderr}`).toContain("OK");
    } else {
      // No working interpreter installed on this runner; CI Linux provides python3.
      expect(clientPy.length).toBeGreaterThan(500);
    }
    const pyDoc = readFileSync(path.join(root, "docs/api/PYTHON_SDK.md"), "utf8");
    for (const term of ["PRJ-5917", "BiasLensClient", "AsyncBiasLensClient", "pick_claim_and_brief", "ValidationError", "AuthenticationError", "ForbiddenError", "NotFoundError", "ConflictError", "RateLimitError", "ServerError", "BiasLensNetworkError", "packages/sdk-python", "Known gap"]) expect(pyDoc).toContain(term);
    const perfDoc = readFileSync(path.join(root, "docs/ops/POST_PERFORMANCE_FEEDBACK.md"), "utf8");
    for (const term of ["PRJ-5899", "post-performance-v1", "POST /api/v1/admin/post-performance/import", "normalisePostMetrics", "ingestPostPerformance", "parsePostPerformanceCsv", "buildPostPerformanceSummary", "staleAfterHours", "accountBaseline", "Limitations"]) expect(perfDoc).toContain(term);
    const mlDoc = readFileSync(path.join(root, "docs/ops/MULTILINGUAL_ROUTING.md"), "utf8");
    for (const term of ["PRJ-5699", "multilingual-routing-v1", "multilingual-quality-v1", "GET /api/v1/multilingual/routing", "routeMultilingualTask", "evaluateLanguageFeatureQuality", "buildLanguageCapabilityMatrix", "runMultilingualTask", "language_not_supported", "unavailable", "never fabricated", "Limitations"]) expect(mlDoc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5899", "PRJ-5917", "PRJ-5699", "post-performance-v1", "multilingual-routing-v1", "multilingual-quality-v1", "POST_PERFORMANCE_FEEDBACK.md", "MULTILINGUAL_ROUTING.md", "PYTHON_SDK.md"]) expect(changelog).toContain(term);
  });
});
