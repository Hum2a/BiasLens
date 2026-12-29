import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  FEED_REPAIR_VERSION,
  FEED_REPAIR_CHECKLIST,
  suggestReplacementFeeds,
  LLM_FALLBACK_VERSION,
  resolveLlmFallbackPolicy,
  assessLlmOutage,
  runLlmOutageDrill,
  type SourceRegistry,
  type Feed,
  type Publisher,
} from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function pub(id: string, name: string, region: string, verticals: string[], trustTier = 2, ownershipType = "commercial"): Publisher {
  return { id, name, homepage: `https://${id}.example`, ownership: "Test Owner", ownershipType, region, language: "en", verticals, trustTier, attributionText: name };
}
function feed(id: string, sourceId: string, overrides: Partial<Feed> = {}): Feed {
  return {
    id, sourceId, kind: "rss", url: `https://${id}.example/rss`, enabled: true, cadenceMinutes: 15, priority: 2,
    licenceStatus: "open_feed", paywall: false, excerptLimit: 280, imageRights: "none", attributionText: "Test",
    tosUrl: `https://${id}.example/terms`, tosCheckedAt: "2026-12-28", robotsStatus: "checked", region: "GB", language: "en",
    ...overrides,
  };
}

describe("Broken feed repair workflow and replacement discovery (PRJ-5602)", () => {
  it("ranks compatible eligible replacement feeds and excludes ineligible/same-source feeds", () => {
    expect(FEED_REPAIR_VERSION).toBe("feed-repair-v1");
    expect(FEED_REPAIR_CHECKLIST.length).toBeGreaterThanOrEqual(5);
    const registry: SourceRegistry = {
      schemaVersion: 1,
      updatedAt: "2026-12-28T12:00:00.000Z",
      publishers: [
        pub("broken-src", "Broken Source", "GB", ["world", "politics"], 1),
        pub("good-src", "Good Replacement", "GB", ["world", "politics"], 2),
        pub("wrong-region", "US Source", "US", ["world"], 2),
        pub("same-src", "Same Publisher", "GB", ["world"], 2),
        pub("paywall-src", "Paywall Source", "GB", ["world"], 2),
        pub("unknown-src", "Unknown Licence", "GB", ["world"], 2),
        pub("robots-src", "Robots Pending", "GB", ["world"], 2),
      ],
      feeds: [
        feed("broken-feed", "broken-src", { url: "https://broken.example/rss" }),
        feed("good-feed", "good-src", { url: "https://good.example/rss", priority: 1 }),
        feed("wrong-region-feed", "wrong-region", { region: "US" }),
        feed("same-src-feed", "broken-src", { enabled: false, priority: 5 }),
        feed("paywall-feed", "paywall-src", { paywall: true, licenceStatus: "metadata_only" }),
        feed("unknown-licence-feed", "unknown-src", { licenceStatus: "unknown" }),
        feed("robots-pending-feed", "robots-src", { robotsStatus: "pending" }),
        feed("expired-feed", "good-src", { licenceExpiresAt: "2026-01-01T00:00:00.000Z" }),
      ],
    };
    const broken = registry.feeds[0];
    const suggestions = suggestReplacementFeeds(broken, registry, { limit: 5 });
    expect(suggestions[0]).toMatchObject({ feedId: "good-feed", sourceId: "good-src", publisherName: "Good Replacement" });
    expect(suggestions[0].score).toBeGreaterThan(suggestions.find((s) => s.feedId === "wrong-region-feed")?.score ?? 0);
    expect(suggestions[0].reasons.join(" ")).toContain("same region");
    expect(suggestions[0].reasons.join(" ")).toContain("same language");
    expect(suggestions.every((s) => s.feedId !== "broken-feed" && s.feedId !== "paywall-feed" && s.feedId !== "unknown-licence-feed" && s.feedId !== "robots-pending-feed" && s.feedId !== "expired-feed" && s.feedId !== "same-src-feed")).toBe(true);
    const sameAllowed = suggestReplacementFeeds(broken, registry, { limit: 10, includeSameSource: true });
    expect(sameAllowed.some((s) => s.feedId === "same-src-feed")).toBe(true);
    expect(sameAllowed.find((s) => s.feedId === "good-feed")!.score).toBeGreaterThan(sameAllowed.find((s) => s.feedId === "same-src-feed")!.score);
  });

  it("documents the repair workflow, checklist and docs", () => {
    const doc = readFileSync(path.join(root, "docs/ops/BROKEN_FEED_REPAIR.md"), "utf8");
    for (const term of ["PRJ-5602", "feed-repair-v1", "suggestReplacementFeeds", "FEED_REPAIR_CHECKLIST", "sources/health", "quarantine", "robots.txt", "source audit", "smoke"]) expect(doc.toLowerCase()).toContain(term.toLowerCase());
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    expect(changelog).toContain("PRJ-5602");
  });
});

describe("LLM provider outage and fallback ranking drill (PRJ-6214)", () => {
  it("assesses fallback mode, serves deterministic core feed without agents and hides unlabelled stale AI content", () => {
    expect(LLM_FALLBACK_VERSION).toBe("llm-outage-fallback-v1");
    const policy = resolveLlmFallbackPolicy({ LLM_OUTAGE_ALERT_MINUTES: "10" });
    expect(policy).toMatchObject({ paidAiEnabledV1: false, defaultMode: "deterministic_core_ranking", agentDependencyAllowed: false, outageAlertMinutes: 10, staleContentPolicy: "hide_unlabelled_stale_ai_content", recoveryRequiresFreshLabel: true });
    expect(policy.providerFallbackOrder).toEqual(["cache", "deterministic_core_ranking", "stale_while_revalidate"]);

    const normal = assessLlmOutage({ providerOutage: false });
    expect(normal.mode).toBe("normal");
    expect(normal.banners).toEqual([]);

    const outage = assessLlmOutage({
      providerOutage: true,
      staleAiItems: [
        { id: "ai_unlabelled", aiGenerated: true, label: null },
        { id: "ai_short_label", aiGenerated: true, label: "AI" },
        { id: "ai_labelled", aiGenerated: true, label: "AI-generated summary" },
      ],
    });
    expect(outage.mode).toBe("fallback");
    expect(outage.paidAiEnabledV1).toBe(false);
    expect(outage.fallbackRanking).toBe("deterministic_core_ranking");
    expect(outage.servesCoreFeedWithoutAgents).toBe(true);
    expect(outage.staleContent).toMatchObject({ action: "hide_unlabelled_stale_ai_content" });
    expect(outage.staleContent.hiddenIds).toEqual(["ai_unlabelled", "ai_short_label"]);
    expect(outage.staleContent.keptLabelledIds).toEqual(["ai_labelled"]);
    expect(outage.banners.map((b) => b.type)).toEqual(expect.arrayContaining(["ai_provider_outage", "stale_ai_content_hidden"]));
    expect(outage.actions).toMatchObject({ serveCoreFeed: true, disableNonEssentialAi: true, requireFreshLabelOnRecovery: true });

    const drill = runLlmOutageDrill({ coreHeadlines: ["Core headline one", "Core headline two"], staleAiItems: [{ id: "ai_x", aiGenerated: true, label: null }, { id: "ai_y", aiGenerated: true, label: "Labelled AI note" }] });
    expect(drill).toMatchObject({ version: "llm-outage-fallback-v1", passed: true, outage: true, coreFeedItems: 2, servedWithoutAgents: true, hiddenStaleAiIds: ["ai_x"], unlabelledStaleVisible: false });
    expect(drill.checks).toEqual({ coreFeedServed: true, noAgentDependency: true, staleUnlabelledHidden: true });
    const failed = runLlmOutageDrill({ coreHeadlines: [], staleAiItems: [] });
    expect(failed.passed).toBe(false);
    expect(failed.checks.coreFeedServed).toBe(false);
  });

  it("runs the drill CLI/report and documents the runbook", () => {
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/llm-outage-drill.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.drill.passed).toBe(true);
    expect(parsed.drill.outage).toBe(true);
    expect(parsed.drill.servedWithoutAgents).toBe(true);
    expect(parsed.drill.hiddenStaleAiIds).toContain("ai_unlabelled_1");
    const report = readFileSync(path.join(root, "docs/ops/LLM_OUTAGE_DRILL_REPORT.md"), "utf8");
    for (const term of ["PRJ-6214", "PASS", "Core feed served without agents", "Unlabelled stale AI content hidden", "llm-outage-fallback-v1"]) expect(report).toContain(term);
    const runbook = readFileSync(path.join(root, "docs/ops/RUNBOOK_LLM_OUTAGE.md"), "utf8");
    for (const term of ["PRJ-6214", "deterministic_core_ranking", "hide_unlabelled_stale_ai_content", "paidAiEnabledV1", "recoveryRequiresFreshLabel", "LLM_OUTAGE_ALERT_MINUTES", "RUNBOOK", "npm run llm:drill"]) expect(runbook).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["llm:drill"]).toContain("scripts/llm-outage-drill.ts");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    expect(changelog).toContain("PRJ-6214");
  });
});
