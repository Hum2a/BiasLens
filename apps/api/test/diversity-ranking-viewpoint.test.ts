import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  DIVERSITY_GUARDRAIL_VERSION,
  DEFAULT_DIVERSITY_GUARDRAIL_POLICY,
  resolveDiversityGuardrailPolicy,
  assessRankedListDiversity,
  boundDiversityWeight,
  VIEWPOINT_DIVERSITY_VERSION,
  assessClusterViewpointDiversity,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

const mkEntry = (clusterId: string, sourceIds: string[], sourceNames?: string[]) => ({ clusterId, sourceIds, sourceNames });
const mkCluster = (over: Record<string, any> = {}) => ({
  id: "cl_test000001",
  representativeHeadline: "MP faces questions over new plan",
  topics: ["politics"],
  sourceIds: ["src-a", "src-b", "src-c"],
  bias: { median: 0, min: -30, max: 30, spread: 30, bySource: {} },
  ...over,
});
const mkMember = (sourceId: string, biasScore?: number, title = "Headline", excerpt: string | null = null): any => ({
  sourceId,
  title,
  excerpt,
  scores: biasScore === undefined ? undefined : { bias: { score: biasScore } },
});

describe("Diversity-aware ranking guardrails and echo-chamber warning (PRJ-5710)", () => {
  it("resolves bounded policy/env, detects outlet concentration and bounds diversity weight", () => {
    expect(DIVERSITY_GUARDRAIL_VERSION).toBe("diversity-guardrail-v1");
    expect(DEFAULT_DIVERSITY_GUARDRAIL_POLICY).toMatchObject({ maxTopOutletShare: 0.5, minDistinctSources: 3, minItemsForWarning: 5, maxDiversityWeight: 0.35, criticalTopOutletShare: 0.75 });
    expect(resolveDiversityGuardrailPolicy({ DIVERSITY_GUARDRAIL_MAX_TOP_SHARE: "0.6", DIVERSITY_GUARDRAIL_CRITICAL_TOP_SHARE: "0.8", DIVERSITY_GUARDRAIL_MIN_SOURCES: "2", DIVERSITY_GUARDRAIL_MIN_ITEMS: "4", DIVERSITY_GUARDRAIL_MAX_WEIGHT: "0.25" })).toMatchObject({ maxTopOutletShare: 0.6, criticalTopOutletShare: 0.8, minDistinctSources: 2, minItemsForWarning: 4, maxDiversityWeight: 0.25 });
    expect(resolveDiversityGuardrailPolicy({ DIVERSITY_GUARDRAIL_MAX_TOP_SHARE: "notnum", DIVERSITY_GUARDRAIL_MIN_SOURCES: "999", DIVERSITY_GUARDRAIL_MIN_ITEMS: "-2", DIVERSITY_GUARDRAIL_CRITICAL_TOP_SHARE: "0.1" })).toMatchObject({ maxTopOutletShare: 0.5, minDistinctSources: 20, minItemsForWarning: 1, criticalTopOutletShare: 0.5 });
    expect(resolveDiversityGuardrailPolicy({ DIVERSITY_GUARDRAIL_MAX_TOP_SHARE: "0.7", DIVERSITY_GUARDRAIL_CRITICAL_TOP_SHARE: "0.6" }).criticalTopOutletShare).toBe(0.7);

    // Concentrated list: all 5 clusters from same outlet -> critical echo-chamber warning.
    const concentrated = assessRankedListDiversity({
      entries: Array.from({ length: 5 }, (_, i) => mkEntry(`cl_c${i}`, ["bbc-news"], ["BBC News"])),
      weights: { diversity: 0.5 },
    });
    expect(concentrated).toMatchObject({ version: DIVERSITY_GUARDRAIL_VERSION, itemCount: 5, uniqueSources: 1, totalSourceAppearances: 5 });
    expect(concentrated.topOutlet).toEqual({ sourceId: "bbc-news", sourceName: "BBC News", count: 5, share: 1 });
    expect(concentrated.sourceCounts).toEqual([{ sourceId: "bbc-news", sourceName: "BBC News", count: 5, share: 1 }]);
    expect(concentrated.echoChamber).toMatchObject({ warning: true, code: "echo_chamber_source_concentration", severity: "critical" });
    expect(concentrated.echoChamber.message).toContain("BBC News");
    expect(concentrated.echoChamber.action).toMatch(/Diversify/i);
    // Diversity weight guardrail: configured 0.5 > max 0.35 -> bounded 0.35 and withinGuardrail false.
    expect(concentrated.diversityWeight).toEqual({ configured: 0.5, bounded: 0.35, max: 0.35, withinGuardrail: false });
    expect(boundDiversityWeight(0.2)).toEqual({ configured: 0.2, bounded: 0.2, max: 0.35, withinGuardrail: true });
    expect(boundDiversityWeight(undefined)).toEqual({ configured: 0, bounded: 0, max: 0.35, withinGuardrail: true });
    expect(concentrated.notes.join(" ")).toMatch(/risk >=85|verification/i);

    // Diverse list across 5 sources -> no warning.
    const diverse = assessRankedListDiversity({
      entries: ["a", "b", "c", "d", "e"].map((s) => mkEntry(`cl_${s}`, [`src-${s}`], [`Source ${s}`])),
      weights: { diversity: 0.2 },
    });
    expect(diverse).toMatchObject({ itemCount: 5, uniqueSources: 5, topOutlet: { sourceId: "src-a", count: 1, share: 0.2 } });
    expect(diverse.echoChamber).toMatchObject({ warning: false, code: null, severity: "none" });
    expect(diverse.diversityWeight.withinGuardrail).toBe(true);

    // Above-share threshold with 5 items and 2 outlets, multi-source clusters de-duplicated per item.
    const twoOutlets = assessRankedListDiversity({
      entries: [
        mkEntry("c1", ["a", "b"]),
        mkEntry("c2", ["a", "b"]),
        mkEntry("c3", ["a"]),
        mkEntry("c4", ["a"]),
        mkEntry("c5", ["b"]),
      ],
    });
    expect(twoOutlets.topOutlet).toMatchObject({ sourceId: "a", count: 4, share: 0.8 });
    expect(twoOutlets.uniqueSources).toBe(2);
    expect(twoOutlets.echoChamber).toMatchObject({ warning: true, severity: "critical" });
    // Below minimum item count -> no warning even if single source.
    const small = assessRankedListDiversity({ entries: [mkEntry("c1", ["a"]), mkEntry("c2", ["a"])] });
    expect(small.echoChamber.warning).toBe(false);
    // Warning (not critical) case: 5 items, 4 from top outlet (0.8 triggers critical by default); use env policy max 0.6 critical 0.95 -> 4/5=0.8 warning.
    const customPolicy = resolveDiversityGuardrailPolicy({ DIVERSITY_GUARDRAIL_MAX_TOP_SHARE: "0.6", DIVERSITY_GUARDRAIL_CRITICAL_TOP_SHARE: "0.95" });
    const warningOnly = assessRankedListDiversity({ entries: Array.from({ length: 5 }, (_, i) => mkEntry(`x${i}`, i < 4 ? ["top"] : ["other"])), policy: customPolicy });
    expect(warningOnly.echoChamber).toMatchObject({ warning: true, severity: "warning" });
    // Multi-source distinctness still counts toward minDistinctSources even if top share under threshold? 5 items 2 sources -> both conditions matter.
    const lowDistinct = assessRankedListDiversity({ entries: [mkEntry("d0", ["a"]), mkEntry("d1", ["b"]), mkEntry("d2", ["a"]), mkEntry("d3", ["b"]), mkEntry("d4", ["c"])] });
    expect(lowDistinct.echoChamber.warning).toBe(false); // 3 distinct sources, top share 0.4 -> ok
  });

  it("exposes diversity guardrail on rank API/MCP responses with env override", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const ranked = await sandbox.req("POST", "/api/v1/rank", { body: { preset: "balanced", limit: 5 } });
    expect(ranked.status).toBe(200);
    const dg = ranked.json.diversityGuardrail;
    expect(dg).toMatchObject({ version: DIVERSITY_GUARDRAIL_VERSION, endpoint: "POST /api/v1/rank", mcpTool: "rank_stories" });
    expect(dg.policy).toMatchObject({ version: DIVERSITY_GUARDRAIL_VERSION, maxTopOutletShare: 0.5, maxDiversityWeight: 0.35 });
    expect(dg.itemCount).toBe(ranked.json.total);
    expect(Array.isArray(dg.sourceCounts)).toBe(true);
    expect(dg.echoChamber).toHaveProperty("warning");
    expect(dg.echoChamber).toHaveProperty("code");
    expect(dg.diversityWeight).toHaveProperty("bounded");
    expect(dg.diversityWeight.configured).toBe(ranked.json.weights.diversity);
    expect(dg.diversityWeight.withinGuardrail).toBe(true);
    expect(dg.notes.join(" ")).toMatch(/echo-chamber warning/i);
    // Env guardrail override reflected in response.
    const envSandbox = await createSandbox({ now: () => NOW, env: { DIVERSITY_GUARDRAIL_MIN_ITEMS: "100", DIVERSITY_GUARDRAIL_MAX_WEIGHT: "0.1" } });
    const envRanked = await envSandbox.req("POST", "/api/v1/rank", { body: { preset: "deep-dive", limit: 3 } });
    expect(envRanked.status).toBe(200);
    expect(envRanked.json.diversityGuardrail.policy.minItemsForWarning).toBe(100);
    expect(envRanked.json.diversityGuardrail.echoChamber.warning).toBe(false);
    expect(envRanked.json.diversityGuardrail.diversityWeight.max).toBe(0.1);
    expect(envRanked.json.diversityGuardrail.diversityWeight.withinGuardrail).toBe(false); // deep-dive diversity weight 0.35 > 0.1
    expect(envRanked.json.diversityGuardrail.diversityWeight.bounded).toBe(0.1);
    // MCP rank_stories carries the same guardrail result.
    const mcp = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "rank_stories", arguments: { preset: "balanced", limit: 3 } } } });
    expect(mcp.status).toBe(200);
    expect(mcp.json.result.structuredContent.diversityGuardrail).toMatchObject({ version: DIVERSITY_GUARDRAIL_VERSION, itemCount: mcp.json.result.structuredContent.total });
  });
});

describe("Viewpoint diversity without false balance (PRJ-5708)", () => {
  it("reports contested spread/balance gaps and settled consensus without demanding false balance", () => {
    expect(VIEWPOINT_DIVERSITY_VERSION).toBe("viewpoint-diversity-v1");
    const contested = assessClusterViewpointDiversity({
      cluster: mkCluster(),
      members: [mkMember("src-a", -35), mkMember("src-b", 0), mkMember("src-c", 35)],
    });
    expect(contested).toMatchObject({ version: VIEWPOINT_DIVERSITY_VERSION, mode: "contested", contested: true, consensus: false, missingBalanceNotGap: false, biasSpread: 30, distinctSources: 3, balanceGap: false });
    expect(contested.stanceDistribution).toEqual({ left: 1, centre: 1, right: 1, unknown: 0, total: 3 });
    expect(contested.signals).toMatchObject({ claimStatus: null, resolutionCue: false, distinctLeanBands: 3, spreadThresholdMet: true, multiSource: true });
    expect(contested.warnings).toEqual([]);

    const imbalanced = assessClusterViewpointDiversity({
      cluster: mkCluster({ bias: { median: -50, min: -60, max: -30, spread: 40, bySource: {} } }),
      members: [mkMember("src-a", -55), mkMember("src-b", -45), mkMember("src-c", -50)],
    });
    expect(imbalanced).toMatchObject({ mode: "contested", balanceGap: true, dominantBand: "left" });
    expect(imbalanced.warnings[0]).toMatchObject({ code: "viewpoint_imbalance", severity: "warning" });
    expect(imbalanced.warnings[0].message).toMatch(/75%|100%/);

    const singleBand = assessClusterViewpointDiversity({
      cluster: mkCluster({ sourceIds: ["src-a", "src-b"], bias: { median: 0, min: 0, max: 0, spread: 30, bySource: {} } }),
      members: [mkMember("src-a", -30), mkMember("src-b", -20)],
    });
    expect(singleBand.balanceGap).toBe(true);
    expect(singleBand.warnings.some((w) => w.code === "viewpoint_imbalance" || w.code === "viewpoint_single_band")).toBe(true);

    // Settled resolution cue suppresses false-balance warning even with high spread.
    const settled = assessClusterViewpointDiversity({
      cluster: mkCluster({ representativeHeadline: "Council approves final budget after inquiry" }),
      members: [mkMember("src-a", -40, "Left view"), mkMember("src-b", 40, "Right view")],
    });
    expect(settled).toMatchObject({ mode: "consensus", contested: false, consensus: true, missingBalanceNotGap: true, balanceGap: false });
    expect(settled.signals).toMatchObject({ resolutionCue: true, distinctLeanBands: 2, spreadThresholdMet: true, multiSource: true });
    expect(settled.warnings).toEqual([expect.objectContaining({ code: "consensus_not_false_balance", severity: "info" })]);
    expect(settled.notes.join(" ")).toMatch(/false balance/i);

    // Explicit settled claim reports consensus even without a text cue; explicit contested overrides resolution cue.
    const explicitSettled = assessClusterViewpointDiversity({ cluster: mkCluster(), members: [mkMember("src-a", -30), mkMember("src-b", 30)], claimStatus: "settled" });
    expect(explicitSettled).toMatchObject({ mode: "consensus", consensus: true, missingBalanceNotGap: true });
    const explicitContested = assessClusterViewpointDiversity({ cluster: mkCluster({ representativeHeadline: "Final result announced" }), members: [mkMember("src-a", -30), mkMember("src-b", 30)], claimStatus: "contested" });
    expect(explicitContested).toMatchObject({ mode: "contested", contested: true, missingBalanceNotGap: false });
    // Low spread is not treated as contested by default.
    const narrow = assessClusterViewpointDiversity({ cluster: mkCluster({ bias: { median: 0, min: -5, max: 5, spread: 5, bySource: {} } }), members: [mkMember("src-a", -3), mkMember("src-b", 4)] });
    expect(narrow).toMatchObject({ mode: "consensus", consensus: true, missingBalanceNotGap: true });
    expect(narrow.signals.spreadThresholdMet).toBe(false);
    // Unknown members handled.
    const unknown = assessClusterViewpointDiversity({ cluster: mkCluster({ sourceIds: ["src-a"], bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} } }), members: [mkMember("src-a", undefined)] });
    expect(unknown.stanceDistribution).toEqual({ left: 0, centre: 0, right: 0, unknown: 1, total: 1 });
    expect(unknown.mode).toBe("consensus");
  });

  it("exposes viewpointDiversity on cluster bundle and documents guardrails", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const cluster = sandbox.pipeline.clusters[0];
    const res = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle`);
    expect(res.status).toBe(200);
    const vd = res.json.viewpointDiversity;
    expect(vd).toMatchObject({ version: VIEWPOINT_DIVERSITY_VERSION });
    expect(["contested", "consensus"]).toContain(vd.mode);
    expect(vd.stanceDistribution.total).toBe(cluster.articleIds.length);
    expect(typeof vd.missingBalanceNotGap).toBe("boolean");
    expect(Array.isArray(vd.warnings)).toBe(true);
    expect(vd.notes.join(" ")).toMatch(/false balance|lean proxy/i);
    expect(res.json.provenance.rules.join(" ")).toContain(VIEWPOINT_DIVERSITY_VERSION);
    const mcp = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_story_bundle", arguments: { id: cluster.id, limit: 1 } } } });
    expect(mcp.status).toBe(200);
    expect(mcp.json.result.structuredContent.viewpointDiversity.version).toBe(VIEWPOINT_DIVERSITY_VERSION);

    const doc = readFileSync(path.join(root, "docs/ops/DIVERSITY_RANKING_VIEWPOINT.md"), "utf8");
    for (const term of ["PRJ-5710", "PRJ-5708", "diversity-guardrail-v1", "viewpoint-diversity-v1", "assessRankedListDiversity", "DIVERSITY_GUARDRAIL_MAX_TOP_SHARE", "DIVERSITY_GUARDRAIL_MIN_ITEMS", "DIVERSITY_GUARDRAIL_MAX_WEIGHT", "echo_chamber_source_concentration", "criticalTopOutletShare", "boundDiversityWeight", "assessClusterViewpointDiversity", "missingBalanceNotGap", "viewpoint_imbalance", "viewpoint_single_band", "consensus_not_false_balance", "viewpointDiversity", "Limitations"]) expect(doc).toContain(term);
    const bundleDoc = readFileSync(path.join(root, "docs/ops/STORY_BUNDLE.md"), "utf8");
    expect(bundleDoc).toContain("viewpointDiversity");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5710", "PRJ-5708", "diversity-guardrail-v1", "viewpoint-diversity-v1", "DIVERSITY_RANKING_VIEWPOINT.md"]) expect(changelog).toContain(term);
  });
});
