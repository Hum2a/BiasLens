import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  COVERAGE_GAP_VERSION,
  DEFAULT_COVERAGE_TARGETS,
  DEFAULT_MIN_STORY_SHARE,
  evaluateCoverageGaps,
  SOURCE_COST_VERSION,
  SOURCE_API_COST_POLICIES,
  SOURCE_COST_DOC,
  evaluateSourceApiCosts,
  SOURCE_REGISTRY_SEED,
} from "@biaslens/shared";
import { createSandbox } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date("2026-12-28T12:30:00.000Z");

const pub = (id: string, region: string, language: string, verticals: string[]) => ({
  id,
  name: `${id} outlet`,
  homepage: `https://${id}.example.test/`,
  ownership: "Independent test publisher",
  ownershipType: "independent",
  region,
  language,
  verticals,
  trustTier: 3,
  attributionText: `Source: ${id}`,
}) as any;
const feed = (id: string, sourceId: string, enabled: boolean, kind = "rss", cadenceMinutes = 15) => ({
  id,
  sourceId,
  kind,
  url: `https://${sourceId}.example.test/feed.xml`,
  enabled,
  cadenceMinutes,
  priority: 2,
  licenceStatus: "metadata-only",
  paywall: false,
  excerptLimit: 280,
  imageRights: "none",
  attributionText: `Source: ${sourceId}`,
  robotsStatus: "allowed",
  region: "GB",
  language: "en",
}) as any;

describe("Source coverage gap report by region, language, vertical and bias spectrum (PRJ-5615)", () => {
  it("computes covered cells, no_publisher/no_enabled_feed/low_story_share gaps and target placeholders", () => {
    const registry = {
      schemaVersion: 1,
      updatedAt: NOW.toISOString(),
      publishers: [
        pub("alpha", "GB", "en", ["politics"]),
        pub("beta", "US", "es", ["business"]),
        pub("gamma", "IN", "hi", ["health"]),
      ],
      feeds: [
        feed("alpha-feed", "alpha", true),
        feed("beta-feed", "beta", false),
        feed("gamma-feed", "gamma", true, "rss", 60),
      ],
    };
    // 22 stories: alpha 21 (95.5%), gamma 1 (4.5% < 5%), beta 0 (disabled feed). All map to centre prior.
    const stories = [
      ...Array.from({ length: 21 }, (_, i) => ({ id: `st_a${i}`, sourceId: "alpha", lifecycle: "active" }) as any),
      { id: "st_g1", sourceId: "gamma", lifecycle: "active" } as any,
      { id: "st_q1", sourceId: "alpha", lifecycle: "quarantined" } as any,
      { id: "st_t1", sourceId: "alpha", lifecycle: "takedown" } as any,
    ];
    const report = evaluateCoverageGaps({ registry, stories, now: NOW });
    expect(report.version).toBe(COVERAGE_GAP_VERSION);
    expect(report.generatedAt).toBe(NOW.toISOString());
    expect(report.policy).toMatchObject({ minStoryShare: DEFAULT_MIN_STORY_SHARE, totalStories: 22, totalPublishers: 3, enabledFeeds: 2 });
    // Every dimension present and target cells merged.
    expect(report.dimensions.region.find((r) => r.key === "GB")).toMatchObject({ publisherCount: 1, enabledFeedCount: 1, storyCount: 21, covered: true });
    expect(report.dimensions.region.find((r) => r.key === "US")).toMatchObject({ publisherCount: 1, enabledFeedCount: 0, storyCount: 0, covered: false });
    expect(report.dimensions.region.find((r) => r.key === "CA")).toMatchObject({ publisherCount: 0, enabledFeedCount: 0, covered: false });
    expect(report.dimensions.language.find((r) => r.key === "ar")).toMatchObject({ publisherCount: 0, covered: false });
    expect(report.dimensions.vertical.find((r) => r.key === "environment")).toMatchObject({ publisherCount: 0, covered: false });
    for (const band of ["left", "centre", "right"]) expect(report.dimensions.bias_spectrum.some((r) => r.key === band)).toBe(true);
    // Reasons
    const gap = (dim: string, key: string) => report.gaps.find((g) => g.dimension === dim && g.key === key);
    expect(gap("region", "CA")?.reason).toBe("no_publisher");
    expect(gap("language", "ar")?.reason).toBe("no_publisher");
    expect(gap("vertical", "environment")?.reason).toBe("no_publisher");
    expect(gap("region", "US")?.reason).toBe("no_enabled_feed");
    expect(gap("language", "es")?.reason).toBe("no_enabled_feed");
    expect(gap("vertical", "health")?.reason).toBe("low_story_share");
    expect(gap("vertical", "health")?.current).toMatchObject({ publisherCount: 1, enabledFeedCount: 1, storyCount: 1 });
    expect(report.summary.noPublisher).toBeGreaterThanOrEqual(3);
    expect(report.summary.noEnabledFeed).toBeGreaterThanOrEqual(2);
    expect(report.summary.lowStoryShare).toBeGreaterThanOrEqual(1);
    expect(report.summary.gapCount).toBe(report.gaps.length);
    expect(report.summary.totalCells).toBeGreaterThanOrEqual(report.summary.coveredCells);
    expect(report.summary.gapCount).toBeLessThanOrEqual(report.summary.totalCells);
    expect(report.summary.coverageRatio).toBeGreaterThan(0);
    expect(report.summary.coverageRatio).toBeLessThanOrEqual(1);
    expect(report.notes.join(" ")).toMatch(/planning signals/);
    expect(report.notes.join(" ")).toMatch(/multi-rater/);
    // Custom targets allow narrowing the universe.
    const narrowed = evaluateCoverageGaps({ registry, stories, now: NOW, targets: { region: ["GB"], language: ["en"], vertical: ["politics"], bias_spectrum: ["centre"] } });
    expect(narrowed.dimensions.region.map((r) => r.key)).toEqual(["GB", "IN", "US"]);
    expect(narrowed.dimensions.language.some((r) => r.key === "ar")).toBe(false);
    // Below 20 stories low_story_share is suppressed even when share is 0.
    const small = evaluateCoverageGaps({ registry, stories: stories.slice(0, 5), now: NOW });
    expect(small.gaps.some((g) => g.reason === "low_story_share")).toBe(false);
    // Unknown source stories surface as an explicit unknown cell.
    const withUnknown = evaluateCoverageGaps({ registry, stories: [...stories, { id: "st_u1", sourceId: "ghost", lifecycle: "active" } as any], now: NOW });
    expect(withUnknown.dimensions.region.find((r) => r.key === "unknown")?.storyCount).toBe(1);
    expect(withUnknown.gaps.find((g) => g.dimension === "region" && g.key === "unknown")?.reason).toBe("no_publisher");
    // Default targets include the documented planning baseline.
    expect(DEFAULT_COVERAGE_TARGETS.region).toContain("CA");
    expect(DEFAULT_COVERAGE_TARGETS.language).toContain("ar");
    expect(DEFAULT_COVERAGE_TARGETS.vertical).toContain("health");
    expect(DEFAULT_COVERAGE_TARGETS.bias_spectrum).toEqual(["left", "centre", "right"]);
  });

  it("exposes the public coverage-gap API and writes the offline report", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const res = await sandbox.req("GET", "/api/v1/sources/coverage-gaps");
    expect(res.status).toBe(200);
    expect(res.json.version).toBe(COVERAGE_GAP_VERSION);
    expect(res.json.endpoint).toBe("GET /api/v1/sources/coverage-gaps");
    expect(res.json.registry.publishers).toBe(SOURCE_REGISTRY_SEED.publishers.length);
    expect(res.json.dimensions.region.length).toBeGreaterThan(0);
    expect(res.json.dimensions.language.length).toBeGreaterThan(0);
    expect(res.json.dimensions.vertical.length).toBeGreaterThan(0);
    expect(res.json.dimensions.bias_spectrum.length).toBeGreaterThanOrEqual(3);
    expect(res.json.gaps.some((g: any) => g.dimension === "bias_spectrum" && g.key === "right" && g.reason === "no_publisher")).toBe(true);
    expect(res.json.gaps.some((g: any) => g.dimension === "language" && g.key === "ar" && g.reason === "no_publisher")).toBe(true);
    expect(res.json.summary.gapCount).toBe(res.json.gaps.length);
    // Invalid minStoryShare falls back to default rather than 400/500.
    const bad = await sandbox.req("GET", "/api/v1/sources/coverage-gaps?minStoryShare=nope");
    expect(bad.status).toBe(200);
    expect(bad.json.policy.minStoryShare).toBe(DEFAULT_MIN_STORY_SHARE);
    const custom = await sandbox.req("GET", "/api/v1/sources/coverage-gaps?minStoryShare=0.25");
    expect(custom.status).toBe(200);
    expect(custom.json.policy.minStoryShare).toBe(0.25);

    // Report script runs offline and committed reports match docs contract.
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/source-report.ts")], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    expect(cli.stdout).toContain("coverage gaps:");
    expect(cli.stdout).toContain("paid spend allowed: false");
    const gapReport = readFileSync(path.join(root, "docs/ops/SOURCE_COVERAGE_GAP_REPORT.md"), "utf8");
    for (const term of ["PRJ-5615", "coverage-gap-v1", "### region", "### language", "### vertical", "### bias_spectrum", "Recommended actions", "no_publisher", "Gaps:"]) expect(gapReport).toContain(term);
    const gapDoc = readFileSync(path.join(root, "docs/ops/SOURCE_COVERAGE_GAPS.md"), "utf8");
    for (const term of ["PRJ-5615", "coverage-gap-v1", "GET /api/v1/sources/coverage-gaps", "minStoryShare", "no_publisher", "no_enabled_feed", "low_story_share", "bias_spectrum", "DEFAULT_COVERAGE_TARGETS", "robots", "metadata-only", "sources:report"]) expect(gapDoc).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["sources:report"]).toContain("scripts/source-report.ts");
  });
});

describe("Per-source/API cost tracking and free-tier budget alerts (PRJ-5610)", () => {
  it("estimates calls from enabled feed cadence, honours overrides and flags 80%/95% thresholds under $0 spend", () => {
    expect(SOURCE_COST_VERSION).toBe("source-cost-v1");
    expect(SOURCE_COST_DOC).toBe("docs/ops/SOURCE_API_COST_TRACKING.md");
    for (const p of Object.values(SOURCE_API_COST_POLICIES)) {
      expect(p.freeTier).toBe(true);
      expect(p.paidSpendAllowed).toBe(false);
      expect(p.costPer1kCallsUsd).toBe(0);
    }
    const registry = {
      schemaVersion: 1,
      updatedAt: NOW.toISOString(),
      publishers: [pub("alpha", "GB", "en", ["politics"]), pub("beta", "GB", "en", ["politics"]), pub("gamma", "GB", "en", ["politics"])],
      feeds: [
        feed("alpha-guardian", "alpha", true, "guardian", 15), // 96 calls/day * 28 days = 2688
        feed("alpha-off", "alpha", false, "guardian", 15),
        feed("beta-gdelt", "beta", true, "gdelt", 60), // 24/day * 28 = 672
        feed("gamma-rss", "gamma", true, "rss", 10), // unlimited free
      ],
    };
    const report = evaluateSourceApiCosts({ registry, now: NOW });
    expect(report.version).toBe(SOURCE_COST_VERSION);
    expect(report.generatedAt).toBe(NOW.toISOString());
    expect(report.daysElapsedInMonth).toBe(28);
    expect(report.policy).toEqual({ paidSpendAllowed: false, warnRatio: 0.8, criticalRatio: 0.95, budgetUsd: 0 });
    const alpha = report.rows.find((r) => r.sourceId === "alpha")!;
    expect(alpha).toMatchObject({ api: "guardian-content-api", feeds: 2, enabledFeeds: 1, estimatedCallsThisMonth: 2688, freeTier: true, paidSpendAllowed: false, status: "ok" });
    expect(alpha.monthlyQuotaCalls).toBe(150000);
    expect(alpha.projectedMonthlyCostUsd).toBe(0);
    const beta = report.rows.find((r) => r.sourceId === "beta")!;
    expect(beta).toMatchObject({ api: "gdelt-doc-2", estimatedCallsThisMonth: 672 });
    const gamma = report.rows.find((r) => r.sourceId === "gamma")!;
    expect(gamma).toMatchObject({ api: "public-rss", status: "unlimited_free", monthlyQuotaCalls: null, quotaRatio: null });
    expect(report.summary).toMatchObject({ sources: 3, apis: 3, estimatedCallsThisMonth: 2688 + 672 + 4032, projectedMonthlyCostUsd: 0, warnings: 0, criticals: 0, paidSpendAllowed: false });
    expect(report.note).toMatch(/free tier|paid upgrade/i);

    // Observed calls overrides trigger warning and critical; never allows paid spend.
    const warn = evaluateSourceApiCosts({ registry, now: NOW, callsBySource: { alpha: 120000, beta: 75000 } });
    expect(warn.rows.find((r) => r.sourceId === "alpha")?.status).toBe("warning");
    expect(warn.rows.find((r) => r.sourceId === "beta")?.status).toBe("critical");
    expect(warn.alerts.map((a) => `${a.code}:${a.sourceId}`)).toEqual(expect.arrayContaining(["budget_warning_80:alpha", "budget_critical_95:beta"]));
    expect(warn.alerts.find((a) => a.code === "budget_warning_80")?.action).toMatch(/paid/i);
    expect(warn.summary.warnings).toBe(1);
    expect(warn.summary.criticals).toBe(1);
    expect(warn.rows.every((r) => r.projectedMonthlyCostUsd === 0 && r.paidSpendAllowed === false)).toBe(true);

    // Env quota override lowers a free quota; warning/critical thresholds use it.
    const withEnv = evaluateSourceApiCosts({ registry, now: NOW, env: { SOURCE_MONTHLY_QUOTA_GUARDIAN_CONTENT_API: "3000" } });
    expect(withEnv.rows.find((r) => r.sourceId === "alpha")).toMatchObject({ monthlyQuotaCalls: 3000, status: "warning" });
    const envCritical = evaluateSourceApiCosts({ registry, now: NOW, env: { SOURCE_MONTHLY_QUOTA_GUARDIAN_CONTENT_API: "2800" } });
    expect(envCritical.rows.find((r) => r.sourceId === "alpha")?.status).toBe("critical");
    // Edge: zero/negative or non-numeric override ignored; calls override non-finite ignored.
    const ignored = evaluateSourceApiCosts({ registry, now: NOW, env: { SOURCE_MONTHLY_QUOTA_GUARDIAN_CONTENT_API: "0" }, callsBySource: { alpha: Number.NaN } });
    expect(ignored.rows.find((r) => r.sourceId === "alpha")?.monthlyQuotaCalls).toBe(150000);
    expect(ignored.rows.find((r) => r.sourceId === "alpha")?.estimatedCallsThisMonth).toBe(2688);
  });

  it("exposes admin-only source cost endpoint with overrides, auth and docs contract", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    expect((await sandbox.req("GET", "/api/v1/admin/cost/sources")).status).toBe(401);
    expect((await sandbox.req("GET", "/api/v1/admin/cost/sources", { key: sandbox.keys.reader })).status).toBe(403);
    const res = await sandbox.req("GET", "/api/v1/admin/cost/sources", { key: sandbox.keys.admin });
    expect(res.status).toBe(200);
    expect(res.json.version).toBe(SOURCE_COST_VERSION);
    expect(res.json.endpoint).toBe("GET /api/v1/admin/cost/sources");
    expect(res.json.policyDoc).toBe(SOURCE_COST_DOC);
    expect(res.json.policy).toMatchObject({ paidSpendAllowed: false, budgetUsd: 0 });
    expect(res.json.rows.some((r: any) => r.api === "guardian-content-api" && r.sourceId === "the-guardian")).toBe(true);
    expect(res.json.rows.some((r: any) => r.api === "gdelt-doc-2" && r.sourceId === "gdelt")).toBe(true);
    expect(res.json.summary.projectedMonthlyCostUsd).toBe(0);
    expect(res.json.summary.paidSpendAllowed).toBe(false);
    // Calls override JSON via query triggers alert; invalid JSON -> 400.
    const calls = encodeURIComponent(JSON.stringify({ "the-guardian": 150000 }));
    const critical = await sandbox.req("GET", `/api/v1/admin/cost/sources?calls=${calls}`, { key: sandbox.keys.admin });
    expect(critical.status).toBe(200);
    expect(critical.json.alerts.some((a: any) => a.code === "budget_critical_95" && a.sourceId === "the-guardian")).toBe(true);
    const invalid = await sandbox.req("GET", "/api/v1/admin/cost/sources?calls=not-json", { key: sandbox.keys.admin });
    expect(invalid.status).toBe(400);
    expect(invalid.json.code).toBe("VALIDATION_ERROR");
    // Non-object JSON also treated as invalid schema (no calls).
    const invalidObj = await sandbox.req("GET", `/api/v1/admin/cost/sources?calls=${encodeURIComponent("[1,2]")}`, { key: sandbox.keys.admin });
    expect(invalidObj.status).toBe(200);
    expect(invalidObj.json.alerts.some((a: any) => a.code === "budget_critical_95")).toBe(false);
    // Env override in sandbox applies to endpoint.
    const envSandbox = await createSandbox({ now: () => NOW, env: { SOURCE_MONTHLY_QUOTA_GUARDIAN_CONTENT_API: "1000" } });
    const envRes = await envSandbox.req("GET", "/api/v1/admin/cost/sources", { key: envSandbox.keys.admin });
    expect(envRes.status).toBe(200);
    expect(envRes.json.rows.find((r: any) => r.sourceId === "the-guardian")?.monthlyQuotaCalls).toBe(1000);
    expect(envRes.json.alerts.some((a: any) => a.code === "budget_critical_95" && a.sourceId === "the-guardian")).toBe(true);

    const costReport = readFileSync(path.join(root, "docs/ops/SOURCE_API_COST_REPORT.md"), "utf8");
    for (const term of ["PRJ-5610", "source-cost-v1", "paid spend allowed = **false**", "budget $0", "Per-source budgets", "80%", "95%", "unlimited free", "Budget alerts", "GET /api/v1/admin/cost/sources"]) expect(costReport).toContain(term);
    const costDoc = readFileSync(path.join(root, "docs/ops/SOURCE_API_COST_TRACKING.md"), "utf8");
    for (const term of ["PRJ-5610", "source-cost-v1", "GET /api/v1/admin/cost/sources", "SOURCE_MONTHLY_QUOTA_", "budget_warning_80", "budget_critical_95", "paidSpendAllowed: false", "$0", "sources:report", "known gaps"]) expect(costDoc.toLowerCase()).toContain(term.toLowerCase());
    const guardrails = readFileSync(path.join(root, "docs/ops/COST_GUARDRAILS.md"), "utf8");
    expect(guardrails).toContain("PRJ-5610");
  });
});
