import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  BACKFILL_POLICY_VERSION,
  BACKFILL_LICENCE_RULES,
  DEFAULT_BACKFILL_MAX_ITEMS_PER_RUN,
  resolveBackfillPolicy,
  planFeedBackfill,
  planRegistryBackfill,
  SOURCE_REGISTRY_SEED,
  type Feed,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);
const baseFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-top-rss")!;
const mkFeed = (patch: Partial<Feed>): Feed => ({ ...baseFeed, ...patch });

describe("Historical backfill strategy and per-licence import limits (PRJ-5605)", () => {
  it("resolves policy defaults/env and enforces licence, lookback, expiry, paywall, robots and cap rules", () => {
    expect(BACKFILL_POLICY_VERSION).toBe("backfill-policy-v1");
    const defaults = resolveBackfillPolicy({});
    expect(defaults).toMatchObject({ version: BACKFILL_POLICY_VERSION, enabled: true, globalMaxLookbackDays: null, globalMaxItemsPerRun: DEFAULT_BACKFILL_MAX_ITEMS_PER_RUN });
    expect(defaults.rules.open_feed).toMatchObject({ historicalImportAllowed: true, maxLookbackDays: 90, maxItemsPerFeed: 500, maxItemsPerRun: 1000, requiresWrittenLicence: false });
    expect(defaults.rules.api_free).toMatchObject({ historicalImportAllowed: true, maxLookbackDays: 30, maxItemsPerFeed: 300 });
    expect(defaults.rules.api_key_free_tier.maxLookbackDays).toBe(30);
    expect(defaults.rules.licensed).toMatchObject({ historicalImportAllowed: true, maxLookbackDays: 365, maxItemsPerFeed: 2000, requiresWrittenLicence: true });
    for (const denied of ["metadata_only", "licensed_wire", "unknown"] as const) {
      expect(BACKFILL_LICENCE_RULES[denied].historicalImportAllowed).toBe(false);
      expect(BACKFILL_LICENCE_RULES[denied].maxLookbackDays).toBe(0);
      expect(BACKFILL_LICENCE_RULES[denied].maxItemsPerFeed).toBe(0);
    }
    expect(resolveBackfillPolicy({ BACKFILL_ENABLED: "false", BACKFILL_MAX_LOOKBACK_DAYS: "7", BACKFILL_MAX_ITEMS_PER_RUN: "50" })).toMatchObject({ enabled: false, globalMaxLookbackDays: 7, globalMaxItemsPerRun: 50 });
    expect(resolveBackfillPolicy({ BACKFILL_MAX_LOOKBACK_DAYS: "", BACKFILL_MAX_ITEMS_PER_RUN: "" })).toMatchObject({ globalMaxLookbackDays: null, globalMaxItemsPerRun: DEFAULT_BACKFILL_MAX_ITEMS_PER_RUN });
    expect(resolveBackfillPolicy({ BACKFILL_MAX_LOOKBACK_DAYS: "99999", BACKFILL_MAX_ITEMS_PER_RUN: "999999" })).toMatchObject({ globalMaxLookbackDays: 3650, globalMaxItemsPerRun: 50000 });

    // Open feed default window: 90 days back from now, allowed.
    const open = planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", enabled: true, robotsStatus: "checked", paywall: false }), now: NOW });
    expect(open).toMatchObject({ allowed: true, licenceStatus: "open_feed", maxLookbackDays: 90, maxItemsPerFeed: 500, maxItems: 500, effectiveTo: NOW.toISOString(), effectiveWindowDays: 90, metadataOnly: false, requiresWrittenLicence: false });
    expect(open.effectiveFrom).toBe("2026-09-29T12:30:00.000Z");
    // Out-of-range requestedFrom clamped to lookback.
    const clamped = planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", robotsStatus: "checked" }), now: NOW, from: "2026-01-01T00:00:00.000Z", to: "2026-12-28T12:30:00.000Z" });
    expect(clamped).toMatchObject({ allowed: true, effectiveFrom: "2026-09-29T12:30:00.000Z", effectiveTo: "2026-12-28T12:30:00.000Z", effectiveWindowDays: 90 });
    expect(clamped.reasons).toContain("lookback_clamped_to_licence_limit");
    // Requested window inside lookback and future `to` clamp to now.
    const inside = planFeedBackfill({ feed: mkFeed({ licenceStatus: "api_free", robotsStatus: "api", paywall: false }), now: NOW, from: "2026-12-20T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z", requestedItems: 9999 });
    expect(inside).toMatchObject({ allowed: true, maxLookbackDays: 30, effectiveFrom: "2026-12-20T00:00:00.000Z", effectiveTo: NOW.toISOString(), maxItems: 300 });
    expect(inside.effectiveWindowDays).toBeCloseTo(8.52, 1);
    expect(planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", robotsStatus: "checked" }), now: NOW, requestedItems: 42 }).maxItems).toBe(42);
    expect(planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", robotsStatus: "checked" }), now: NOW, requestedItems: 0 }).maxItems).toBe(0);

    // Denied licences.
    for (const denied of ["metadata_only", "licensed_wire", "unknown"] as const) {
      const p = planFeedBackfill({ feed: mkFeed({ licenceStatus: denied, robotsStatus: "checked" }), now: NOW });
      expect(p.allowed).toBe(false);
      expect(p.maxItems).toBe(0);
      expect(p.effectiveFrom).toBeNull();
      expect(p.reasons).toContain(`licence_not_allowed:${denied}`);
      if (denied === "licensed_wire") expect(p.reasons).toContain("written_licence_check_missing");
      expect(p.metadataOnly).toBe(denied === "metadata_only" || denied === "licensed_wire");
    }
    // Licensed requires check + expiry, and rejects expired licence.
    const licensed = mkFeed({ licenceStatus: "licensed", robotsStatus: "checked", licenceCheckedAt: "2026-12-01T00:00:00.000Z", licenceExpiresAt: "2027-12-01T00:00:00.000Z" });
    expect(planFeedBackfill({ feed: licensed, now: NOW })).toMatchObject({ allowed: true, maxLookbackDays: 365, maxItemsPerFeed: 2000, requiresWrittenLicence: true });
    expect(planFeedBackfill({ feed: { ...licensed, licenceCheckedAt: undefined }, now: NOW }).reasons).toContain("written_licence_check_missing");
    expect(planFeedBackfill({ feed: { ...licensed, licenceExpiresAt: undefined }, now: NOW }).reasons).toContain("written_licence_expiry_missing");
    expect(planFeedBackfill({ feed: { ...licensed, licenceExpiresAt: "2026-12-01T00:00:00.000Z" }, now: NOW }).reasons).toContain("licence_expired");
    // Paywall non-licensed denied; robots pending/disallowed denied; disabled denied.
    expect(planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", paywall: true, robotsStatus: "checked" }), now: NOW }).reasons).toContain("paywall_no_historical_backfill");
    expect(planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", robotsStatus: "pending" }), now: NOW }).reasons).toContain("robots_not_approved:pending");
    expect(planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", robotsStatus: "disallowed" }), now: NOW }).reasons).toContain("robots_not_approved:disallowed");
    const disabled = planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", robotsStatus: "checked", enabled: false }), now: NOW });
    expect(disabled.allowed).toBe(false);
    expect(disabled.reasons).toContain("feed_disabled");
    // Env kill switch / caps.
    const killed = planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", robotsStatus: "checked" }), now: NOW, env: { BACKFILL_ENABLED: "false" } });
    expect(killed.allowed).toBe(false);
    expect(killed.reasons).toContain("backfill_disabled");
    const capped = planFeedBackfill({ feed: mkFeed({ licenceStatus: "open_feed", robotsStatus: "checked" }), now: NOW, from: "2026-01-01T00:00:00.000Z", requestedItems: 999, env: { BACKFILL_MAX_LOOKBACK_DAYS: "7", BACKFILL_MAX_ITEMS_PER_RUN: "50" } });
    expect(capped).toMatchObject({ allowed: true, maxLookbackDays: 7, effectiveFrom: "2026-12-21T12:30:00.000Z", maxItems: 50 });
    expect(capped.reasons).toContain("lookback_clamped_to_licence_limit");

    // Registry plan: all 37 enabled seed feeds are allowed; totals include capped global run budget.
    const plan = planRegistryBackfill({ registry: SOURCE_REGISTRY_SEED, now: NOW });
    expect(plan.version).toBe(BACKFILL_POLICY_VERSION);
    const expectedAllowedItems = SOURCE_REGISTRY_SEED.feeds.filter((f) => f.enabled).reduce((sum, f) => sum + BACKFILL_LICENCE_RULES[f.licenceStatus].maxItemsPerFeed, 0);
    expect(plan.totals).toMatchObject({ feedsConsidered: 37, allowed: 37, denied: 0, plannedItems: expectedAllowedItems, plannedItemsWithinRunCap: Math.min(expectedAllowedItems, 2000) });
    expect(plan.items.every((i) => i.allowed)).toBe(true);
    // Source filter and includeDisabled expose denied metadata-only records too.
    const guardian = planRegistryBackfill({ registry: SOURCE_REGISTRY_SEED, now: NOW, sourceId: "the-guardian", requestedItems: 100 });
    expect(guardian.items.length).toBeGreaterThan(0);
    expect(guardian.items.every((i) => i.sourceId === "the-guardian" && i.maxItems <= 100)).toBe(true);
    const all = planRegistryBackfill({ registry: SOURCE_REGISTRY_SEED, now: NOW, includeDisabled: true });
    expect(all.totals.feedsConsidered).toBe(SOURCE_REGISTRY_SEED.feeds.length);
    expect(all.totals.denied).toBeGreaterThan(0);
    expect(all.items.some((i) => i.licenceStatus === "metadata_only" && i.reasons.includes("licence_not_allowed:metadata_only"))).toBe(true);
  });

  it("exposes the admin backfill plan endpoint and docs/report contract", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    expect((await sandbox.req("GET", "/api/v1/admin/backfill/plan")).status).toBe(401);
    expect((await sandbox.req("GET", "/api/v1/admin/backfill/plan", { key: sandbox.keys.reader })).status).toBe(403);
    const res = await sandbox.req("GET", "/api/v1/admin/backfill/plan", { key: sandbox.keys.admin });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, version: BACKFILL_POLICY_VERSION, endpoint: "GET /api/v1/admin/backfill/plan" });
    expect(res.json.policy).toMatchObject({ enabled: true, globalMaxItemsPerRun: 2000, version: BACKFILL_POLICY_VERSION });
    expect(res.json.totals.feedsConsidered).toBe(37);
    expect(res.json.totals.plannedItemsWithinRunCap).toBe(2000);
    expect(res.json.notes.join(" ")).toMatch(/metadata\/excerpt-only/);
    // Query validation and filtering.
    const badFrom = await sandbox.req("GET", "/api/v1/admin/backfill/plan?from=not-a-date", { key: sandbox.keys.admin });
    expect(badFrom.status).toBe(400);
    expect((await sandbox.req("GET", "/api/v1/admin/backfill/plan?requestedItems=-5", { key: sandbox.keys.admin })).status).toBe(400);
    expect((await sandbox.req("GET", "/api/v1/admin/backfill/plan?sourceId=ghost-source", { key: sandbox.keys.admin })).status).toBe(404);
    const filtered = await sandbox.req("GET", "/api/v1/admin/backfill/plan?sourceId=bbc-news&requestedItems=10&from=2026-01-01T00:00:00.000Z", { key: sandbox.keys.admin });
    expect(filtered.status).toBe(200);
    expect(filtered.json.items.length).toBeGreaterThan(0);
    expect(filtered.json.items.every((i: any) => i.sourceId === "bbc-news" && i.maxItems <= 10)).toBe(true);
    expect(filtered.json.totals.clampedLookback).toBe(filtered.json.items.length);
    const disabled = await sandbox.req("GET", "/api/v1/admin/backfill/plan?includeDisabled=1", { key: sandbox.keys.admin });
    expect(disabled.json.totals.feedsConsidered).toBe(SOURCE_REGISTRY_SEED.feeds.length);
    expect(disabled.json.totals.denied).toBeGreaterThan(0);
    // Env-configured global cap/lookback reflected.
    const envSandbox = await createSandbox({ now: () => NOW, env: { BACKFILL_MAX_LOOKBACK_DAYS: "7", BACKFILL_MAX_ITEMS_PER_RUN: "50" } });
    const envPlan = await envSandbox.req("GET", "/api/v1/admin/backfill/plan", { key: envSandbox.keys.admin });
    expect(envPlan.json.policy).toMatchObject({ globalMaxLookbackDays: 7, globalMaxItemsPerRun: 50 });
    expect(envPlan.json.totals.plannedItemsWithinRunCap).toBe(50);
    expect(envPlan.json.items.every((i: any) => i.maxLookbackDays === 7)).toBe(true);

    const doc = readFileSync(path.join(root, "docs/ops/BACKFILL_STRATEGY.md"), "utf8");
    for (const term of ["PRJ-5605", "backfill-policy-v1", "GET /api/v1/admin/backfill/plan", "BACKFILL_LICENCE_RULES", "open_feed", "metadata_only", "licensed_wire", "unknown", "BACKFILL_ENABLED", "BACKFILL_MAX_LOOKBACK_DAYS", "BACKFILL_MAX_ITEMS_PER_RUN", "plannedItemsWithinRunCap", "backfill:plan", "lookback_clamped_to_licence_limit", "paywall_no_historical_backfill", "robots_not_approved"]) expect(doc).toContain(term);
    const report = readFileSync(path.join(root, "docs/ops/BACKFILL_PLAN_REPORT.md"), "utf8");
    for (const term of ["PRJ-5605", "backfill-policy-v1", "plannedItemsWithinRunCap", "37 allowed", "2000 items within the global per-run cap", "Allowed feeds", "Denied feeds", "Strategy notes"]) expect(report).toContain(term);
  });
});

describe("Fetcher load/soak test at target source counts (PRJ-5612)", () => {
  it("passes offline soak scenarios and documents report/thresholds", () => {
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/fetcher-soak.ts"), "--json", "--latency-ms", "0"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.version).toBe("fetcher-soak-v1");
    expect(parsed.passed).toBe(true);
    expect(parsed.environment).toMatchObject({ mode: "offline-mock-transport", networkCalls: 0, paidCostUsd: 0, adaptiveCadence: true, fairQueue: true });
    expect(parsed.scenarios).toHaveLength(4);
    for (const sc of parsed.scenarios) {
      expect(sc.passed).toBe(true);
      expect(sc.totalErrors).toBe(0);
      expect(sc.uniqueFeedsAttempted).toBe(sc.totalFeeds);
      expect(sc.allUniqueCovered).toBe(true);
      expect(sc.fairnessOk).toBe(true);
      expect(sc.latencyMs.p95).toBeLessThan(250);
    }
    const byName = Object.fromEntries(parsed.scenarios.map((s: any) => [s.name, s]));
    expect(byName["100 sources x 1 feed"]).toMatchObject({ totalFeeds: 100, totalAttempts: 300, cycles: 3 });
    expect(byName["500 sources x 1 feed"]).toMatchObject({ totalFeeds: 500, totalAttempts: 1000, cycles: 2 });
    expect(byName["1000 sources x 1 feed"]).toMatchObject({ totalFeeds: 1000, totalAttempts: 2000, cycles: 2 });
    expect(byName["100 sources x 5 feeds (fair cap 200/cycle)"]).toMatchObject({ totalFeeds: 500, totalAttempts: 600, maxPerSourceInCycle: 2, minSourcesCoveredInCycle: 100, budgetPerCycle: 200 });
    expect(parsed.thresholds).toMatchObject({ maxP95LatencyMs: 250, maxErrors: 0, requireAllUniqueFeedsCovered: true, maxTotalElapsedMs: 30_000 });
    expect(parsed.totalElapsedMs).toBeLessThan(30_000);
    expect(parsed.notes.join(" ")).toMatch(/no external network calls/i);

    const report = readFileSync(path.join(root, "docs/ops/FETCHER_SOAK_REPORT.md"), "utf8");
    for (const term of ["PRJ-5612", "fetcher-soak-v1", "PASS", "100 sources x 1 feed", "500 sources x 1 feed", "1000 sources x 1 feed", "100 sources x 5 feeds", "Cycle detail", "p95", "Fairness", "no external network"]) expect(report.toLowerCase()).toContain(term.toLowerCase());
    const doc = readFileSync(path.join(root, "docs/ops/FETCHER_SOAK.md"), "utf8");
    for (const term of ["PRJ-5612", "fetcher-soak-v1", "scripts/fetcher-soak.ts", "soak:fetcher", "1000 sources", "fair cap 200/cycle", "maxFeeds", "p95", "zero errors", "Known limitations", "smoke:live", "FETCHER_SOAK_REPORT.md"]) expect(doc.toLowerCase()).toContain(term.toLowerCase());
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5612", "PRJ-5605", "fetcher-soak-v1", "backfill-policy-v1", "FETCHER_SOAK_REPORT.md", "BACKFILL_PLAN_REPORT.md", "BACKFILL_STRATEGY.md"]) expect(changelog).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["soak:fetcher"]).toContain("scripts/fetcher-soak.ts");
    expect(pkg.scripts["backfill:plan"]).toContain("scripts/backfill-plan.ts");
  });
});
