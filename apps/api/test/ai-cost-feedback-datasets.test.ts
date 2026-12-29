import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  AI_COST_ACCOUNTING_VERSION,
  createAiCostEvent,
  buildAiCostDashboard,
  reconcileProviderUsage,
  FEEDBACK_DATASET_VERSION,
  GOLD_DATASET_VERSION,
  buildFeedbackDataset,
  evaluateCorrectionImprovement,
  buildGoldenDatasetRelease,
  computeCohenKappa,
  computeInterRaterStats,
  type AiCostEvent,
  type CorrectionRecord,
  type LabelOverrideRecord,
  type GoldenDatasetItem,
  type GoldenRating,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Per-article/cluster AI cost accounting (PRJ-5712)", () => {
  it("normalizes events, accounts per story/cluster/task, counts cache savings and reconciles usage", () => {
    expect(AI_COST_ACCOUNTING_VERSION).toBe("ai-cost-accounting-v1");
    const e1 = createAiCostEvent({ task: "bias_scoring", model: "gpt-4o-mini", provider: "openai", storyId: "st_1", clusterId: "cl_1", inputTokens: 1000, outputTokens: 500, registryEntryId: "bias-llm-primary", promptVersion: "bias-prompt-v2", occurredAt: "2026-12-28T10:00:00Z" }, NOW);
    expect(e1).toMatchObject({ version: AI_COST_ACCOUNTING_VERSION, day: "2026-12-28", occurredAt: "2026-12-28T10:00:00.000Z", provider: "openai", cacheHit: false, calls: 1, savedUsd: 0, registryEntryId: "bias-llm-primary", promptVersion: "bias-prompt-v2" });
    expect(e1.usd).toBeCloseTo(0.00045, 6);
    expect(e1.eventId).toMatch(/^aic_[a-z0-9]{16}$/);
    const cacheHit = createAiCostEvent({ task: "bias_scoring", model: "gpt-4o-mini", provider: "openai", storyId: "st_1", clusterId: "cl_1", inputTokens: 1000, outputTokens: 500, cacheHit: true, occurredAt: "2026-12-28T10:05:00Z" }, NOW);
    expect(cacheHit).toMatchObject({ cacheHit: true, usd: 0, savedUsd: 0.00045 });
    const otherDay = createAiCostEvent({ task: "bias_scoring", model: "gpt-4o-mini", provider: "openai", storyId: "st_2", clusterId: "cl_2", inputTokens: 1000, outputTokens: 500, occurredAt: "2026-12-27T10:00:00Z" }, NOW);
    expect(() => createAiCostEvent({ task: "x", model: "" }, NOW)).toThrow(/model is required/);
    expect(() => createAiCostEvent({ task: "", model: "gpt-4o-mini" }, NOW)).toThrow(/task is required/);
    expect(() => createAiCostEvent({ task: "x", model: "gpt-4o-mini", occurredAt: "bad" }, NOW)).toThrow(/Invalid occurredAt/);

    // Default $0 policy + simulated spend => breached + degradation flags.
    const breached = buildAiCostDashboard({ events: [e1, e1, cacheHit, otherDay], now: NOW, env: {} });
    expect(breached).toMatchObject({ version: AI_COST_ACCOUNTING_VERSION, day: "2026-12-28", status: "breached", degraded: true, degradeMode: "deterministic_core_ranking", policy: { paidAiAllowed: false, dailyBudgetUsd: 0 } });
    expect(breached.totals).toMatchObject({ events: 2, calls: 2, cacheHits: 1, usd: 0.00045, savedUsd: 0.00045, rankedStories: 1, costPerRankedStoryUsd: 0.00045 });
    expect(breached.byTask[0]).toMatchObject({ key: "bias_scoring", calls: 2, cacheHits: 1, usd: 0.00045, savedUsd: 0.00045, rankedStories: 1 });
    expect(breached.byStory[0]).toMatchObject({ key: "st_1", rankedStories: 1 });
    expect(breached.byCluster[0]).toMatchObject({ key: "cl_1", rankedStories: 1 });
    expect(breached.byProvider[0]).toMatchObject({ key: "openai" });
    expect(breached.alerts.map((a) => a.code)).toEqual(expect.arrayContaining(["ai_budget_breached", "ai_cache_savings"]));
    expect(breached.degradedFlags).toEqual(["ai_budget_breached:2026-12-28", "degrade:deterministic_core_ranking"]);
    expect(breached.provenance.rule).toContain("dedupe by eventId");

    // Approved $1 cap: 0.85 => warning, >1 => breach.
    const big = createAiCostEvent({ task: "bias_scoring", model: "gpt-4o", provider: "openai", storyId: "st_1", clusterId: "cl_1", inputTokens: 100000, outputTokens: 30000, occurredAt: "2026-12-28T11:00:00Z" }, NOW);
    const env = { AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "1" };
    expect(buildAiCostDashboard({ events: [{ ...big, usd: 0.85, savedUsd: 0 }], now: NOW, env })).toMatchObject({ status: "warning", degraded: false, degradeMode: null });
    expect(buildAiCostDashboard({ events: [{ ...big, usd: 1.05, savedUsd: 0 }], now: NOW, env })).toMatchObject({ status: "breached", degraded: true, degradedFlags: ["ai_budget_breached:2026-12-28", "degrade:deterministic_core_ranking"] });
    const withRanked = buildAiCostDashboard({ events: [e1], now: NOW, env: { AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "10" }, rankedStoryIds: ["st_1", "st_2"] });
    expect(withRanked.totals).toMatchObject({ rankedStories: 2, costPerRankedStoryUsd: 0.000225 });
    expect(buildAiCostDashboard({ events: [], now: NOW, env }).totals).toMatchObject({ events: 0, usd: 0, savedUsd: 0, costPerRankedStoryUsd: null, cacheHitRate: 0 });

    // Reconciliation within/outside tolerance.
    const recOk = reconcileProviderUsage([e1], { openai: 0.0005 });
    expect(recOk).toMatchObject({ version: AI_COST_ACCOUNTING_VERSION, reconciled: true, providerUsd: 0.0005, varianceUsd: 0.00005, toleranceUsd: 0.01 });
    const recBad = reconcileProviderUsage([e1], { openai: 0.2 });
    expect(recBad.reconciled).toBe(false);
    expect(recBad.perProvider[0].reconciled).toBe(false);
    expect(recBad.variancePct).toBeGreaterThan(5);
    const recMissing = reconcileProviderUsage([e1], {}, { toleranceUsd: 0.0001 });
    expect(recMissing.reconciled).toBe(false);
    expect(recMissing.perProvider.some((p) => p.provider === "openai" && p.providerUsd === 0)).toBe(true);
    const recCustom = reconcileProviderUsage([e1], { openai: 0.02 }, { toleranceRatio: 0.01, toleranceUsd: 0.01 });
    expect(recCustom.reconciled).toBe(false);
  });

  it("exposes admin cost ingest/dashboard/reconcile endpoints and bundle cost summary", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const cluster = sandbox.pipeline.clusters[0];
    const story = sandbox.pipeline.stories[0];
    const body = { task: "bias_scoring", model: "gpt-4o-mini", provider: "openai", storyId: story.id, clusterId: cluster.id, inputTokens: 1000, outputTokens: 500, occurredAt: NOW.toISOString(), registryEntryId: "bias-llm-primary", promptVersion: "bias-prompt-v2" };
    // Auth enforcement + validation.
    expect((await sandbox.req("POST", "/api/v1/admin/ai-cost/events", { key: sandbox.keys.agent, body })).status).toBe(403);
    expect((await sandbox.req("GET", "/api/v1/admin/ai-costs", { key: sandbox.keys.agent })).status).toBe(403);
    expect((await sandbox.req("POST", "/api/v1/admin/ai-cost/events", { key: sandbox.keys.admin, body: { task: "bias_scoring" } })).status).toBe(400);
    const created = await sandbox.req("POST", "/api/v1/admin/ai-cost/events", { key: sandbox.keys.admin, body });
    expect(created.status).toBe(201);
    expect(created.json.event).toMatchObject({ task: "bias_scoring", storyId: story.id, clusterId: cluster.id, usd: 0.00045, cacheHit: false });
    expect(created.json.dashboard).toMatchObject({ status: "breached", degraded: true, day: "2026-12-28", totals: { events: 1, usd: 0.00045 } });
    // Cache hit event adds saved usd, no extra usd; idempotent duplicate event ID ignored.
    const cacheBody = { ...body, eventId: "aic_cachehit0001", cacheHit: true, occurredAt: "2026-12-28T12:31:00.000Z" };
    const cached = await sandbox.req("POST", "/api/v1/admin/ai-cost/events", { key: sandbox.keys.admin, body: cacheBody });
    expect(cached.status).toBe(201);
    expect(cached.json.event).toMatchObject({ eventId: "aic_cachehit0001", usd: 0, savedUsd: 0.00045 });
    expect(cached.json.dashboard.totals).toMatchObject({ events: 2, calls: 2, cacheHits: 1, usd: 0.00045, savedUsd: 0.00045, costPerRankedStoryUsd: 0.00045 });
    const dup = await sandbox.req("POST", "/api/v1/admin/ai-cost/events", { key: sandbox.keys.admin, body: { ...body, eventId: created.json.event.eventId } });
    expect(dup.status).toBe(201);
    expect(dup.json.dashboard.totals.events).toBe(2);
    const dash = await sandbox.req("GET", "/api/v1/admin/ai-costs?day=2026-12-28", { key: sandbox.keys.admin });
    expect(dash.status).toBe(200);
    expect(dash.json.totals).toMatchObject({ events: 2, usd: 0.00045, savedUsd: 0.00045 });
    const recon = await sandbox.req("POST", "/api/v1/admin/ai-costs/reconcile", { key: sandbox.keys.admin, body: { day: "2026-12-28", providerUsageUsd: { openai: 0.0005 } } });
    expect(recon.status).toBe(200);
    expect(recon.json).toMatchObject({ reconciled: true, ledgerUsd: 0.00045, providerUsd: 0.0005, day: "2026-12-28" });
    const bundle = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle`);
    expect(bundle.status).toBe(200);
    expect(bundle.json.aiCost).toMatchObject({ version: AI_COST_ACCOUNTING_VERSION, events: 2, calls: 2, cacheHits: 1, usd: 0.00045, savedUsd: 0.00045 });
    const audits = await sandbox.store.listAuditEvents(100);
    expect(audits.some((a) => a.action === "ai_cost.event_recorded")).toBe(true);
  });
});

describe("Correction feedback into eval/training datasets (PRJ-5723)", () => {
  const baseCorrection = (over: Partial<CorrectionRecord> = {}): CorrectionRecord => ({
    id: "cor_1",
    sourceId: "bbc-news",
    clusterId: "cl_1",
    storyId: "st_1",
    type: "correction",
    severity: "major",
    originalHeadline: "Original headline",
    correctedHeadline: "Corrected headline",
    note: "Fixed figure from 10 to 12.",
    sourceUrl: "https://example.test/correction",
    publishedAt: "2026-12-28T10:00:00.000Z",
    detectedAt: "2026-12-28T10:05:00.000Z",
    responseTimeMinutes: 5,
    createdBy: "opencode",
    ...over,
  });
  const override = (over: Partial<LabelOverrideRecord> = {}): LabelOverrideRecord => ({
    overrideId: "ov_1",
    version: "overrides-v1",
    targetType: "verdict",
    storyId: "st_1",
    clusterId: "cl_1",
    value: "supported",
    reason: "Evidence verified",
    author: "opencode",
    createdAt: "2026-12-28T10:10:00.000Z",
    expiresAt: null,
    status: "active",
    provenance: { version: "overrides-v1", rule: "editorial" },
    ...over,
  });

  it("exports corrections/overrides/consented adjudications with dedupe, provenance and consent rejection", () => {
    expect(FEEDBACK_DATASET_VERSION).toBe("feedback-dataset-v1");
    const out = buildFeedbackDataset({
      datasetVersion: "dataset-v2",
      corrections: [baseCorrection(), baseCorrection({ id: "cor_dup" }), baseCorrection({ id: "cor_nocluster", clusterId: null, storyId: null })],
      overrides: [override(), override({ overrideId: "ov_revoked", status: "revoked" })],
      adjudications: [
        { id: "adj_ok", task: "labelling", storyId: "st_2", clusterId: "cl_2", inputText: "Headline", originalLabel: "left", correctedLabel: "centre-left", adjudicatedAt: "2026-12-28T11:00:00.000Z", reviewer: "reviewer-a", consent: true },
        { id: "adj_no_consent", task: "labelling", storyId: "st_3", correctedLabel: "x", adjudicatedAt: "2026-12-28T11:00:00.000Z", reviewer: "reviewer-b", consent: false },
        { id: "adj_incomplete", task: "", correctedLabel: undefined, adjudicatedAt: "2026-12-28T11:00:00.000Z", reviewer: "reviewer-c", consent: true },
      ],
      now: NOW,
    });
    expect(out).toMatchObject({ version: FEEDBACK_DATASET_VERSION, datasetVersion: "dataset-v2", generatedAt: NOW.toISOString() });
    expect(out.sourceCounts).toEqual({ corrections: 3, overrides: 2, adjudications: 3 });
    expect(out.stats).toMatchObject({ included: 3, rejected: 4, duplicateExamples: [expect.stringMatching(/^ex_/)], byTask: { correction_correction: 1, verdict: 1, labelling: 1 }, bySourceType: { correction: 1, label_override: 1, adjudication: 1 } });
    expect(out.rejected.map((r) => r.reason).sort()).toEqual(["incomplete_adjudication", "missing_cluster_or_story", "missing_consent", "revoked_override"]);
    const cor = out.examples.find((e) => e.sourceType === "correction")!;
    expect(cor).toMatchObject({ task: "correction_correction", sourceId: "cor_1", label: { correctedHeadline: "Corrected headline", correctionType: "correction", severity: "major" }, consent: { basis: "public_editorial_metadata", confirmed: true }, confidence: 0.85, status: "gold_label", provenance: { rule: "publisher-correction-to-example", author: "opencode" } });
    const ov = out.examples.find((e) => e.sourceType === "label_override")!;
    expect(ov).toMatchObject({ task: "verdict", label: "supported", sourceId: "ov_1", provenance: { rule: "label-override-to-example" } });
    const adj = out.examples.find((e) => e.sourceType === "adjudication")!;
    expect(adj).toMatchObject({ sourceType: "adjudication", consent: { basis: "explicit_consent", confirmed: true }, provenance: { reviewer: "reviewer-a", rule: "adjudication-to-example" }, confidence: 0.9 });
    expect(out.manifest.evalHarnessCitation).toBe("datasetVersion=dataset-v2");
    expect(out.manifest.checksum).toMatch(/^[a-z0-9]{16}$/);
    expect(out.examples.every((e) => e.exampleId.startsWith("ex_") && e.dedupeKey.length > 0)).toBe(true);
    const again = buildFeedbackDataset({ datasetVersion: "dataset-v2", corrections: [baseCorrection()], overrides: [override()], adjudications: [out.examples.find((e) => e.sourceType === "adjudication") ? { id: "adj_ok", task: "labelling", storyId: "st_2", clusterId: "cl_2", inputText: "Headline", originalLabel: "left", correctedLabel: "centre-left", adjudicatedAt: "2026-12-28T11:00:00.000Z", reviewer: "reviewer-a", consent: true } : { id: "x", task: "x", correctedLabel: "x", adjudicatedAt: NOW.toISOString(), reviewer: "r", consent: true }], now: NOW });
    expect(again.examples.map((e) => e.exampleId)).toEqual(again.examples.map((e) => e.exampleId));
    expect(out.notes.join(" ")).toContain("Adjudications without explicit consent are rejected");
  });

  it("measures improvement on corrected categories in eval harness metrics", () => {
    const improved = evaluateCorrectionImprovement({
      baselineLabels: { a: "unverified", b: "unverified", c: "false" },
      correctedLabels: { a: "supported", b: "unverified", c: "false" },
      predictedLabels: { a: "supported", b: "unverified", c: "false" },
    });
    expect(improved.before).toEqual({ accuracy: 0.6667, correct: 2, total: 3 });
    expect(improved.after).toEqual({ accuracy: 1, correct: 3, total: 3 });
    expect(improved.delta).toBe(0.3333);
    expect(improved.improved).toBe(true);
    expect(improved.categories.supported).toEqual({ before: 0, after: 1, delta: 1 });
    const same = evaluateCorrectionImprovement({ baselineLabels: { a: "x" }, correctedLabels: { a: "x" }, predictedLabels: { a: "x" } });
    expect(same).toMatchObject({ delta: 0, improved: false });
    const empty = evaluateCorrectionImprovement({ baselineLabels: {}, correctedLabels: {}, predictedLabels: {} });
    expect(empty.before).toEqual({ accuracy: 0, correct: 0, total: 0 });
  });
});

describe("Golden labelled dataset programme (PRJ-5713)", () => {
  const fixture = JSON.parse(readFileSync(path.join(root, "fixtures/evals/gold-dataset.json"), "utf8")) as { datasetVersion: string; items: GoldenDatasetItem[]; ratings: GoldenRating[] };

  it("builds a stratified versioned release with all tasks, inter-rater stats and eval citation", () => {
    expect(GOLD_DATASET_VERSION).toBe("gold-dataset-v1");
    const release = buildGoldenDatasetRelease({ datasetVersion: fixture.datasetVersion, items: fixture.items, ratings: fixture.ratings, now: NOW });
    expect(release).toMatchObject({ version: GOLD_DATASET_VERSION, datasetVersion: "gold-dataset-v1", generatedAt: NOW.toISOString(), byTask: { claims: 2, clustering: 2, sentiment: 2, topics: 2, verdicts: 2 } });
    expect(release.gaps.taskMissing).toEqual([]);
    expect(release.gaps.singleRatedItems).toEqual([]);
    expect(release.strata.topics).toEqual(["business", "culture", "health", "politics", "world"]);
    expect(release.strata.difficulties).toEqual(["easy", "hard", "medium"]);
    expect(release.interRater).toMatchObject({ ratedItems: 10, doubleRatedItems: 10, singleRatedItems: 0, percentAgreement: 0.9 });
    expect(release.interRater.cohenKappa).toBeGreaterThan(0.7);
    expect(release.interRater.perTask.sentiment).toMatchObject({ doubleRatedItems: 2, percentAgreement: 0.5 });
    expect(release.interRater.perTask.clustering).toMatchObject({ doubleRatedItems: 2, percentAgreement: 1, cohenKappa: 1 });
    expect(release.manifest).toMatchObject({ checksum: expect.stringMatching(/^[a-z0-9]{16}$/), labellingGuidelinesVersion: "labelling-guidelines-v1", doubleLabelTasks: ["sentiment", "topics", "verdicts"], evalHarnessCitation: "datasetVersion=gold-dataset-v1" });
    expect(release.provenance).toMatchObject({ version: GOLD_DATASET_VERSION, inputs: { items: 10, ratings: 20 } });
    expect(buildGoldenDatasetRelease({ datasetVersion: fixture.datasetVersion, items: fixture.items, ratings: fixture.ratings, now: NOW }).manifest.checksum).toBe(release.manifest.checksum);

    // Missing tasks/single-rated items reported as gaps; unknown items/duplicate rater ratings ignored.
    const subset = buildGoldenDatasetRelease({ items: fixture.items.slice(0, 2), ratings: [...fixture.ratings.slice(0, 2), { itemId: "g_cluster_1", rater: "r_anna", task: "clustering", label: "different_event" }, { itemId: "ghost", rater: "r_x", task: "claims", label: "x" }], now: NOW });
    expect(subset.gaps.taskMissing).toEqual(["claims", "sentiment", "topics", "verdicts"]);
    expect(subset.gaps.singleRatedItems).toEqual(["g_cluster_2"]);
    expect(subset.interRater).toMatchObject({ ratedItems: 1, doubleRatedItems: 1, singleRatedItems: 0, percentAgreement: 1, cohenKappa: 1 });
    expect(computeCohenKappa([])).toBeNull();
    expect(computeCohenKappa([["a", "a"], ["b", "b"]])).toBe(1);
    expect(computeInterRaterStats([], [])).toMatchObject({ ratedItems: 0, percentAgreement: null, cohenKappa: null });
  });
});

describe("Docs/changelog contract for cost + datasets (PRJ-5712, PRJ-5723, PRJ-5713)", () => {
  it("documents accounting, budgets, reconciliation, feedback export and golden dataset programme", () => {
    const costDoc = readFileSync(path.join(root, "docs/ops/AI_COST_ACCOUNTING.md"), "utf8");
    for (const term of ["PRJ-5712", "ai-cost-accounting-v1", "POST /api/v1/admin/ai-cost/events", "GET /api/v1/admin/ai-costs", "POST /api/v1/admin/ai-costs/reconcile", "createAiCostEvent", "buildAiCostDashboard", "reconcileProviderUsage", "costPerRankedStoryUsd", "savedUsd", "degradedFlags", "deterministic_core_ranking", "0035_ai_cost_events", "Limitations"]) expect(costDoc).toContain(term);
    const dsDoc = readFileSync(path.join(root, "docs/ops/FEEDBACK_GOLD_DATASETS.md"), "utf8");
    for (const term of ["PRJ-5723", "PRJ-5713", "feedback-dataset-v1", "gold-dataset-v1", "buildFeedbackDataset", "evaluateCorrectionImprovement", "buildGoldenDatasetRelease", "computeInterRaterStats", "computeCohenKappa", "evalHarnessCitation", "missing_consent", "fixtures/evals/gold-dataset.json", "Limitations"]) expect(dsDoc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5712", "PRJ-5723", "PRJ-5713", "ai-cost-accounting-v1", "feedback-dataset-v1", "gold-dataset-v1", "AI_COST_ACCOUNTING.md", "FEEDBACK_GOLD_DATASETS.md"]) expect(changelog).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0035_ai_cost_events");
  });
});
