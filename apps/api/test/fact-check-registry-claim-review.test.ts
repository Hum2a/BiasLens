import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  FACT_CHECK_REGISTRY_VERSION,
  FACT_CHECK_TRUST_CRITERIA,
  FACT_CHECK_SOURCES_SEED,
  FactCheckSourceSchema,
  assessFactCheckSource,
  buildFactCheckRegistryReport,
  findFactCheckSource,
  CLAIM_REVIEW_VERSION,
  mapClaimReviewRating,
  extractClaimReviewNodes,
  planClaimReviewIngest,
  latestClaimReviews,
  ClaimReviewRecordSchema,
  type FactCheckSource,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Fact-check source registry and trust criteria (PRJ-5660)", () => {
  it("assesses criteria, review dates, stale/disabled sources and registry summary", () => {
    expect(FACT_CHECK_REGISTRY_VERSION).toBe("fact-check-registry-v1");
    expect(FACT_CHECK_TRUST_CRITERIA.map((c) => c.id)).toEqual(["methodology_public", "corrections_policy", "funding_disclosed", "nonpartisan_governance", "claim_review_published"]);
    expect(FACT_CHECK_TRUST_CRITERIA.reduce((s, c) => s + c.weight, 0)).toBe(100);
    expect(FACT_CHECK_SOURCES_SEED.length).toBeGreaterThanOrEqual(7);
    for (const src of FACT_CHECK_SOURCES_SEED) {
      expect(FactCheckSourceSchema.safeParse(src).success, src.id).toBe(true);
      expect(src.methodologyUrl).toMatch(/^https:\/\//);
      expect(src.scope.length).toBeGreaterThan(0);
      expect(src.criteria && Object.values(src.criteria).every(Boolean)).toBe(true);
      expect(Number.isFinite(Date.parse(src.reviewDate))).toBe(true);
      const a = assessFactCheckSource(src, NOW);
      expect(a).toMatchObject({ sourceId: src.id, valid: true, trustScore: 100, trustStatus: "verified", reviewStale: false, canPublishVerdict: true });
      expect(a.criteria).toHaveLength(5);
      expect(a.errors).toEqual([]);
    }
    expect(findFactCheckSource("snopes")?.name).toBe("Snopes");
    expect(findFactCheckSource("nope-not-registered")).toBeUndefined();

    // Stale review -> needs_review and cannot publish verdicts.
    const base = FACT_CHECK_SOURCES_SEED[0];
    const stale: FactCheckSource = { ...base, id: "stale-check", reviewDate: "2024-01-01T00:00:00.000Z" };
    const staleA = assessFactCheckSource(stale, NOW);
    expect(staleA.reviewStale).toBe(true);
    expect(staleA.reviewAgeDays).toBeGreaterThan(365);
    expect(staleA.valid).toBe(true);
    expect(staleA.trustStatus).toBe("needs_review");
    expect(staleA.canPublishVerdict).toBe(false);
    expect(staleA.warnings.join(" ")).toMatch(/older than 365/);
    // Missing criteria -> invalid/unverified/cannot publish.
    const missing: FactCheckSource = { ...base, id: "missing-criteria", criteria: { ...base.criteria, funding_disclosed: false, corrections_policy: false } };
    const missingA = assessFactCheckSource(missing, NOW);
    expect(missingA.valid).toBe(false);
    expect(missingA.trustStatus).toBe("unverified");
    expect(missingA.trustScore).toBe(60);
    expect(missingA.canPublishVerdict).toBe(false);
    expect(missingA.errors).toEqual(expect.arrayContaining(["missing criterion: corrections_policy", "missing criterion: funding_disclosed"]));
    // Disabled -> valid but cannot publish.
    const disabledA = assessFactCheckSource({ ...base, id: "disabled-check", enabled: false }, NOW);
    expect(disabledA.valid).toBe(true);
    expect(disabledA.canPublishVerdict).toBe(false);
    // Schema errors captured, e.g. bad methodology URL/scope.
    const malformed = assessFactCheckSource({ ...base, id: "bad-url", methodologyUrl: "not-a-url", scope: [] } as any, NOW);
    expect(malformed.valid).toBe(false);
    expect(malformed.canPublishVerdict).toBe(false);
    expect(malformed.errors.some((e) => e.includes("methodologyUrl"))).toBe(true);

    const report = buildFactCheckRegistryReport(FACT_CHECK_SOURCES_SEED, NOW);
    expect(report).toMatchObject({ version: FACT_CHECK_REGISTRY_VERSION, registryVersion: FACT_CHECK_REGISTRY_VERSION, generatedAt: NOW.toISOString() });
    expect(report.summary).toMatchObject({ total: FACT_CHECK_SOURCES_SEED.length, enabled: FACT_CHECK_SOURCES_SEED.length, verified: FACT_CHECK_SOURCES_SEED.length, needsReview: 0, unverified: 0 });
    expect(report.sources[0].assessment.trustStatus).toBe("verified");
    expect(report.notes.join(" ")).toMatch(/cannot publish verdict labels/i);
  });

  it("exposes public registry endpoints with docs/contracts", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const all = await sandbox.req("GET", "/api/v1/fact-check-sources");
    expect(all.status).toBe(200);
    expect(all.headers.get("etag")).toBeTruthy();
    expect(all.json).toMatchObject({ version: FACT_CHECK_REGISTRY_VERSION, registryVersion: FACT_CHECK_REGISTRY_VERSION, endpoint: "GET /api/v1/fact-check-sources" });
    expect(all.json.summary).toMatchObject({ total: FACT_CHECK_SOURCES_SEED.length, verified: FACT_CHECK_SOURCES_SEED.length });
    expect(all.json.sources[0].assessment.canPublishVerdict).toBe(true);
    expect(all.json.criteria).toHaveLength(5);
    const one = await sandbox.req("GET", "/api/v1/fact-check-sources/snopes");
    expect(one.status).toBe(200);
    expect(one.json).toMatchObject({ version: FACT_CHECK_REGISTRY_VERSION, source: { id: "snopes", name: "Snopes" }, assessment: { trustStatus: "verified", canPublishVerdict: true } });
    expect((await sandbox.req("GET", "/api/v1/fact-check-sources/unregistered-source")).status).toBe(404);
    const doc = readFileSync(path.join(root, "docs/ops/FACT_CHECK_REGISTRY.md"), "utf8");
    for (const term of ["PRJ-5660", "fact-check-registry-v1", "GET /api/v1/fact-check-sources", "FACT_CHECK_SOURCES_SEED", "methodology_public", "corrections_policy", "funding_disclosed", "nonpartisan_governance", "claim_review_published", "assessFactCheckSource", "canPublishVerdict", "UNREGISTERED_FACT_CHECK_SOURCE", "FACT_CHECK_SOURCE_UNAVAILABLE", "methodologyUrl", "reviewDate", "provisional"]) expect(doc).toContain(term);
  });
});

describe("ClaimReview structured data ingestion (PRJ-5661)", () => {
  const reviewNode = (over: Record<string, any> = {}) => ({
    "@context": "https://schema.org",
    "@type": "ClaimReview",
    url: "https://factcheck.example/reviews/claim-1",
    claimReviewed: "The council approved the budget in December",
    reviewRating: { "@type": "Rating", ratingValue: "False" },
    reviewDate: "2026-12-20T00:00:00.000Z",
    author: { "@type": "Organization", name: "Snopes" },
    itemReviewed: { "@type": "Claim", name: "Budget claim", url: "https://news.example/story/1" },
    ...over,
  });

  it("maps ratings to the internal verdict taxonomy and parses JSON-LD graph/single/array nodes", () => {
    expect(CLAIM_REVIEW_VERSION).toBe("claim-review-v1");
    expect(mapClaimReviewRating("False")).toMatchObject({ category: "false", rule: "rating:false_or_fabricated" });
    expect(mapClaimReviewRating("Mostly false")).toMatchObject({ category: "disputed", rule: "rating:disputed_or_mixed" });
    expect(mapClaimReviewRating("Misleading")).toMatchObject({ category: "missing_context", rule: "rating:missing_context_or_misleading" });
    expect(mapClaimReviewRating("Unproven")).toMatchObject({ category: "unverified", rule: "rating:unverified_or_unproven" });
    expect(mapClaimReviewRating("Mostly true")).toMatchObject({ category: "supported", rule: "rating:supported_or_true" });
    expect(mapClaimReviewRating("Satire")).toMatchObject({ category: "satire" });
    expect(mapClaimReviewRating("Retracted")).toMatchObject({ category: "retracted" });
    expect(mapClaimReviewRating("Corrected")).toMatchObject({ category: "corrected" });
    expect(mapClaimReviewRating("Weird custom rating")).toMatchObject({ category: "unverified", rule: "rating:unmapped_default_unverified" });
    expect(extractClaimReviewNodes(reviewNode())).toHaveLength(1);
    expect(extractClaimReviewNodes({ "@graph": [{ "@type": "WebPage" }, reviewNode(), [reviewNode({ url: "https://factcheck.example/reviews/2" })] as any] })).toHaveLength(2);
    expect(extractClaimReviewNodes({ "@type": ["ClaimReview"], url: "https://x.test/1" })).toHaveLength(1);
    expect(extractClaimReviewNodes({ hello: "world" })).toEqual([]);
    expect(extractClaimReviewNodes(null)).toEqual([]);

    // Plan: created -> duplicate no-op -> changed review versions -> supersedes; latest only.
    const first = planClaimReviewIngest({ sourceId: "snopes", raw: reviewNode(), sources: FACT_CHECK_SOURCES_SEED, now: NOW });
    expect(first).toMatchObject({ version: CLAIM_REVIEW_VERSION, sourceId: "snopes", fetchedAt: NOW.toISOString(), nodesFound: 1, created: 1, versioned: 0, duplicates: 0, rejected: 0 });
    expect(first.sourceAssessment?.trustStatus).toBe("verified");
    const rec1 = first.results[0].record!;
    expect(ClaimReviewRecordSchema.safeParse(rec1).success).toBe(true);
    expect(rec1).toMatchObject({
      reviewId: expect.stringMatching(/^cr_[0-9a-f]{16}$/),
      recordId: expect.stringMatching(/^crv_1_[0-9a-f]{16}$/),
      logicalVersion: 1,
      sourceId: "snopes",
      sourceName: "Snopes",
      url: "https://factcheck.example/reviews/claim-1",
      claimReviewed: "The council approved the budget in December",
      originalRating: "False",
      normalizedVerdict: "false",
      ratingRule: "rating:false_or_fabricated",
      ratingConfidence: 0.9,
      reviewDate: "2026-12-20T00:00:00.000Z",
      publisherName: "Snopes",
      itemReviewedName: "Budget claim",
      claimUrl: "https://news.example/story/1",
      provenance: { version: CLAIM_REVIEW_VERSION, sourceId: "snopes", fetchedAt: NOW.toISOString(), contentHash: expect.any(String) },
      supersedes: null,
    });
    const dup = planClaimReviewIngest({ sourceId: "snopes", raw: reviewNode(), existing: [rec1], now: NOW });
    expect(dup).toMatchObject({ nodesFound: 1, created: 0, versioned: 0, duplicates: 1, rejected: 0 });
    expect(dup.results[0]).toMatchObject({ outcome: "duplicate", record: null, reasons: ["duplicate_review_noop"] });
    // Changed rating -> version 2 supersedes version 1.
    const updated = planClaimReviewIngest({ sourceId: "snopes", raw: reviewNode({ reviewRating: { "@type": "Rating", ratingValue: "Misleading" } }), existing: [rec1], now: new Date(NOW.getTime() + 60_000) });
    expect(updated).toMatchObject({ created: 0, versioned: 1, duplicates: 0, rejected: 0 });
    const rec2 = updated.results[0].record!;
    expect(rec2).toMatchObject({ reviewId: rec1.reviewId, recordId: expect.stringMatching(/^crv_2_/), logicalVersion: 2, originalRating: "Misleading", normalizedVerdict: "missing_context", supersedes: rec1.recordId });
    expect(latestClaimReviews([rec1, rec2]).map((r) => r.recordId)).toEqual([rec2.recordId]);

    // Unregistered / disabled / stale sources cannot publish labels.
    const unreg = planClaimReviewIngest({ sourceId: "random-blog", raw: reviewNode(), sources: FACT_CHECK_SOURCES_SEED, now: NOW });
    expect(unreg).toMatchObject({ created: 0, rejected: 1, sourceAssessment: null });
    expect(unreg.results[0].reasons).toContain("unregistered_fact_check_source");
    expect(unreg.notes.join(" ")).toMatch(/Unregistered verdict sources/i);
    const disabledSources = FACT_CHECK_SOURCES_SEED.map((s) => (s.id === "snopes" ? { ...s, enabled: false } : s));
    const disabled = planClaimReviewIngest({ sourceId: "snopes", raw: reviewNode(), sources: disabledSources, now: NOW });
    expect(disabled).toMatchObject({ created: 0, rejected: 1 });
    expect(disabled.results[0].reasons).toContain("source_not_authorized_to_publish_verdict");
    expect(disabled.sourceAssessment?.canPublishVerdict).toBe(false);
    const staleSources = FACT_CHECK_SOURCES_SEED.map((s) => (s.id === "snopes" ? { ...s, reviewDate: "2024-01-01T00:00:00.000Z" } : s));
    const stale = planClaimReviewIngest({ sourceId: "snopes", raw: reviewNode(), sources: staleSources, now: NOW });
    expect(stale).toMatchObject({ created: 0, rejected: 1 });
    expect(stale.results[0].reasons).toEqual(expect.arrayContaining(["source_not_authorized_to_publish_verdict"]));
    // Invalid nodes rejected with reasons.
    const missingFields = planClaimReviewIngest({ sourceId: "snopes", raw: { "@type": "ClaimReview", url: "not-a-url" }, now: NOW });
    expect(missingFields).toMatchObject({ nodesFound: 1, created: 0, rejected: 1 });
    expect(missingFields.results[0].reasons).toEqual(expect.arrayContaining(["missing_or_invalid_url", "missing_claimReviewed", "missing_ratingValue"]));
    const none = planClaimReviewIngest({ sourceId: "snopes", raw: { "@graph": [{ "@type": "WebPage" }] }, now: NOW });
    expect(none).toMatchObject({ nodesFound: 0, created: 0 });
    expect(none.notes.join(" ")).toMatch(/No ClaimReview JSON-LD nodes/i);
  });

  it("ingests via admin API, versions updates, ignores duplicates, exposes public list/filters/audit and docs", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const node = reviewNode();
    // Auth checks.
    expect((await sandbox.req("POST", "/api/v1/admin/claim-reviews/ingest", { body: { sourceId: "snopes", payload: node } })).status).toBe(401);
    expect((await sandbox.req("POST", "/api/v1/admin/claim-reviews/ingest", { key: sandbox.keys.reader, body: { sourceId: "snopes", payload: node } })).status).toBe(403);
    expect((await sandbox.req("POST", "/api/v1/admin/claim-reviews/ingest", { key: sandbox.keys.admin, body: { payload: node } })).status).toBe(400);
    // Unregistered source.
    const unreg = await sandbox.req("POST", "/api/v1/admin/claim-reviews/ingest", { key: sandbox.keys.admin, body: { sourceId: "random-blog", payload: node } });
    expect(unreg.status).toBe(400);
    expect(unreg.json.code).toBe("UNREGISTERED_FACT_CHECK_SOURCE");
    // Valid ingest (created) + audit.
    const first = await sandbox.req("POST", "/api/v1/admin/claim-reviews/ingest", { key: sandbox.keys.admin, headers: { "X-Request-Id": "trace-claimreview-01" }, body: { sourceId: "snopes", payload: node } });
    expect(first.status).toBe(201);
    expect(first.json).toMatchObject({ version: CLAIM_REVIEW_VERSION, sourceId: "snopes", nodesFound: 1, created: 1, versioned: 0, duplicates: 0, rejected: 0, saved: 1, ingestedBy: "opencode", endpoint: "POST /api/v1/admin/claim-reviews/ingest" });
    const reviewId = first.json.results[0].record.reviewId;
    expect(first.json.savedRecordIds).toEqual([first.json.results[0].record.recordId]);
    expect(await sandbox.store.getClaimReview(first.json.savedRecordIds[0])).toMatchObject({ reviewId, normalizedVerdict: "false" });
    // Duplicate no-op.
    const dup = await sandbox.req("POST", "/api/v1/admin/claim-reviews/ingest", { key: sandbox.keys.admin, body: { sourceId: "snopes", payload: node } });
    expect(dup.status).toBe(201);
    expect(dup.json).toMatchObject({ created: 0, duplicates: 1, versioned: 0, saved: 0, savedRecordIds: [] });
    // Updated review -> version 2.
    const changed = await sandbox.req("POST", "/api/v1/admin/claim-reviews/ingest", { key: sandbox.keys.admin, body: { sourceId: "snopes", payload: { ...node, reviewRating: { ratingValue: "Misleading" } } } });
    expect(changed.status).toBe(201);
    expect(changed.json).toMatchObject({ created: 0, versioned: 1, duplicates: 0, saved: 1 });
    expect(changed.json.results[0].record).toMatchObject({ reviewId, logicalVersion: 2, normalizedVerdict: "missing_context", supersedes: first.json.savedRecordIds[0] });
    expect(await sandbox.store.listClaimReviews({ sourceId: "snopes" })).toHaveLength(2);
    const audits = await sandbox.store.listAuditEvents(500);
    expect(audits.filter((e) => e.action === "claim_review.ingest").length).toBe(3);
    expect(audits.some((e) => e.action === "claim_review.ingest" && e.requestId === "trace-claimreview-01" && e.meta.created === 1)).toBe(true);
    // Public API: latest by default, allVersions history, filters, validation, ETag.
    const latest = await sandbox.req("GET", "/api/v1/claim-reviews");
    expect(latest.status).toBe(200);
    expect(latest.headers.get("etag")).toBeTruthy();
    expect(latest.json).toMatchObject({ version: CLAIM_REVIEW_VERSION, registryVersion: FACT_CHECK_REGISTRY_VERSION, count: 1, totalRecords: 2, filters: { allVersions: false }, endpoint: "GET /api/v1/claim-reviews" });
    expect(latest.json.items[0]).toMatchObject({ reviewId, logicalVersion: 2, originalRating: "Misleading", normalizedVerdict: "missing_context", sourceName: "Snopes", claimUrl: "https://news.example/story/1" });
    expect(latest.json.notes.join(" ")).toMatch(/Original fact-check rating text and URL are retained/i);
    const history = await sandbox.req("GET", "/api/v1/claim-reviews?allVersions=true");
    expect(history.status).toBe(200);
    expect(history.json.count).toBe(2);
    expect(history.json.items.map((r: any) => r.logicalVersion)).toEqual([2, 1]);
    const byReview = await sandbox.req("GET", `/api/v1/claim-reviews?reviewId=${reviewId}&allVersions=1`);
    expect(byReview.json.count).toBe(2);
    const bySource = await sandbox.req("GET", "/api/v1/claim-reviews?sourceId=full-fact");
    expect(bySource.json.count).toBe(0);
    expect((await sandbox.req("GET", "/api/v1/claim-reviews?limit=0")).status).toBe(400);
    const cached = await sandbox.req("GET", "/api/v1/claim-reviews", { headers: { "If-None-Match": latest.headers.get("etag")! } });
    expect(cached.status).toBe(304);

    const migration = readFileSync(path.join(root, "migrations/0033_claim_reviews.sql"), "utf8");
    for (const term of ["PRJ-5661", "CREATE TABLE IF NOT EXISTS claim_reviews", "review_id", "logical_version", "normalized_verdict", "original_rating", "supersedes", "provenance_json"]) expect(migration).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0033_claim_reviews");
    const doc = readFileSync(path.join(root, "docs/ops/CLAIM_REVIEW_INGESTION.md"), "utf8");
    for (const term of ["PRJ-5661", "claim-review-v1", "0033_claim_reviews", "POST /api/v1/admin/claim-reviews/ingest", "GET /api/v1/claim-reviews", "mapClaimReviewRating", "extractClaimReviewNodes", "planClaimReviewIngest", "latestClaimReviews", "ClaimReview", "normalizedVerdict", "supersedes", "duplicate", "UNREGISTERED_FACT_CHECK_SOURCE", "FACT_CHECK_SOURCE_UNAVAILABLE", "Limits / gaps"]) expect(doc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5660", "PRJ-5661", "fact-check-registry-v1", "claim-review-v1", "0033_claim_reviews", "FACT_CHECK_REGISTRY.md", "CLAIM_REVIEW_INGESTION.md"]) expect(changelog).toContain(term);
  });
});
