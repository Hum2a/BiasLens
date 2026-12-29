import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  TRANSLATION_VERSION,
  TRANSLATION_ROUTING_VERSION,
  TRANSLATION_QUALITY_VERSION,
  TRANSLATION_SPEND_VERSION,
  TRANSLATION_GLOSSARY_VERSION,
  DEFAULT_TRANSLATION_PROVIDERS,
  DEFAULT_TRANSLATION_GLOSSARY,
  glossaryVersion,
  resolveTranslationUnits,
  resolveTranslationRoutingPolicy,
  selectTranslationRoute,
  computeTranslationCacheKey,
  createTranslationCache,
  checkTranslationConsistency,
  buildLanguageQualityReport,
  createTranslationSpendLedger,
  runTranslationTask,
  buildTranslationSpendDashboard,
  pairKey,
  type TranslationProviderPolicy,
  type TranslationQualityCheck,
  SUMMARISATION_EVAL_VERSION,
  SUMMARY_EVAL_DEFAULT_THRESHOLDS,
  runSummaryAutoChecks,
  evaluateSummarisation,
  type SummaryEvalCase,
  type SummaryBaseline,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

const paidProvider: TranslationProviderPolicy = {
  providerId: "paid-mt-v1",
  provider: "example-mt",
  model: "mt-large-v1",
  promptVersion: "mt-prompt-v1",
  qualityScore: 0.93,
  costPer1kCharsUsd: 1,
  maxCharsPerRequest: 1000,
  latencyMs: 40,
  supportedPairs: ["es->en"],
  enabled: true,
};

describe("Translation routing, cache, cost control and quality checks (PRJ-5695, PRJ-5696, PRJ-5698)", () => {
  it("translates headline+summary by default, body only on demand, preserving originals and provenance", async () => {
    expect(TRANSLATION_VERSION).toBe("translation-v1");
    expect(TRANSLATION_ROUTING_VERSION).toBe("translation-routing-v1");
    expect(TRANSLATION_QUALITY_VERSION).toBe("translation-quality-v1");
    expect(TRANSLATION_SPEND_VERSION).toBe("translation-spend-v1");
    expect(TRANSLATION_GLOSSARY_VERSION).toBe("translation-glossary-v1");
    expect(DEFAULT_TRANSLATION_PROVIDERS[0]).toMatchObject({ provider: "deterministic-core", costPer1kCharsUsd: 0, enabled: true });
    expect(DEFAULT_TRANSLATION_GLOSSARY.some((g) => g.source === "Example River Authority")).toBe(true);
    expect(glossaryVersion()).toMatch(/^translation-glossary-v1:[a-z0-9]{8}$/);
    expect(resolveTranslationUnits({ headline: "H", summary: "S", body: "B" })).toEqual([{ kind: "headline", text: "H" }, { kind: "summary", text: "S" }]);
    expect(resolveTranslationUnits({ headline: "H", summary: "S", body: "B" }, "body_on_demand")).toHaveLength(3);
    expect(resolveTranslationRoutingPolicy({})).toMatchObject({ version: TRANSLATION_ROUTING_VERSION, defaultMode: "headline_summary", bodyPolicy: "body_on_demand", paidProvidersAllowed: false, monthlyCapUsd: 0, degradeMode: "headline_only" });
    expect(resolveTranslationRoutingPolicy({ AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "5" }, [paidProvider])).toMatchObject({ paidProvidersAllowed: true, monthlyCapUsd: 5 });

    const cache = createTranslationCache();
    const ledger = createTranslationSpendLedger(NOW);
    let calls = 0;
    const text = "El consejo aprobó el plan del río Example River Authority el 12 de marzo de 2026.";
    const translated = "The council approved the Example River Authority river plan on 12 March 2026.";
    const out = await runTranslationTask({
      unitId: "u1",
      kind: "headline",
      sourceLang: "es",
      targetLang: "en",
      text,
      cache,
      ledger,
      env: { AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "1", TRANSLATION_MONTHLY_CAP_USD: "1" },
      providers: [paidProvider],
      now: NOW,
      execute: () => { calls++; return { translatedText: translated, confidence: 0.9 }; },
    });
    expect(out.status).toBe("translated");
    expect(out.record).toMatchObject({ version: TRANSLATION_VERSION, unitId: "u1", kind: "headline", originalText: text, translatedText: translated, providerId: "paid-mt-v1", provider: "example-mt", model: "mt-large-v1", promptVersion: "mt-prompt-v1", glossaryVersion: glossaryVersion(), provenance: { version: TRANSLATION_VERSION, confidence: 0.9, timestamp: NOW.toISOString() } });
    expect(out.record!.quality.ok).toBe(true);
    expect(out.record!.quality.checks.numbers).toBe(true);
    expect(out.record!.quality.checks.entities).toBe(true);
    expect(out.estimatedCostUsd).toBeGreaterThan(0);
    expect(calls).toBe(1);
    // Repeat identical unit hits cache: no executor call, saves the provider cost.
    const hit = await runTranslationTask({ unitId: "u2", kind: "headline", sourceLang: "es", targetLang: "en", text, cache, ledger, env: { AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "1", TRANSLATION_MONTHLY_CAP_USD: "1" }, providers: [paidProvider], now: NOW, execute: () => { calls++; return { translatedText: "changed" }; } });
    expect(hit).toMatchObject({ status: "cache_hit", cacheHit: true, degraded: false, savedUsd: out.estimatedCostUsd });
    expect(hit.record?.translatedText).toBe(translated);
    expect(calls).toBe(1);
    expect(hit.spend.byPair["es->en"]).toMatchObject({ calls: 1, cacheHits: 1, savedUsd: out.estimatedCostUsd });
    expect(buildTranslationSpendDashboard({ ledger: hit.spend, env: { AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "1" }, now: NOW })).toMatchObject({
      version: TRANSLATION_SPEND_VERSION,
      totals: { calls: 1, cacheHits: 1, savedUsd: out.estimatedCostUsd },
      byLanguage: [{ pair: "es->en", calls: 1, cacheHits: 1, usd: out.estimatedCostUsd, savedUsd: out.estimatedCostUsd, capUsd: 1, capBreached: false }],
      alerts: [{ code: "translation_cache_savings", severity: "info" }],
    });

    // Body is skipped unless on-demand.
    const bodySkip = await runTranslationTask({ unitId: "b1", kind: "body", sourceLang: "es", targetLang: "en", text: "Cuerpo", mode: "headline_summary", execute: () => ({ translatedText: "Body" }) });
    expect(bodySkip).toMatchObject({ status: "skipped", reason: "body_on_demand_required", record: null });
    const bodyOk = await runTranslationTask({ unitId: "b2", kind: "body", sourceLang: "fr", targetLang: "en", text: "Le conseil a approuvé le plan Example River Authority.", mode: "body_on_demand", now: NOW, execute: () => ({ translatedText: "The council approved the Example River Authority plan." }) });
    expect(bodyOk.status).toBe("translated");
    expect(bodyOk.record?.kind).toBe("body");

    // Empty text / no provider failures.
    expect((await runTranslationTask({ unitId: "e", sourceLang: "es", targetLang: "en", text: "  ", execute: () => ({ translatedText: "x" }) })).status).toBe("failed");
    expect((await runTranslationTask({ unitId: "u", sourceLang: "ja", targetLang: "en", text: "テスト", execute: () => ({ translatedText: "x" }) })).status).toBe("failed");
    expect((await runTranslationTask({ unitId: "f", sourceLang: "de", targetLang: "en", text: "Text", execute: () => ({ translatedText: "" }) })).status).toBe("failed");
  });

  it("routes by language pair quality/cost and degrades to headline-only on cap breach", async () => {
    const free: TranslationProviderPolicy = { ...DEFAULT_TRANSLATION_PROVIDERS[0], providerId: "free-es", supportedPairs: ["es->en"] };
    const disabled: TranslationProviderPolicy = { ...paidProvider, providerId: "disabled-paid", enabled: false };
    const highQuality: TranslationProviderPolicy = { ...paidProvider, providerId: "premium-mt", costPer1kCharsUsd: 2, qualityScore: 0.99, supportedPairs: ["es->en"] };
    expect(pairKey("ES", "En")).toBe("es->en");
    const route = selectTranslationRoute({ sourceLang: "es", targetLang: "en", charCount: 50, providers: [paidProvider, free, disabled] });
    expect(route.selected?.providerId).toBe("free-es"); // cheaper first
    const route2 = selectTranslationRoute({ sourceLang: "es", targetLang: "en", charCount: 50, providers: [paidProvider, highQuality, disabled] });
    expect(route2.candidates.map((c) => c.providerId)).toEqual(["paid-mt-v1", "premium-mt"]);
    expect(route2.selected?.providerId).toBe("paid-mt-v1");
    expect(selectTranslationRoute({ sourceLang: "ja", targetLang: "en", charCount: 50, providers: [paidProvider] }).selected).toBeNull();
    expect(selectTranslationRoute({ sourceLang: "es", targetLang: "en", charCount: 5000, providers: [paidProvider] }).selected).toBeNull();
    expect(computeTranslationCacheKey({ text: "hola", sourceLang: "es", targetLang: "en", providerId: "paid-mt-v1", model: "mt-large-v1", promptVersion: "mt-prompt-v1" })).toMatch(/^tr_[a-z0-9]{16}$/);

    // $0 policy + paid provider => cap breach => headline-only degradation, no executor call.
    let calls = 0;
    const ledger = createTranslationSpendLedger(NOW);
    const degraded = await runTranslationTask({ unitId: "cap1", sourceLang: "es", targetLang: "en", text: "El consejo aprobó el plan.", providers: [paidProvider], ledger, env: {}, now: NOW, execute: () => { calls++; return { translatedText: "The council approved the plan." }; } });
    expect(degraded).toMatchObject({ status: "degraded", degraded: true, record: null, mode: "headline_summary", degradedFlags: ["translation_cap_breached:es->en", "degrade:headline_only"], reason: "monthly_cap_breached" });
    expect(calls).toBe(0);
    expect(ledger.byPair["es->en"].usd).toBe(0);
    // Per-pair cap override breach after partial spend; dashboard flags cap breach.
    const small = await runTranslationTask({ unitId: "cap2", sourceLang: "es", targetLang: "en", text: "El consejo aprobó el plan.", providers: [paidProvider], ledger, env: { TRANSLATION_MONTHLY_CAP_USD_ES_EN: "0.001" }, now: NOW, execute: () => { calls++; return { translatedText: "The council approved the plan." }; } });
    expect(small.status).toBe("degraded");
    const dash = buildTranslationSpendDashboard({ ledger: { version: "translation-spend-v1", month: "2026-12", byPair: { "es->en": { calls: 1, cacheHits: 0, chars: 100, usd: 0.2, savedUsd: 0 } }, byProvider: {} }, env: { TRANSLATION_MONTHLY_CAP_USD_ES_EN: "0.1" }, now: NOW });
    expect(dash.byLanguage[0]).toMatchObject({ pair: "es->en", capUsd: 0.1, capBreached: true });
    expect(dash.alerts.some((a) => a.code === "translation_cap_breach" && a.pair === "es->en")).toBe(true);
    expect(calls).toBe(0);
  });

  it("catches seeded number/name/quote/negation errors and gates language ranking on quality report", () => {
    const original = 'The council said "we will spend 100 million" on 12 March for Example River Authority and the NHS is not closing.';
    const good = checkTranslationConsistency({ original, translated: 'El consejo dijo "we will spend 100 million" el 12 de marzo para Example River Authority y NHS no cierra.', sourceLang: "en", targetLang: "es" });
    expect(good.ok).toBe(true);
    expect(good.issues).toEqual([]);
    expect(good.checks).toMatchObject({ numbers: true, entities: true, quotes: true, negation: true });
    expect(good.checks.glossaryTermsUsed).toBeGreaterThanOrEqual(2);
    expect(good.confidence).toBe(1);
    const bad = checkTranslationConsistency({ original, translated: 'El consejo dijo "we will spend" el 12 de marzo para Example River Authority.', sourceLang: "en", targetLang: "es" });
    expect(bad.ok).toBe(false);
    expect(bad.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["missing_number", "missing_entity", "quote_mismatch", "negation_mismatch"]));
    expect(bad.checks.numbers).toBe(false);
    const invented = checkTranslationConsistency({ original: "The council approved 3 plans.", translated: "El consejo aprobó 4 planes.", sourceLang: "en", targetLang: "es" });
    expect(invented.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["missing_number", "invented_number"]));
    expect(invented.checks.numbers).toBe(false);

    const checks: TranslationQualityCheck[] = [good, bad];
    const blocked = buildLanguageQualityReport({ targetLang: "es", sourceLang: "en", checks, humanReviewSamples: 2, now: NOW });
    expect(blocked).toMatchObject({ version: TRANSLATION_QUALITY_VERSION, languagePair: "en->es", translationsChecked: 2, passed: 1, passRate: 0.5, rankingEnabled: false, humanReview: { sampled: 2, required: 5, complete: false } });
    expect(blocked.blockers).toEqual(expect.arrayContaining(["pass_rate_below_0.95", "human_review_samples_incomplete"]));
    expect(blocked.issuesByCode.missing_number).toBeGreaterThanOrEqual(1);
    const enabled = buildLanguageQualityReport({ targetLang: "es", sourceLang: "en", checks: [good, good], humanReviewSamples: 5, now: NOW });
    expect(enabled).toMatchObject({ passRate: 1, rankingEnabled: true, blockers: [], humanReview: { sampled: 5, required: 5, complete: true } });
    expect(buildLanguageQualityReport({ targetLang: "es", checks: [], now: NOW }).blockers).toContain("no_checked_translations");
  });

  it("exposes translation policy/glossary/quality gates over API", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const res = await sandbox.req("GET", "/api/v1/translation/policy");
    expect(res.status).toBe(200);
    const etag = res.headers.get("etag");
    expect(etag).toBeTruthy();
    expect(res.json).toMatchObject({
      version: TRANSLATION_ROUTING_VERSION,
      defaultMode: "headline_summary",
      bodyPolicy: "body_on_demand",
      defaultUnits: ["headline", "summary"],
      paidProvidersAllowed: false,
      monthlyCapUsd: 0,
      degradeMode: "headline_only",
      qualityGates: { minPassRate: 0.95, minHumanReviews: 5, enableRankingOnlyAfterQualityReport: true },
      checks: ["numbers", "named_entities_glossary", "quotes", "negation"],
    });
    expect(res.json.providers[0]).toMatchObject({ providerId: "deterministic-glossary-v1", costPer1kCharsUsd: 0, enabled: true });
    expect(res.json.glossary.some((g: any) => g.source === "Example River Authority")).toBe(true);
    expect(res.json.glossaryVersion).toMatch(/^translation-glossary-v1:/);
    expect((await sandbox.req("GET", "/api/v1/translation/policy", { headers: { "If-None-Match": String(etag) } })).status).toBe(304);
  });
});

describe("Summarisation evaluation (PRJ-5650)", () => {
  const fixture = JSON.parse(readFileSync(path.join(root, "fixtures/evals/summary-eval.json"), "utf8")) as { version: string; cases: SummaryEvalCase[] };

  it("computes human+automatic metrics, cost per 1k summaries, invented-number and entity failures", () => {
    expect(SUMMARISATION_EVAL_VERSION).toBe("summary-eval-v1");
    expect(SUMMARY_EVAL_DEFAULT_THRESHOLDS).toEqual({ faithfulness: 0.95, neutrality: 0.9, coverage: 0.8, readability: 0.75 });
    const autoOk = runSummaryAutoChecks({ sourceHeadline: "Council approves river plan for 2026", sourceExcerpt: "The council approved the river plan on 12 March.", summary: "The council approved the river plan on 12 March." });
    expect(autoOk).toMatchObject({ numbersSupported: true, entitiesSupported: true, inventedNumbers: [], unsupportedEntities: [], loadedWords: [] });
    expect(autoOk.faithfulness).toBe(1);
    const autoBad = runSummaryAutoChecks({ sourceHeadline: "Council approves river plan for 2026", sourceExcerpt: "The council approved the river plan on 12 March.", summary: "Shocking! Council approves 999 plan, says Mayor Jane Doe." });
    expect(autoBad.numbersSupported).toBe(false);
    expect(autoBad.inventedNumbers).toEqual(["999"]);
    expect(autoBad.entitiesSupported).toBe(false);
    expect(autoBad.unsupportedEntities.length).toBeGreaterThanOrEqual(1);
    expect(autoBad.loadedWords).toContain("shocking");
    expect(autoBad.neutrality).toBeLessThan(1);

    const report = evaluateSummarisation({ cases: fixture.cases, datasetVersion: fixture.version, now: NOW });
    expect(report).toMatchObject({ version: SUMMARISATION_EVAL_VERSION, generatedAt: NOW.toISOString(), dataset: { version: fixture.version, cases: 3 }, promptVersion: "summary-template-v1", modelVersion: "extractive-summary-v1" });
    expect(report.gate).toMatchObject({ passed: true, blocked: false, failures: [], baselineCompared: false });
    for (const m of ["faithfulness", "neutrality", "coverage", "readability"] as const) expect(report.metrics[m]).toBeGreaterThanOrEqual(report.thresholds[m]);
    expect(report.metrics.cost).toMatchObject({ totalUsd: 0, costPer1kSummariesUsd: 0, summaries: 3 });
    expect(report.metrics.cost.avgLatencyMs).toBeGreaterThan(0);
    expect(report.metrics.cost.p95LatencyMs).toBeGreaterThan(0);
    expect(report.provenance.rule).toContain("cost per 1k summaries");
    expect(report.notes.join(" ")).toContain("Prompt/model changes are gated");

    // Seeded invented number/entity case fails hard even with high human scores.
    const inventedCase: SummaryEvalCase = { ...fixture.cases[0], id: "sum_invented", summary: "The council approved 999 plan for Mayor Jane Doe." };
    const badReport = evaluateSummarisation({ cases: [inventedCase], datasetVersion: "test", now: NOW });
    expect(badReport.gate.passed).toBe(false);
    expect(badReport.gate.failures.map((f) => f.code)).toEqual(expect.arrayContaining(["invented_number", "unsupported_entity"]));
    expect(badReport.gate.failures.some((f) => f.code === "threshold")).toBe(true);
    // Evaluated rollouts where rollout baseline also fails.
    const base: SummaryBaseline = { version: SUMMARISATION_EVAL_VERSION, promptVersion: "summary-template-v1", modelVersion: "extractive-summary-v1", metrics: { faithfulness: 0.99, neutrality: 0.99, coverage: 0.99, readability: 0.99, costPer1kSummariesUsd: 0, avgLatencyMs: 10 } };
    const reg = evaluateSummarisation({ cases: fixture.cases, baseline: base, datasetVersion: fixture.version, now: NOW });
    expect(reg.gate.baselineCompared).toBe(true);
    expect(reg.gate.passed).toBe(false);
    expect(reg.gate.failures.some((f) => f.code === "regression")).toBe(true);
    expect(evaluateSummarisation({ cases: [], now: NOW }).gate.failures[0].code).toBe("missing_dataset");
    // Summarisation helper does not affect eval baseline/regressions in existing harness.
  });

  it("runs CLI report/baseline and seeded regression fails with existing baseline", () => {
    const baseline = JSON.parse(readFileSync(path.join(root, "fixtures/evals/summary-eval-baseline.json"), "utf8")) as SummaryBaseline;
    expect(baseline.metrics.faithfulness).toBeGreaterThanOrEqual(0.95);
    expect(baseline.metrics.costPer1kSummariesUsd).toBe(0);
    const pass = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/summary-eval.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(pass.status, pass.stderr).toBe(0);
    const parsed = JSON.parse(pass.stdout);
    expect(parsed.gate).toMatchObject({ passed: true, baselineCompared: true, failures: [] });
    const fail = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/summary-eval.ts"), "--json", "--simulate-regression"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(fail.status).toBe(1);
    const failed = JSON.parse(fail.stdout);
    expect(failed.gate.passed).toBe(false);
    expect(failed.gate.failures.map((f: any) => f.code)).toEqual(expect.arrayContaining(["threshold", "regression", "invented_number", "unsupported_entity"]));
    const report = readFileSync(path.join(root, "docs/ops/SUMMARY_EVAL_REPORT.md"), "utf8");
    for (const term of ["PRJ-5650", "summary-eval-v1", "summary-eval-dataset-v1", "PASS", "faithfulness", "neutrality", "coverage", "readability", "cost per 1k summaries", "p95", "Gate failures"]) expect(report.toLowerCase()).toContain(term.toLowerCase());
    const email = readFileSync(path.join(root, "docs/ops/SUMMARISATION_EVALUATION.md"), "utf8");
    for (const term of ["PRJ-5650", "summary-eval-v1", "runSummaryAutoChecks", "evaluateSummarisation", "faithfulness", "neutrality", "coverage", "readability", "costPer1kSummariesUsd", "maxRegression", "invented_number", "unsupported_entity", "simulate-regression", "Limitations"]) expect(email).toContain(term);
    const transDoc = readFileSync(path.join(root, "docs/ops/TRANSLATION_ROUTING_QUALITY.md"), "utf8");
    for (const term of ["PRJ-5695", "PRJ-5696", "PRJ-5698", "translation-v1", "translation-routing-v1", "translation-quality-v1", "translation-spend-v1", "GET /api/v1/translation/policy", "resolveTranslationUnits", "runTranslationTask", "checkTranslationConsistency", "buildLanguageQualityReport", "buildTranslationSpendDashboard", "headline_only", "missing_number", "invented_number", "missing_entity", "quote_mismatch", "negation_mismatch", "Limitations"]) expect(transDoc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5650", "PRJ-5695", "PRJ-5696", "PRJ-5698", "translation-v1", "summary-eval-v1", "eval:summaries", "SUMMARY_EVAL_REPORT.md", "TRANSLATION_ROUTING_QUALITY.md", "SUMMARISATION_EVALUATION.md"]) expect(changelog).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["eval:summaries"]).toContain("scripts/summary-eval.ts");
  });
});
