import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_RELIABILITY_VERSION,
  SOURCE_RELIABILITY_CRITERIA,
  SOURCE_RELIABILITY_REVIEW_DAYS,
  computeSourceReliability,
  buildSourceReliabilityMap,
  tierForReliabilityScore,
  STORY_BUNDLE_VERSION,
  STORY_BUNDLE_CONTRACT_VERSION,
  stableBundleId,
  SOURCE_REGISTRY_SEED,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Transparent source reliability tiering (PRJ-5709)", () => {
  it("computes documented criteria, tiers, provenance, review dates and appeal path deterministically", () => {
    expect(SOURCE_RELIABILITY_VERSION).toBe("source-reliability-v1");
    expect(SOURCE_RELIABILITY_CRITERIA.map((c) => c.id)).toEqual(["ownership_transparency", "corrections_practice", "fact_check_record", "original_reporting"]);
    expect(SOURCE_RELIABILITY_CRITERIA.reduce((s, c) => s + c.weight, 0)).toBeCloseTo(1, 6);
    expect([tierForReliabilityScore(100), tierForReliabilityScore(85), tierForReliabilityScore(84), tierForReliabilityScore(70), tierForReliabilityScore(69), tierForReliabilityScore(50), tierForReliabilityScore(49), tierForReliabilityScore(30), tierForReliabilityScore(29)]).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5]);

    const bbc = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
    const rel = computeSourceReliability(bbc, { now: NOW, reviewedAt: "2026-12-28T00:00:00.000Z" });
    expect(rel.version).toBe(SOURCE_RELIABILITY_VERSION);
    expect(rel.sourceId).toBe("bbc-news");
    expect(rel.tier).toBe(1);
    expect(rel.tierLabel).toContain("Tier 1");
    expect(rel.score).toBeGreaterThanOrEqual(85);
    expect(rel.provisional).toBe(true);
    expect(rel.criteria).toHaveLength(4);
    expect(rel.criteria.every((c) => c.weighted === Math.round(c.score * c.weight * 100) / 100)).toBe(true);
    expect(rel.criteria.find((c) => c.id === "ownership_transparency")).toMatchObject({ weight: 0.3, score: 100 });
    expect(rel.criteria.find((c) => c.id === "corrections_practice")).toMatchObject({ score: 95 });
    expect(rel.criteria.find((c) => c.id === "fact_check_record")).toMatchObject({ score: 100 });
    expect(rel.criteria.find((c) => c.id === "original_reporting")).toMatchObject({ score: 100 });
    expect(rel.review).toEqual({ reviewedAt: "2026-12-28T00:00:00.000Z", nextReviewDueAt: new Date(Date.parse("2026-12-28T00:00:00.000Z") + SOURCE_RELIABILITY_REVIEW_DAYS * 86_400_000).toISOString(), reviewCadenceDays: 180 });
    expect(rel.appeal).toMatchObject({ path: "docs/legal/OUTLET_APPEALS.md", endpoint: "POST /api/v1/outlet-appeals", method: "POST" });
    expect(rel.provenance).toMatchObject({ ruleVersion: SOURCE_RELIABILITY_VERSION, generatedAt: NOW.toISOString(), confidence: 0.35, inputs: { publisherId: "bbc-news", trustTier: 1, ownershipType: "public" } });
    expect(typeof rel.provenance.inputs.hasNotes).toBe("boolean");
    expect(rel.notes.join(" ")).toMatch(/not a verdict/i);
    // Deterministic/idempotent with same inputs.
    expect(computeSourceReliability(bbc, { now: NOW, reviewedAt: "2026-12-28T00:00:00.000Z" })).toEqual(rel);
    // Custom confidence marks provisional false at >= 0.7.
    expect(computeSourceReliability(bbc, { now: NOW, confidence: 0.8 })).toMatchObject({ provisional: false, provenance: { confidence: 0.8 } });
    // Ownership-type adjustments: aggregator and state_media lower score/tier; opaque unknown lowest.
    const agg = computeSourceReliability({ id: "agg", ownershipType: "aggregator", trustTier: 3, ownership: "Aggregator" }, { now: NOW });
    expect(agg.tier).toBe(3);
    expect(agg.criteria.find((c) => c.id === "original_reporting")?.score).toBe(35);
    expect(agg.criteria.find((c) => c.id === "ownership_transparency")?.score).toBe(55);
    const state = computeSourceReliability({ id: "state", ownershipType: "state_media", trustTier: 5, ownership: "State" }, { now: NOW });
    expect(state.tier).toBe(5);
    expect(state.criteria.find((c) => c.id === "original_reporting")?.score).toBe(10);
    expect(computeSourceReliability({ id: "x", ownershipType: "unknown", trustTier: 5 }, { now: NOW }).tier).toBe(5);
    const map = buildSourceReliabilityMap(SOURCE_REGISTRY_SEED.publishers, { now: NOW });
    expect(Object.keys(map)).toEqual([...SOURCE_REGISTRY_SEED.publishers.map((p) => p.id)].sort());
    expect(map["bbc-news"].tier).toBe(1);
    expect(map["newsapi"].tier).toBeGreaterThanOrEqual(3);
  });

  it("exposes the public reliability endpoint with ETag caching and 404 for unknown sources", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const res = await sandbox.req("GET", "/api/v1/sources/bbc-news/reliability");
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBeTruthy();
    expect(res.json).toMatchObject({ version: SOURCE_RELIABILITY_VERSION, sourceId: "bbc-news", tier: 1, endpoint: "GET /api/v1/sources/:sourceId/reliability" });
    expect(res.json.source).toMatchObject({ id: "bbc-news", name: "BBC News", ownershipType: "public" });
    expect(res.json.criteria).toHaveLength(4);
    expect(res.json.review.reviewCadenceDays).toBe(180);
    expect(res.json.appeal.endpoint).toBe("POST /api/v1/outlet-appeals");
    expect(res.json.provenance.ruleVersion).toBe(SOURCE_RELIABILITY_VERSION);
    const cached = await sandbox.req("GET", "/api/v1/sources/bbc-news/reliability", { headers: { "If-None-Match": res.headers.get("etag")! } });
    expect(cached.status).toBe(304);
    expect((await sandbox.req("GET", "/api/v1/sources/unknown-source/reliability")).status).toBe(404);
  });
});

describe("Cluster story bundle API and MCP output (PRJ-5641)", () => {
  it("computes stable bundle ids and returns paginated reproducible bundles with labels/claims/reliability", async () => {
    expect(STORY_BUNDLE_VERSION).toBe("story-bundle-v1");
    expect(STORY_BUNDLE_CONTRACT_VERSION).toBe("1.0");
    expect(stableBundleId("cl_abc123")).toBe(stableBundleId("cl_abc123"));
    expect(stableBundleId("cl_abc123")).toMatch(/^sb_[0-9a-f]{16}$/);
    expect(stableBundleId("cl_abc123")).not.toBe(stableBundleId("cl_abc124"));

    const sandbox = await createSandbox({ now: () => NOW });
    const cluster = [...sandbox.pipeline.clusters].sort((a, b) => b.articleIds.length - a.articleIds.length || a.id.localeCompare(b.id))[0];
    expect(cluster.articleIds.length).toBeGreaterThanOrEqual(2);
    const res = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle?limit=1`);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      contractVersion: "1.0",
      bundleVersion: "story-bundle-v1",
      bundleId: stableBundleId(cluster.id),
      clusterId: cluster.id,
      representativeHeadline: cluster.representativeHeadline,
      representativeStoryId: cluster.representativeArticleId,
      endpoint: "GET /api/v1/clusters/:id/bundle",
    });
    expect(res.json.firstSeenAt).toBe(cluster.firstSeenAt);
    expect(res.json.lastSeenAt).toBe(cluster.lastSeenAt);
    expect(res.json.sourceCount).toBe(cluster.sourceIds.length);
    expect(res.json.cluster).toMatchObject({ id: cluster.id, scores: expect.any(Object) });
    expect(res.json.labels).toBeTruthy();
    expect(res.json.rankingFeatures).toMatchObject({ sourceCount: cluster.sourceIds.length });
    expect(res.json.rankingFeatures).toHaveProperty("memeability");
    expect(res.json.rankingFeatures).toHaveProperty("bias");
    expect(res.json.sources.length).toBe(cluster.sourceIds.length);
    expect(res.json.sources[0].reliability).toMatchObject({ version: SOURCE_RELIABILITY_VERSION });
    expect(res.json.membersBySource.reduce((s: number, x: any) => s + x.count, 0)).toBe(cluster.articleIds.length);
    expect(res.json.membersByPerspective.length).toBeGreaterThan(0);
    expect(res.json.members).toMatchObject({ limit: 1, returned: 1, total: cluster.articleIds.length, hasMore: true, cursor: null });
    expect(res.json.members.nextCursor).toBeTruthy();
    const firstMemberId = res.json.members.items[0].id;
    expect(res.json.members.items[0]).toMatchObject({ id: firstMemberId, stableId: firstMemberId });
    expect(res.json.members.items[0]).toHaveProperty("perspective");
    expect(res.json.members.items[0]).toHaveProperty("reliability");
    expect(res.json.claims).toMatchObject({ total: expect.any(Number), active: expect.any(Number) });
    expect(Array.isArray(res.json.claims.items)).toBe(true);
    expect(res.json.provenance).toMatchObject({ version: STORY_BUNDLE_VERSION, contractVersion: "1.0", bundleId: stableBundleId(cluster.id), inputs: { clusterId: cluster.id, representativeArticleId: cluster.representativeArticleId } });
    expect(res.json.provenance.inputs.memberIds).toHaveLength(cluster.articleIds.length);
    expect(res.json.generatedAt).toBe(NOW.toISOString());
    expect(res.json.filters).toEqual({ sourceId: null });

    // Page 2 via cursor is disjoint and deterministic; same bundle id.
    const res2 = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle?limit=1&cursor=${encodeURIComponent(res.json.members.nextCursor)}`);
    expect(res2.status).toBe(200);
    expect(res2.json.bundleId).toBe(res.json.bundleId);
    expect(res2.json.members.returned).toBe(1);
    expect(res2.json.members.items[0].id).not.toBe(firstMemberId);
    // Invalid cursor -> 400.
    expect((await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle?cursor=not-base64`)).status).toBe(400);
    // Unknown cluster -> 404.
    expect((await sandbox.req("GET", "/api/v1/clusters/cl_missing/bundle")).status).toBe(404);
    // Limit clamps to 100.
    const clamped = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle?limit=9999`);
    expect(clamped.status).toBe(200);
    expect(clamped.json.members.limit).toBe(100);
    expect(clamped.json.members.returned).toBe(cluster.articleIds.length);
    expect(clamped.json.members.hasMore).toBe(false);
    // Optional sourceId filter applies to members/counts.
    const memberSource = res.json.members.items[0].sourceId as string;
    const filtered = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle?sourceId=${encodeURIComponent(memberSource)}`);
    expect(filtered.status).toBe(200);
    expect(filtered.json.filters).toEqual({ sourceId: memberSource });
    expect(filtered.json.members.items.every((m: any) => m.sourceId === memberSource)).toBe(true);
    expect(filtered.json.members.total).toBe(cluster.articleIds.filter((id) => sandbox.pipeline.stories.find((s) => s.id === id)?.sourceId === memberSource).length);
    // Story id also resolves to its cluster bundle.
    const byStory = await sandbox.req("GET", `/api/v1/clusters/${cluster.representativeArticleId}/bundle?limit=2`);
    expect(byStory.status).toBe(200);
    expect(byStory.json.clusterId).toBe(cluster.id);

    // MCP exposure: tool listed and callable with same bundle shape.
    const list = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
    expect(list.status).toBe(200);
    expect(list.json.result.tools.some((t: any) => t.name === "get_story_bundle")).toBe(true);
    const call = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_story_bundle", arguments: { id: cluster.id, limit: 1 } } } });
    expect(call.status).toBe(200);
    expect(call.json.result.structuredContent).toMatchObject({ bundleVersion: STORY_BUNDLE_VERSION, bundleId: stableBundleId(cluster.id), clusterId: cluster.id, members: { limit: 1, returned: 1 } });

    const relDoc = readFileSync(path.join(root, "docs/ops/SOURCE_RELIABILITY_TIERING.md"), "utf8");
    for (const term of ["PRJ-5709", "source-reliability-v1", "GET /api/v1/sources/:sourceId/reliability", "ownership_transparency", "corrections_practice", "fact_check_record", "original_reporting", "reviewCadenceDays", "POST /api/v1/outlet-appeals", "provisional", "not a verdict", "computeSourceReliability", "buildSourceReliabilityMap", "Limitations"]) expect(relDoc).toContain(term);
    const bundleDoc = readFileSync(path.join(root, "docs/ops/STORY_BUNDLE.md"), "utf8");
    for (const term of ["PRJ-5641", "story-bundle-v1", "GET /api/v1/clusters/:id/bundle", "get_story_bundle", "bundleId", "representativeHeadline", "membersBySource", "membersByPerspective", "nextCursor", "rankingFeatures", "claims", "provenance", "sourceId", "Known gaps"]) expect(bundleDoc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5709", "PRJ-5641", "source-reliability-v1", "story-bundle-v1", "get_story_bundle", "SOURCE_RELIABILITY_TIERING.md", "STORY_BUNDLE.md"]) expect(changelog).toContain(term);
  });
});
