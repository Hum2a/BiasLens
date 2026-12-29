import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  COVERAGE_DIVERSITY_VERSION,
  computeCoverageDiversity,
  resolveDiversityPolicy,
  OUTLET_RATINGS_VERSION,
  OUTLET_RATING_RECORDS,
  aggregateOutletRatings,
  listOutletRatings,
  MODERATION_REPORT_VERSION,
  MODERATION_POLICY_VERSION,
  buildModerationTransparencyReport,
  OUTLET_APPEAL_SLA_SUMMARY,
  appealSlaHours,
  appealSlaDue,
  appealSlaState,
  verifyOutletContact,
  RANKING_QUALITY_VERSION,
  RANKING_QUALITY_SPEC,
  defaultExperimentTemplate,
  validateExperimentTemplate,
  type Feed,
  type FeedItem,
  type Publisher,
} from "@biaslens/shared";
import { runPipeline } from "@biaslens/core";
import { parseFeedXml } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;

function fixturePipeline() {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

async function setup(opts: { env?: Record<string, string> } = {}) {
  const pipeline = fixturePipeline();
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_adm3_fair_secret_01" });
  const agent = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_mem3_fair_secret_02" });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_rdr3_fair_secret_03" });
  for (const r of [admin, agent, reader]) await store.saveApiKey(r.record);
  const clock = { now: NOW };
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1", ...(opts.env ?? {}) }, now: () => clock.now, apiKeys: [admin.record, agent.record, reader.record] });
  const req = async (method: string, p: string, o: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.key) headers.Authorization = `Bearer ${o.key}`;
    let body: string | undefined;
    if (o.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(o.body);
    }
    const res = await app.request(p, { method, headers, body });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { store, pipeline, req, clock, keys: { admin: admin.plaintext!, agent: agent.plaintext!, reader: reader.plaintext! } };
}

describe("Coverage diversity metrics dashboard with drift & feed-loss alerts (PRJ-6193)", () => {
  it("computes exposure/drift/feed-loss alerts purely and logs weekly reviews", async () => {
    const now = new Date("2026-12-28T12:00:00Z");
    const day = 86_400_000;
    const iso = (daysAgo: number) => new Date(now.getTime() - daysAgo * day).toISOString();
    const mk = (id: string, sourceId: string, daysAgo: number, opts: { topic?: string; geo?: string; bias?: number } = {}) => ({
      id,
      sourceId,
      topics: [opts.topic ?? "politics"],
      lifecycle: "active",
      publishedAt: iso(daysAgo),
      geo: { storyCountry: opts.geo ?? "GB", publisherCountry: opts.geo ?? "GB" },
      scores: { bias: { score: opts.bias ?? -30 } },
    });
    // Baseline (days 8-10 ago): guardian x4; current (last 3 days): bbc x4, guardian x1, reuters x1.
    const stories = [
      mk("b1", "the-guardian", 8), mk("b2", "the-guardian", 9), mk("b3", "the-guardian", 9), mk("b4", "the-guardian", 10),
      mk("c1", "bbc-news", 1, { topic: "politics", bias: -30 }), mk("c2", "bbc-news", 1, { topic: "politics", bias: -30 }),
      mk("c3", "bbc-news", 2, { topic: "business", bias: -10, geo: "US" }), mk("c4", "bbc-news", 2, { topic: "business", bias: -10 }),
      mk("c5", "the-guardian", 2, { topic: "politics", bias: -40 }), mk("c6", "reuters", 3, { topic: "world", bias: 5, geo: "US" }),
      // Outside window / ignored lifecycle
      mk("old", "bbc-news", 30), { ...mk("q1", "bbc-news", 1), lifecycle: "quarantined" }, { ...mk("q2", "bbc-news", 1), lifecycle: "takedown" },
    ];
    const policy = resolveDiversityPolicy({ DIVERSITY_TOP_OUTLET_SHARE_WARN: "0.45", DIVERSITY_VIEWPOINT_SHARE_WARN: "0.45", DIVERSITY_DRIFT_DELTA_WARN: "0.25" });
    const report = computeCoverageDiversity({ stories, feeds: [{ id: "f1", sourceId: "bbc-news", enabled: true }, { id: "f2", sourceId: "the-guardian", enabled: true }], now, policy });
    expect(report.version).toBe(COVERAGE_DIVERSITY_VERSION);
    expect(report.health.windowStories).toBe(6);
    expect(report.health.baselineStories).toBe(4);
    expect(report.exposure.byOutlet[0]).toMatchObject({ key: "bbc-news", count: 4 });
    expect(report.exposure.byOutlet[0].share).toBeCloseTo(0.667, 2);
    expect(report.exposure.byViewpoint.find((r) => r.key === "left")?.count).toBe(3);
    expect(report.exposure.byViewpoint.find((r) => r.key === "centre")?.count).toBe(3);
    expect(report.exposure.byGeography.find((r) => r.key === "GB")?.count).toBe(4);
    expect(report.exposure.byGeography.find((r) => r.key === "US")?.count).toBe(2);
    expect(report.exposure.byTopic.find((r) => r.key === "politics")?.count).toBe(3);
    expect(report.summary.topOutlet).toMatchObject({ key: "bbc-news" });
    // Drift vs baseline: BBC rose from 0 to 0.667, Guardian fell from 1.0 to 0.167.
    const bbcDrift = report.drifts.find((d) => d.dimension === "outlet" && d.key === "bbc-news");
    expect(bbcDrift?.delta).toBeGreaterThanOrEqual(0.25);
    expect(report.alerts.map((a) => a.code)).toEqual(expect.arrayContaining(["outlet_concentration", "viewpoint_imbalance", "exposure_drift"]));

    // Simulated feed loss of the dominant outlet removes its stories, recomputes shares and fires a feed_loss alert.
    const simulated = computeCoverageDiversity({ stories, feeds: [{ id: "f1", sourceId: "bbc-news", enabled: true }, { id: "f2", sourceId: "the-guardian", enabled: true }], now, policy, simulateFeedLoss: "bbc-news" });
    expect(simulated.health.simulatedFeedLoss).toBe("bbc-news");
    expect(simulated.health.windowStories).toBe(2); // guardian + reuters remain
    expect(simulated.exposure.byOutlet.some((r) => r.key === "bbc-news")).toBe(false);
    expect(simulated.alerts.find((a) => a.code === "feed_loss")?.message).toContain("Simulated feed loss for source bbc-news");
    expect(simulated.feedLoss.simulatedSourceId).toBe("bbc-news");
    expect(simulated.feedLoss.downSourceIds).toContain("bbc-news");

    // Real feed failure: error state with consecutive failures -> feed_loss (critical at >=3).
    const failed = computeCoverageDiversity({
      stories,
      feeds: [{ id: "f1", sourceId: "bbc-news", enabled: true }, { id: "f3", sourceId: "the-guardian", enabled: false }],
      feedStates: { f1: { lastStatus: "error", consecutiveFailures: 3, lastErrorAt: iso(0), lastSuccessAt: iso(1) }, f3: { lastStatus: "error", consecutiveFailures: 9, lastErrorAt: iso(0) } },
      now,
      policy,
    });
    const feedAlert = failed.alerts.find((a) => a.code === "feed_loss");
    expect(feedAlert?.severity).toBe("critical");
    expect(feedAlert?.key).toBe("bbc-news");
    expect(failed.feedLoss.downFeedIds).toEqual(["f1"]);
    expect(failed.feedLoss.downSourceIds).toEqual(["bbc-news"]); // disabled feed ignored

    // Low-sample alert when fewer than minSample stories.
    const sparse = computeCoverageDiversity({ stories: [stories[2]], feeds: [], now, policy });
    expect(sparse.alerts.map((a) => a.code)).toContain("low_sample");

    // API dashboard + weekly review logging.
    const { req, keys } = await setup();
    const pub = await req("GET", "/api/v1/diversity");
    expect(pub.status).toBe(200);
    expect(pub.json.version).toBe(COVERAGE_DIVERSITY_VERSION);
    expect(pub.json.exposure.byOutlet.length).toBeGreaterThan(0);
    expect(pub.json.exposure.byViewpoint.length).toBeGreaterThan(0);
    expect(pub.json.weeklyReview).toMatchObject({ cadence: "weekly", overdue: true });
    expect(pub.json.review.cadence).toBe("weekly");
    const simulatedApi = await req("GET", "/api/v1/diversity?simulateFeedLoss=bbc-news");
    expect(simulatedApi.status).toBe(200);
    expect(simulatedApi.json.health.simulatedFeedLoss).toBe("bbc-news");
    expect(simulatedApi.json.alerts.some((a: any) => a.code === "feed_loss")).toBe(true);
    // Review logging admin-only.
    expect((await req("POST", "/api/v1/admin/diversity/review", { body: { notes: "x" } })).status).toBe(401);
    expect((await req("POST", "/api/v1/admin/diversity/review", { key: keys.reader, body: { notes: "x" } })).status).toBe(403);
    const logged = await req("POST", "/api/v1/admin/diversity/review", { key: keys.admin, headers: { "X-Request-Id": "trace-div-review-01" }, body: { notes: "Weekly review: BBC feed loss drill; no concentration breach after rebalance." } });
    expect(logged.status).toBe(200);
    expect(logged.json.ok).toBe(true);
    expect(logged.json.review.loggedBy).toBe("opencode");
    expect(logged.json.review.notes).toContain("Weekly review");
    expect(logged.json.review.nextReviewDueAt).toBeTruthy();
    const after = await req("GET", "/api/v1/diversity");
    expect(after.json.weeklyReview.overdue).toBe(false);
    expect(after.json.weeklyReview.lastReviewedAt).toBeTruthy();
    expect(after.json.weeklyReview.lastReview.notes).toContain("Weekly review");
    const audit = await req("GET", "/api/v1/admin/audit/trace/trace-div-review-01", { key: keys.admin });
    expect(audit.json.items.some((e: any) => e.action === "diversity.review_logged" && e.meta?.notes)).toBe(true);
    const doc = readFileSync(path.join(root, "docs/ops/COVERAGE_DIVERSITY.md"), "utf8");
    for (const term of ["PRJ-6193", "coverage-diversity-v1", "simulateFeedLoss", "feed_loss", "diversity.review_logged"]) expect(doc, term).toContain(term);
  });
});

describe("Multi-source outlet ratings with disagreement display (PRJ-6189)", () => {
  it("aggregates multiple raters with range/disagreement, suppresses single-source scores and exposes API", async () => {
    expect(OUTLET_RATING_RECORDS.length).toBeGreaterThanOrEqual(30);
    for (const rec of OUTLET_RATING_RECORDS) {
      expect(rec.ratings.length).toBeGreaterThanOrEqual(2);
      for (const r of rec.ratings) {
        expect(r.raterId).toBeTruthy();
        expect(r.raterName).toBeTruthy();
        expect(r.reviewedAt).toBeTruthy();
        expect(r.score).toBeGreaterThanOrEqual(-100);
        expect(r.score).toBeLessThanOrEqual(100);
      }
    }
    const listed = listOutletRatings({ now: NOW });
    expect(listed.version).toBe(OUTLET_RATINGS_VERSION);
    expect(listed.outlets.length).toBe(OUTLET_RATING_RECORDS.length);
    for (const o of listed.outlets) {
      expect(o.rated, o.sourceId).toBe(true);
      expect(o.singleSource).toBe(false);
      expect(o.sourcesCount).toBeGreaterThanOrEqual(2);
      expect(o.range?.spread).toBeGreaterThanOrEqual(0);
      expect(o.lastReviewedAt).toBeTruthy();
      expect(o.allHaveSourceAndDate).toBe(true);
      expect(o.display.label).toContain("Range");
      expect(o.display.label).toContain("last reviewed");
      expect(o.display.caveat).toContain("not verdicts");
      expect(["low", "moderate", "high"]).toContain(o.disagreement);
    }
    // Single-source ratings are never shown as a numeric fact.
    const single = aggregateOutletRatings("solo", { sourceId: "solo", name: "Solo", dataStatus: "seed_placeholder_pending_external_rater_licensing", ratings: [{ raterId: "only", raterName: "Only Rater", kind: "independent_panel", score: -40, reviewedAt: "2026-12-20T00:00:00Z" }] }, { now: NOW });
    expect(single.rated).toBe(false);
    expect(single.score).toBeNull();
    expect(single.range).toBeNull();
    expect(single.singleSource).toBe(true);
    expect(single.disagreement).toBe("insufficient_sources");
    expect(single.display.label).toContain("not shown as fact");
    const unrated = aggregateOutletRatings("missing", null, { now: NOW });
    expect(unrated).toMatchObject({ rated: false, score: null, dataStatus: "unrated", singleSource: false });
    // Disagreement thresholds.
    const mkRec = (scores: number[]) => ({ sourceId: "x", name: "X", dataStatus: "licensed_rater_data" as const, ratings: scores.map((score, i) => ({ raterId: `r${i}`, raterName: `Rater ${i}`, kind: "independent_panel" as const, score, reviewedAt: "2026-12-20T00:00:00Z" })) });
    expect(aggregateOutletRatings("x", mkRec([0, 10]), { now: NOW }).disagreement).toBe("low");
    expect(aggregateOutletRatings("x", mkRec([-20, 20]), { now: NOW }).disagreement).toBe("moderate");
    const high = aggregateOutletRatings("x", mkRec([-60, 10, 60]), { now: NOW });
    expect(high.disagreement).toBe("high");
    expect(high.score).toBe(10); // median
    expect(high.range).toEqual({ min: -60, max: 60, spread: 120 });
    expect(high.sourcesCount).toBe(3);

    const { req } = await setup();
    const all = await req("GET", "/api/v1/outlet-ratings");
    expect(all.status).toBe(200);
    expect(all.json.version).toBe(OUTLET_RATINGS_VERSION);
    expect(all.json.caveat).toContain("not verdicts");
    expect(all.json.ratedOutletsDisallowed).toBeUndefined();
    const guard = all.json.outlets.find((o: any) => o.sourceId === "the-guardian");
    expect(guard).toMatchObject({ rated: true, sourceId: "the-guardian" });
    expect(guard.ratings.length).toBeGreaterThanOrEqual(2);
    expect(guard.lastReviewedAt).toBeTruthy();
    expect(guard.display.label).toContain("Range");
    const one = await req("GET", "/api/v1/outlet-ratings/the-guardian");
    expect(one.status).toBe(200);
    expect(one.json.sourceId).toBe("the-guardian");
    expect(one.json.range.spread).toBeGreaterThanOrEqual(0);
    expect(one.json.rated).toBe(true);
    expect((await req("GET", "/api/v1/outlet-ratings/not-an-outlet")).status).toBe(404);
    const doc = readFileSync(path.join(root, "docs/legal/OUTLET_RATINGS.md"), "utf8");
    for (const term of ["PRJ-6189", "outlet-ratings-v1", "no single external bias rater", "insufficient_sources", "illustrative", "disagreement"]) expect(doc, term).toContain(term);
  });
});

describe("Moderation transparency report and immutable decision audit log (PRJ-6187)", () => {
  it("logs moderation.decision audit events with slices and reports volumes, overturns and disparity flags", async () => {
    // Pure report: volumes, overturns, slices and a disparity flag.
    const ev = (id: string, ts: string, decision: string, prev: string, next: string, topic: string, leanBand: string, reason = "Policy review outcome") => ({
      ts,
      actor: "opencode",
      action: "moderation.decision",
      targetType: "cluster",
      targetId: id,
      meta: { decision, reason, policyVersion: MODERATION_POLICY_VERSION, previousLifecycle: prev, lifecycle: next, overturned: decision === "clear" && (prev === "quarantined" || prev === "takedown"), slices: { topics: [topic], leanBand, sourceIds: ["bbc-news"] } },
    });
    const events = [
      ev("cl_1", "2026-12-20T10:00:00Z", "quarantine", "active", "quarantined", "politics", "left"),
      ev("cl_2", "2026-12-20T11:00:00Z", "clear", "quarantined", "developing", "politics", "left"),
      ev("cl_3", "2026-12-20T12:00:00Z", "quarantine", "active", "quarantined", "sport", "right"),
      ev("cl_4", "2026-12-20T13:00:00Z", "quarantine", "active", "quarantined", "sport", "right"),
      ev("cl_5", "2026-12-20T14:00:00Z", "quarantine", "active", "quarantined", "sport", "right"),
      ev("cl_6", "2026-12-20T15:00:00Z", "quarantine", "active", "quarantined", "sport", "right"),
      ev("cl_7", "2026-12-20T15:30:00Z", "takedown", "active", "takedown", "sport", "right"),
      ev("cl_8", "2026-12-20T16:00:00Z", "clear", "active", "developing", "sport", "right"),
      ev("cl_9", "2026-12-20T16:30:00Z", "quarantine", "active", "quarantined", "sport", "right"),
      ev("cl_10", "2026-12-20T17:00:00Z", "takedown", "active", "takedown", "sport", "right"),
      ev("cl_old", "2026-10-01T10:00:00Z", "quarantine", "active", "quarantined", "politics", "left"),
      { ts: "2026-12-20T18:00:00Z", actor: "x", action: "claim.create", targetType: "story", targetId: "st_x", meta: {} },
    ];
    const report = buildModerationTransparencyReport({ auditEvents: events, now: new Date("2026-12-28T12:00:00Z"), from: new Date("2026-12-01T00:00:00Z") });
    expect(report.version).toBe(MODERATION_REPORT_VERSION);
    expect(report.policyVersion).toBe(MODERATION_POLICY_VERSION);
    expect(report.immutableAudit.appendOnly).toBe(true);
    expect(report.volumes.totalDecisions).toBe(10); // excludes claim.create and old event outside period
    expect(report.volumes.byAction).toMatchObject({ quarantine: 6, clear: 2, takedown: 2 });
    expect(report.overturns).toMatchObject({ count: 1 });
    expect(report.overturns.rate).toBe(0.1);
    expect(report.policyCompliance).toEqual({ allDecisionsHaveReason: true, allDecisionsHavePolicyVersion: true, decisionCount: 10 });
    // Politics: 2 decisions, 1 overturn (50%) vs 10% overall -> disparity flag. Sport: 8 decisions, 0 overturns.
    const politics = report.slices.byTopic.find((s) => s.key === "politics")!;
    expect(politics).toMatchObject({ decisions: 2, overturns: 1, disparityFlag: true });
    expect(report.disparityFlags.some((f) => f.dimension === "topic" && f.key === "politics")).toBe(true);
    expect(report.slices.byTopic.find((s) => s.key === "sport")).toMatchObject({ decisions: 8, overturns: 0, disparityFlag: false });
    expect(report.slices.byLeanBand.find((s) => s.key === "left")?.decisions).toBe(2);
    expect(report.slices.bySource[0]).toMatchObject({ key: "bbc-news", decisions: 10 });
    // Missing reason / policy are surfaced in compliance.
    const incomplete = buildModerationTransparencyReport({ auditEvents: [{ ts: "2026-12-20T10:00:00Z", actor: "x", action: "moderation.decision", targetType: "cluster", targetId: "cl_x", meta: { decision: "quarantine" } }], now: new Date("2026-12-28T12:00:00Z") });
    expect(incomplete.policyCompliance).toMatchObject({ allDecisionsHaveReason: false, allDecisionsHavePolicyVersion: false });

    // API: decisions via review endpoint -> audit trace -> public/admin reports.
    const { store, pipeline, req, keys } = await setup();
    const activeClusters = pipeline.clusters.filter((c) => c.lifecycle !== "quarantined" && c.lifecycle !== "takedown");
    expect(activeClusters.length).toBeGreaterThanOrEqual(3);
    const [c1, c2, c3] = activeClusters;
    const r1 = await req("POST", `/api/v1/admin/review/${c1.id}`, { key: keys.admin, headers: { "X-Request-Id": "trace-mod-0001" }, body: { action: "quarantine", reason: "Risk flag needs human check" } });
    expect(r1.status).toBe(200);
    expect(r1.json).toMatchObject({ action: "quarantine", lifecycle: "quarantined", policyVersion: MODERATION_POLICY_VERSION, previousLifecycle: c1.lifecycle, overturned: false, reviewedBy: "opencode" });
    const r2 = await req("POST", `/api/v1/admin/review/${c1.id}`, { key: keys.admin, headers: { "X-Request-Id": "trace-mod-0001" }, body: { action: "clear", reason: "Overturned after human review" } });
    expect(r2.json).toMatchObject({ action: "clear", lifecycle: "developing", previousLifecycle: "quarantined", overturned: true });
    const r3 = await req("POST", `/api/v1/admin/review/${c2.id}`, { key: keys.admin, headers: { "X-Request-Id": "trace-mod-0001" }, body: { action: "quarantine", reason: "Second review quarantine" } });
    const r4 = await req("POST", `/api/v1/admin/review/${c2.id}`, { key: keys.admin, body: { action: "takedown", reason: "Escalated takedown" } });
    await req("POST", `/api/v1/admin/review/${c3.id}`, { key: keys.admin, body: { action: "clear", reason: "Routine clear" } });
    expect([r3.status, r4.status]).toEqual([200, 200]);
    const trace = await req("GET", "/api/v1/admin/audit/trace/trace-mod-0001", { key: keys.admin });
    const modEvents = trace.json.items.filter((e: any) => e.action === "moderation.decision");
    expect(modEvents.length).toBe(3);
    for (const e of modEvents) {
      expect(e.meta.reason).toBeTruthy();
      expect(e.meta.policyVersion).toBe(MODERATION_POLICY_VERSION);
      expect(Array.isArray(e.meta.slices.sourceIds)).toBe(true);
      expect(Array.isArray(e.meta.slices.topics)).toBe(true);
      expect(["left", "centre", "right", "unknown"]).toContain(e.meta.slices.leanBand);
    }
    expect(modEvents.find((e: any) => e.meta.overturned === true)?.meta.previousLifecycle).toBe("quarantined");
    // Public report: actor names redacted; aggregate counts present.
    const pub = await req("GET", "/api/v1/moderation/report?days=30");
    expect(pub.status).toBe(200);
    expect(pub.json.version).toBe(MODERATION_REPORT_VERSION);
    expect(pub.json.volumes.totalDecisions).toBe(5);
    expect(pub.json.volumes.byAction).toMatchObject({ quarantine: 2, clear: 2, takedown: 1 });
    expect(pub.json.overturns.count).toBe(1);
    expect(pub.json.overturns.rate).toBe(0.2);
    expect(pub.json.policyCompliance).toMatchObject({ allDecisionsHaveReason: true, allDecisionsHavePolicyVersion: true });
    expect(pub.json.slices.byTopic.length).toBeGreaterThan(0);
    expect(pub.json.slices.byLeanBand.length).toBeGreaterThan(0);
    expect(pub.json.slices.bySource.some((s: any) => s.key === "bbc-news")).toBe(true);
    expect(pub.json.entriesPublished).toBe(5);
    expect(pub.json.entries.every((e: any) => !("actor" in e))).toBe(true);
    expect(pub.text).not.toContain('"actor":"opencode"');
    // Admin report: full entries with actor; admin-only.
    expect((await req("GET", "/api/v1/admin/moderation/report")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/moderation/report", { key: keys.reader })).status).toBe(403);
    const adm = await req("GET", "/api/v1/admin/moderation/report?days=30", { key: keys.admin });
    expect(adm.status).toBe(200);
    expect(adm.json.entries.length).toBe(5);
    expect(adm.json.entries.every((e: any) => e.actor === "opencode")).toBe(true);
    expect(adm.json.immutableAudit.appendOnly).toBe(true);
    const allEvents = await store.listAuditEvents(500, { action: "moderation.decision" });
    expect(allEvents.length).toBe(5);
    const doc = readFileSync(path.join(root, "docs/legal/MODERATION_TRANSPARENCY_REPORT.md"), "utf8");
    for (const term of ["PRJ-6187", "moderation-policy-v1", "moderation.decision", "append-only", "disparity", "Report template"]) expect(doc, term).toContain(term);
  });
});

describe("Outlet correction and bias-label appeal process (PRJ-6192)", () => {
  it("verifies publisher-domain contacts, enforces published SLA and records decisions + label history", async () => {
    // Contact verification + SLA helpers.
    expect(verifyOutletContact("bbc-news", "editor@bbc.co.uk", SOURCE_REGISTRY_SEED.publishers).verified).toBe(true);
    expect(verifyOutletContact("bbc-news", "press@news.bbc.co.uk", SOURCE_REGISTRY_SEED.publishers).verified).toBe(true);
    expect(verifyOutletContact("bbc-news", "random@gmail.com", SOURCE_REGISTRY_SEED.publishers)).toMatchObject({ verified: false });
    expect(verifyOutletContact("bbc-news", "random@gmail.com", SOURCE_REGISTRY_SEED.publishers).reason).toContain("Free-mail");
    expect(verifyOutletContact("bbc-news", "editor@bbc.com", SOURCE_REGISTRY_SEED.publishers).verified).toBe(false);
    expect(verifyOutletContact("not-a-publisher", "editor@bbc.co.uk", SOURCE_REGISTRY_SEED.publishers).verified).toBe(false);
    expect(verifyOutletContact("the-guardian", "desk@guardian-news.example", SOURCE_REGISTRY_SEED.publishers, { OUTLET_CONTACT_DOMAINS: JSON.stringify({ "the-guardian": ["guardian-news.example"] }) }).verified).toBe(true);
    expect(appealSlaHours({})).toBe(120);
    expect(appealSlaHours({ APPEAL_SLA_HOURS: "48" })).toBe(48);
    const due = appealSlaDue("2026-12-28T10:00:00.000Z", 120);
    expect(due).toBe("2027-01-02T10:00:00.000Z");
    expect(appealSlaState({ createdAt: "2026-12-28T10:00:00.000Z", resolvedAt: null, slaDueAt: due }, new Date("2026-12-29T10:00:00Z"))).toMatchObject({ overdue: false, met: null, hoursRemaining: 96 });
    expect(appealSlaState({ createdAt: "2026-12-28T10:00:00.000Z", resolvedAt: null, slaDueAt: due }, new Date("2027-01-03T10:00:00Z"))).toMatchObject({ overdue: true, met: null });
    expect(appealSlaState({ createdAt: "2026-12-28T10:00:00.000Z", resolvedAt: "2026-12-30T10:00:00.000Z", slaDueAt: due }, new Date("2026-12-30T10:00:00Z"))).toMatchObject({ met: true, overdue: false });
    expect(appealSlaState({ createdAt: "2026-12-28T10:00:00.000Z", resolvedAt: "2027-01-05T10:00:00.000Z", slaDueAt: due }, new Date("2027-01-05T10:00:00Z"))).toMatchObject({ met: false });

    const { req, keys, clock, pipeline } = await setup();
    // Published SLA.
    const slaRes = await req("GET", "/api/v1/outlet-appeals/sla");
    expect(slaRes.status).toBe(200);
    expect(slaRes.json).toMatchObject({ version: OUTLET_APPEAL_SLA_SUMMARY.version, slaHours: 120, defaultSlaHours: 120 });
    expect(slaRes.json.description).toContain("appeal");
    expect(slaRes.json.types).toEqual(["label", "ownership", "inclusion", "correction"]);
    const cluster = pipeline.clusters[0];
    // Validation + contact verification rejections.
    expect((await req("POST", "/api/v1/outlet-appeals", { body: { sourceId: "bbc-news", contactEmail: "x@gmail.com", type: "label", statement: "We dispute this label strongly." } })).status).toBe(400);
    expect((await req("POST", "/api/v1/outlet-appeals", { body: { sourceId: "bbc-news", contactEmail: "editor@bbc.co.uk", type: "label", statement: "short" } })).status).toBe(400);
    expect((await req("POST", "/api/v1/outlet-appeals", { body: { sourceId: "bbc-news", contactEmail: "editor@bbc.co.uk", type: "label", statement: "We dispute this label strongly.", evidenceUrls: ["http://insecure.example/x"] } })).status).toBe(400);
    expect((await req("POST", "/api/v1/outlet-appeals", { body: { sourceId: "bbc-news", contactEmail: "editor@bbc.co.uk", type: "bogus", statement: "We dispute this label strongly." } })).status).toBe(400);
    // Verified submission.
    const created = await req("POST", "/api/v1/outlet-appeals", {
      headers: { "X-Request-Id": "trace-appeal-0001" },
      body: { sourceId: "bbc-news", contactEmail: "editor@bbc.co.uk", type: "label", clusterId: cluster.id, statement: "We dispute the bias label on this cluster; our standards note is attached.", evidenceUrls: ["https://www.bbc.co.uk/editorialguidelines/"] },
    });
    expect(created.status).toBe(201);
    expect(created.json.ok).toBe(true);
    const appeal = created.json.appeal;
    expect(appeal).toMatchObject({ sourceId: "bbc-news", type: "label", clusterId: cluster.id, status: "submitted", action: null, resolution: null, contactVerified: true, contactDomain: "bbc.co.uk", slaHours: 120 });
    expect(appeal.appealId).toMatch(/^apl_/);
    expect(appeal.contactEmail).toBeUndefined(); // public view does not leak email
    expect(appeal.slaDueAt).toBe(new Date(NOW.getTime() + 120 * 3600_000).toISOString());
    expect(created.json.sla).toMatchObject({ met: null, overdue: false });
    expect(created.json.slaPolicy.slaHours).toBe(120);
    expect(JSON.stringify(created.json)).not.toContain("editor@bbc.co.uk");
    const tracked = await req("GET", `/api/v1/outlet-appeals/${appeal.appealId}`);
    expect(tracked.status).toBe(200);
    expect(tracked.json).toMatchObject({ appealId: appeal.appealId, status: "submitted", contactDomain: "bbc.co.uk" });
    // Admin list gating + visibility (admin sees contact email).
    expect((await req("GET", "/api/v1/admin/outlet-appeals")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/outlet-appeals", { key: keys.reader })).status).toBe(403);
    const adminList = await req("GET", "/api/v1/admin/outlet-appeals", { key: keys.admin });
    expect(adminList.status).toBe(200);
    expect(adminList.json.counts).toMatchObject({ total: 1, submitted: 1, resolved: 0 });
    expect(adminList.json.appeals[0].contactEmail).toBe("editor@bbc.co.uk");
    // Decision validation + admin decision (drill: resolved within SLA).
    expect((await req("POST", `/api/v1/admin/outlet-appeals/${appeal.appealId}/decide`, { body: { action: "correct", resolution: "ok" } })).status).toBe(401);
    expect((await req("POST", `/api/v1/admin/outlet-appeals/${appeal.appealId}/decide`, { key: keys.reader, body: { action: "correct", resolution: "Resolved after review" } })).status).toBe(403);
    expect((await req("POST", `/api/v1/admin/outlet-appeals/${appeal.appealId}/decide`, { key: keys.admin, body: { action: "invalid", resolution: "Resolved after review" } })).status).toBe(400);
    expect((await req("POST", `/api/v1/admin/outlet-appeals/${appeal.appealId}/decide`, { key: keys.admin, body: { action: "correct", resolution: "short" } })).status).toBe(400);
    const decided = await req("POST", `/api/v1/admin/outlet-appeals/${appeal.appealId}/decide`, { key: keys.admin, headers: { "X-Request-Id": "trace-appeal-decide-01" }, body: { action: "correct", resolution: "Label adjusted after reviewing the publisher evidence." } });
    expect(decided.status).toBe(200);
    expect(decided.json.ok).toBe(true);
    expect(decided.json.labelChanged).toBe(true);
    expect(decided.json.appeal).toMatchObject({ status: "resolved", action: "correct", reviewer: "opencode", resolution: "Label adjusted after reviewing the publisher evidence." });
    expect(decided.json.appeal.resolvedAt).toBeTruthy();
    expect(decided.json.sla).toMatchObject({ met: true, overdue: false });
    expect((await req("POST", `/api/v1/admin/outlet-appeals/${appeal.appealId}/decide`, { key: keys.admin, body: { action: "reject", resolution: "Duplicate decision attempt" } })).status).toBe(409);
    // History: appeals + label/correction history show the label change and audit trail.
    const history = await req("GET", "/api/v1/outlet-appeals/history/bbc-news");
    expect(history.status).toBe(200);
    expect(history.json.sourceId).toBe("bbc-news");
    expect(history.json.appeals.length).toBe(1);
    expect(history.json.appeals[0]).toMatchObject({ action: "correct", status: "resolved", resolution: "Label adjusted after reviewing the publisher evidence." });
    expect(history.json.counts.appeals).toBe(1);
    expect(history.json.corrections).toEqual([]);
    const trace = await req("GET", "/api/v1/admin/audit/trace/trace-appeal-decide-01", { key: keys.admin });
    expect(trace.json.items.some((e: any) => e.action === "outlet.appeal_decided" && e.meta?.labelChanged === true && e.meta?.slaMet === true)).toBe(true);
    // History labelHistory includes the appeal decision.
    expect(history.json.labelHistory.some((h: any) => h.action === "outlet.appeal_decided")).toBe(true);
    // SLA overdue path: submit another appeal, advance clock past SLA, resolve late -> met false + overdue true.
    const second = await req("POST", "/api/v1/outlet-appeals", { body: { sourceId: "the-guardian", contactEmail: "desk@theguardian.com", type: "correction", statement: "Please review the headline correction on this story.", storyId: pipeline.stories[0].id } });
    expect(second.status).toBe(201);
    const id2 = second.json.appeal.appealId;
    clock.now = new Date(NOW.getTime() + 121 * 3600_000);
    const overdue = await req("GET", `/api/v1/outlet-appeals/${id2}`);
    expect(overdue.json.sla.overdue).toBe(true);
    expect(overdue.json.sla.met).toBeNull();
    expect(overdue.json.sla.hoursRemaining).toBeLessThan(0);
    const late = await req("POST", `/api/v1/admin/outlet-appeals/${id2}/decide`, { key: keys.admin, body: { action: "reject", resolution: "Reviewed late; no correction warranted after checking the source." } });
    expect(late.status).toBe(200);
    expect(late.json.appeal.status).toBe("rejected");
    expect(late.json.labelChanged).toBe(false);
    expect(late.json.sla.met).toBe(false);
    const listAfter = await req("GET", "/api/v1/admin/outlet-appeals?status=rejected", { key: keys.admin });
    expect(listAfter.json.appeals.length).toBe(1);
    expect(listAfter.json.appeals[0].sla.met).toBe(false);
    const doc = readFileSync(path.join(root, "docs/legal/OUTLET_APPEALS.md"), "utf8");
    for (const term of ["PRJ-6192", "120 hours", "verifyOutletContact", "CONTACT_NOT_VERIFIED", "outlet_appeals", "history", "SLA"]) expect(doc, term).toContain(term);
  });
});

describe("Ranking quality metrics and experiment template guardrails (PRJ-6207)", () => {
  it("publishes north-star metric definitions and requires diversity/correction guardrails (CTR guardrail only)", async () => {
    const spec = RANKING_QUALITY_SPEC;
    expect(spec.version).toBe(RANKING_QUALITY_VERSION);
    expect(spec.northStar.map((m) => m.id)).toEqual(["cluster_comprehension", "source_diversity", "correction_rate"]);
    expect(spec.northStar.every((m) => m.definition.length > 20 && m.target.length > 5 && m.source.length > 5)).toBe(true);
    expect(spec.guardrails.find((g) => g.id === "ctr")?.rule).toContain("never be the primary");
    const def = defaultExperimentTemplate();
    expect(validateExperimentTemplate(def)).toMatchObject({ ok: true, errors: [], rules: { primaryMetricMustBeNorthStar: true, ctrGuardrailOnly: true, diversityGuardrailRequired: true, correctionGuardrailRequired: true } });
    expect(validateExperimentTemplate(def).template?.primaryMetric).toBe("cluster_comprehension");
    // CTR primary rejected.
    const ctrPrimary = validateExperimentTemplate({ ...def, primaryMetric: "ctr" });
    expect(ctrPrimary.ok).toBe(false);
    expect(ctrPrimary.errors.join(" ")).toContain("guardrail metric only");
    expect(ctrPrimary.template).toBeNull();
    // Guardrails required.
    const noDiversity = validateExperimentTemplate({ ...def, guardrails: { ...def.guardrails, sourceDiversity: undefined } });
    expect(noDiversity.ok).toBe(false);
    expect(noDiversity.errors.join(" ")).toContain("sourceDiversity is required");
    const noCorrection = validateExperimentTemplate({ ...def, guardrails: { ...def.guardrails, correctionRate: undefined } });
    expect(noCorrection.ok).toBe(false);
    expect(noCorrection.errors.join(" ")).toContain("correctionRate is required");
    // Stop conditions required, fairness review literal true, unknown fields rejected.
    expect(validateExperimentTemplate({ ...def, stopConditions: [] }).ok).toBe(false);
    expect(validateExperimentTemplate({ ...def, fairnessReviewRequired: false }).ok).toBe(false);
    expect(validateExperimentTemplate({ ...def, surpriseMetric: 1 }).ok).toBe(false);
    // Optional CTR guardrail allowed but not required.
    const { ctr: _omit, ...guardrailsWithoutCtr } = def.guardrails;
    expect(validateExperimentTemplate({ ...def, guardrails: guardrailsWithoutCtr }).ok).toBe(true);

    const { req, keys } = await setup();
    expect((await req("GET", "/api/v1/admin/experiments/template")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/experiments/template", { key: keys.reader })).status).toBe(403);
    const got = await req("GET", "/api/v1/admin/experiments/template", { key: keys.admin });
    expect(got.status).toBe(200);
    expect(got.json.version).toBe(RANKING_QUALITY_VERSION);
    expect(got.json.northStar.length).toBe(3);
    expect(got.json.defaultTemplate).toMatchObject({ primaryMetric: "cluster_comprehension", fairnessReviewRequired: true });
    expect(got.json.defaultTemplate.guardrails.sourceDiversity).toBeTruthy();
    expect(got.json.defaultTemplate.guardrails.correctionRate).toBeTruthy();
    expect((await req("POST", "/api/v1/admin/experiments/validate", { body: def })).status).toBe(401);
    expect((await req("POST", "/api/v1/admin/experiments/validate", { key: keys.reader, body: def })).status).toBe(403);
    const valid = await req("POST", "/api/v1/admin/experiments/validate", { key: keys.admin, body: def });
    expect(valid.status).toBe(200);
    expect(valid.json).toMatchObject({ version: RANKING_QUALITY_VERSION, ok: true, errors: [] });
    expect(valid.json.template.primaryMetric).toBe("cluster_comprehension");
    const invalid = await req("POST", "/api/v1/admin/experiments/validate", { key: keys.admin, body: { ...def, primaryMetric: "ctr" } });
    expect(invalid.status).toBe(200);
    expect(invalid.json.ok).toBe(false);
    expect(invalid.json.errors.join(" ")).toContain("guardrail metric only");
    const doc = readFileSync(path.join(root, "docs/ops/RANKING_QUALITY_METRICS.md"), "utf8");
    for (const term of ["PRJ-6207", "ranking-quality-v1", "North-star", "cluster_comprehension", "source_diversity", "correction_rate", "guardrail only", "sourceDiversity", "correctionRate", "fairnessReviewRequired"]) expect(doc, term).toContain(term);
  });
});
