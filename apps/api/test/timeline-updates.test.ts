import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  TIMELINE_EVENTS_VERSION,
  MATERIAL_CHANGE_VERSION,
  WHAT_CHANGED_VERSION,
  UPDATES_FEED_VERSION,
  HISTORICAL_LINKS_VERSION,
  CLUSTER_SNAPSHOT_VERSION,
  parseEventDate,
  extractTimelineEvents,
  detectMaterialChange,
  buildWhatChanged,
  buildUpdateEventFromChange,
  buildCorrectionUpdateEvent,
  paginateUpdatesFeed,
  linkHistoricalContext,
  extractEntities,
  parseClusterSnapshotInput,
  type ClusterVersionSnapshot,
  type UpdateEvent,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

const snapshot = (over: Partial<ClusterVersionSnapshot> = {}): ClusterVersionSnapshot => ({
  version: MATERIAL_CHANGE_VERSION,
  clusterId: "cl_test001",
  snapshotVersion: 1,
  capturedAt: "2026-12-28T10:00:00.000Z",
  headline: "Council approves river plan",
  claims: [
    { id: "c1", text: "The council approved the plan.", verdict: "unverified" },
    { id: "c2", text: "Funding is £10m." },
  ],
  numbers: [{ key: "funding", value: "£10m" }],
  verdicts: [],
  lifecycle: "active",
  topics: ["politics", "climate"],
  entities: ["Example Council"],
  sourceIds: ["bbc-news", "guardian"],
  ...over,
});

describe("Story timeline event extraction (PRJ-5700)", () => {
  it("parses explicit dates and fallback publish times, dedupes repeated reporting and orders by event time", () => {
    expect(parseEventDate("On 12 March 2026 the council voted")).toBe("2026-03-12");
    expect(parseEventDate("March 12, 2026 vote")).toBe("2026-03-12");
    expect(parseEventDate("2026-03-12T10:00:00Z")).toBe("2026-03-12");
    expect(parseEventDate("05/01/2026")).toBe("2026-01-05");
    expect(parseEventDate("no date here")).toBeNull();
    expect(TIMELINE_EVENTS_VERSION).toBe("timeline-events-v1");
    const events = extractTimelineEvents({
      clusterId: "cl_test001",
      members: [
        { id: "st_late", sourceId: "guardian", headline: "Council approves plan on 12 March 2026", excerpt: "The council approved the plan on 12 March 2026.", url: "https://example.test/late", publishedAt: "2026-03-13T09:00:00Z" },
        { id: "st_early_b", sourceId: "bbc-news", headline: "Mayor opens bridge on 5 January 2026", excerpt: "The mayor opened the bridge on 5 January 2026.", url: "https://example.test/a", publishedAt: "2026-03-11T08:00:00Z" },
        { id: "st_dup", sourceId: "ap", headline: "Mayor opens bridge", excerpt: "The mayor opened the bridge on 5 January 2026.", url: "https://example.test/b", publishedAt: "2026-03-12T08:00:00Z" },
        { id: "st_fallback", sourceId: "ap", headline: "Minister comments on plan", excerpt: "Minister comments on plan with no date.", url: "https://example.test/c", publishedAt: "2026-01-10T12:00:00Z" },
        { id: "st_nodate", sourceId: "ap", headline: "Undated brief", excerpt: "No date and no publish time.", publishedAt: null },
      ],
    });
    expect(events.map((e) => e.eventDate)).toEqual(["2026-01-05", "2026-01-10", "2026-03-12"]);
    expect(events.every((e) => e.clusterId === "cl_test001" && e.citations.length >= 1)).toBe(true);
    const bridge = events[0];
    expect(bridge.version).toBe(TIMELINE_EVENTS_VERSION);
    expect(bridge.citations.map((c) => c.memberId)).toEqual(["st_dup", "st_early_b"]); // two outlets deduped
    expect(bridge.citations.map((c) => c.sourceId)).toEqual(["ap", "bbc-news"]);
    expect(bridge.provenance).toMatchObject({ method: "date-parsing", ruleVersion: TIMELINE_EVENTS_VERSION, inputMemberIds: ["st_dup", "st_early_b"] });
    expect(bridge.confidence).toBeGreaterThan(0.7);
    expect(bridge.eventId).toMatch(/^evt_[a-z0-9]{16}$/);
    const fallback = events[1];
    expect(fallback.provenance.method).toBe("publish-time-fallback");
    expect(fallback.eventDate).toBe("2026-01-10");
    const vote = events[2];
    expect(vote.citations).toHaveLength(1);
    expect(vote.title).toBe("Council approves plan on 12 March 2026");
    // Deterministic and idempotent rerun.
    const again = extractTimelineEvents({
      clusterId: "cl_test001",
      members: [
        { id: "st_late", sourceId: "guardian", headline: "Council approves plan on 12 March 2026", excerpt: "The council approved the plan on 12 March 2026.", url: "https://example.test/late", publishedAt: "2026-03-13T09:00:00Z" },
        { id: "st_early_b", sourceId: "bbc-news", headline: "Mayor opens bridge on 5 January 2026", excerpt: "The mayor opened the bridge on 5 January 2026.", url: "https://example.test/a", publishedAt: "2026-03-11T08:00:00Z" },
        { id: "st_dup", sourceId: "ap", headline: "Mayor opens bridge", excerpt: "The mayor opened the bridge on 5 January 2026.", url: "https://example.test/b", publishedAt: "2026-03-12T08:00:00Z" },
        { id: "st_fallback", sourceId: "ap", headline: "Minister comments on plan", excerpt: "Minister comments on plan with no date.", url: "https://example.test/c", publishedAt: "2026-01-10T12:00:00Z" },
      ],
    });
    expect(again.map((e) => e.eventId)).toEqual(events.map((e) => e.eventId));
    expect(extractTimelineEvents({ clusterId: "cl_empty", members: [] })).toEqual([]);
  });
});

describe("Material-change detection and what-changed summaries (PRJ-5701, PRJ-5702)", () => {
  it("classifies claims/numbers/verdicts changes as material with reasons and ignores cosmetic/format-only edits", () => {
    expect(MATERIAL_CHANGE_VERSION).toBe("material-change-v1");
    const prev = snapshot();
    const sameFormat = snapshot({ snapshotVersion: 2, headline: "council approves river plan!", numbers: [{ key: "funding", value: "£10m" }] });
    const cosmetic = detectMaterialChange(prev, sameFormat);
    expect(cosmetic).toMatchObject({ version: MATERIAL_CHANGE_VERSION, material: false, cosmetic: true, changeCount: 0, reasons: [] });
    expect(cosmetic.changes.headlineChanged).toBe(true);
    expect(buildUpdateEventFromChange({ assessment: cosmetic, previous: prev, next: sameFormat })).toBeNull();

    const formatOnly = detectMaterialChange({ ...prev, numbers: [{ key: "funding", value: "1,000" }] }, { ...prev, snapshotVersion: 2, numbers: [{ key: "funding", value: "1000" }] });
    expect(formatOnly).toMatchObject({ material: false, cosmetic: false, changeCount: 0 });

    const next = snapshot({
      snapshotVersion: 3,
      capturedAt: "2026-12-28T11:00:00.000Z",
      headline: "Council approves expanded river plan",
      claims: [
        { id: "c1", text: "The council approved the expanded plan.", verdict: "supported" },
        { id: "c3", text: "Works begin in April." },
      ],
      numbers: [{ key: "funding", value: "£12m" }, { key: "homes", value: 500 }],
      lifecycle: "developing",
    });
    const mat = detectMaterialChange(prev, next);
    expect(mat.material).toBe(true);
    expect(mat.cosmetic).toBe(false);
    expect(mat.reasons.map((r) => r.type).sort()).toEqual(["claim_added", "claim_changed", "claim_removed", "lifecycle_changed", "number_added", "number_changed", "verdict_moved"].sort());
    expect(mat.changes).toMatchObject({ claimsAdded: ["c3"], claimsRemoved: ["c2"], claimsChanged: ["c1"], numbersAdded: ["homes"], numbersRemoved: [], numbersChanged: ["funding"], verdictsMoved: ["c1"], lifecycleChanged: true });
    expect(mat.reasons.find((r) => r.type === "verdict_moved")).toMatchObject({ claimId: "c1", before: "unverified", after: "supported" });
    expect(mat.reasons.find((r) => r.type === "number_changed")).toMatchObject({ key: "funding", before: "£10m", after: "£12m" });
    expect(mat.provenance).toMatchObject({ ruleVersion: MATERIAL_CHANGE_VERSION, inputs: { fromVersion: 1, toVersion: 3 } });
    expect(() => detectMaterialChange(prev, { ...next, clusterId: "cl_other" })).toThrow(/different clusters/);

    const event = buildUpdateEventFromChange({ assessment: mat, previous: prev, next });
    expect(event).toMatchObject({
      version: UPDATES_FEED_VERSION,
      eventId: expect.stringMatching(/^upd_[a-z0-9]{16}$/),
      clusterId: "cl_test001",
      kind: "verdict_move",
      eventAt: next.capturedAt,
      topics: ["politics", "climate"],
      entities: ["Example Council"],
      provenance: { ruleVersion: UPDATES_FEED_VERSION, fromVersion: 1, toVersion: 3 },
    } as any);
    expect(event!.citations.map((c) => c.sourceId)).toEqual(["bbc-news", "guardian"]);
    expect(event!.reasons.length).toBe(7);

    // What-changed: exact seeded changes, explicit no-material-change variants.
    const v1 = prev;
    const v2 = snapshot({ snapshotVersion: 2, capturedAt: "2026-12-28T11:00:00.000Z", claims: [...prev.claims, { id: "c3", text: "New claim." }], numbers: [...prev.numbers, { key: "homes", value: 500 }] });
    const cosmeticNext = snapshot({ ...v2, snapshotVersion: 3, capturedAt: "2026-12-28T12:00:00.000Z", headline: "COUNCIL APPROVES RIVER PLAN!" });
    expect(WHAT_CHANGED_VERSION).toBe("what-changed-v1");
    const sinceEarly = buildWhatChanged({ clusterId: "cl_test001", versions: [v1, v2, cosmeticNext], since: "2026-12-28T10:30:00.000Z" });
    expect(sinceEarly).toMatchObject({ version: WHAT_CHANGED_VERSION, fromVersion: 1, toVersion: 3, hasMaterialChanges: true, noMaterialChange: false, cosmeticOnly: false });
    expect(sinceEarly.materialChanges.map((m) => m.type).sort()).toEqual(["claim_added", "number_added"]);
    expect(sinceEarly.materialChanges.map((m) => m.claimId ?? m.key)).toEqual(expect.arrayContaining(["c3", "homes"]));
    expect(sinceEarly.summary).toContain("2 material change(s) from v1 to v3");
    const sinceV2 = buildWhatChanged({ clusterId: "cl_test001", versions: [v1, v2, cosmeticNext], since: "2026-12-28T11:30:00.000Z" });
    expect(sinceV2).toMatchObject({ fromVersion: 2, toVersion: 3, hasMaterialChanges: false, noMaterialChange: true, cosmeticOnly: true });
    expect(sinceV2.materialChanges).toEqual([]);
    expect(sinceV2.summary).toContain("cosmetic edit only");
    const sinceFuture = buildWhatChanged({ clusterId: "cl_test001", versions: [v1, v2], since: "2026-12-29T00:00:00.000Z" });
    expect(sinceFuture).toMatchObject({ fromVersion: 2, toVersion: 2, hasMaterialChanges: false, noMaterialChange: true });
    expect(sinceFuture.summary).toContain("No material change since");
    const empty = buildWhatChanged({ clusterId: "cl_test001", versions: [] });
    expect(empty).toMatchObject({ fromVersion: null, toVersion: null, noMaterialChange: true, materialChanges: [] });
    expect(empty.summary).toContain("No material change");
    expect(() => buildWhatChanged({ clusterId: "cl_test001", versions: [], since: "nonsense" })).toThrow(/Invalid since/);
  });
});

describe("Updates feed pagination and corrections (PRJ-5704)", () => {
  const ev = (id: string, at: string, kind: UpdateEvent["kind"], topics: string[], entities: string[]): UpdateEvent => ({
    version: UPDATES_FEED_VERSION,
    eventId: id,
    clusterId: "cl_test001",
    eventAt: at,
    eventDate: at.slice(0, 10),
    kind,
    title: `Event ${id}`,
    summary: `Summary ${id}`,
    reasons: [],
    topics,
    entities,
    citations: [{ memberId: "m1", sourceId: "bbc-news", headline: "Headline", url: null, publishedAt: at }],
    idempotencyKey: id,
    provenance: { ruleVersion: UPDATES_FEED_VERSION },
  });

  it("paginates newest-first with stable cursor (no duplicates or gaps), filters and dedupes idempotent event IDs", () => {
    expect(UPDATES_FEED_VERSION).toBe("updates-feed-v1");
    const events = [
      ev("upd_e1", "2026-12-28T10:00:00.000Z", "material_change", ["politics"], ["Council"]),
      ev("upd_e2", "2026-12-28T11:00:00.000Z", "verdict_move", ["politics", "health"], ["NHS"]),
      ev("upd_e3", "2026-12-28T11:00:00.000Z", "correction", ["world"], ["Agency"]),
      ev("upd_e4", "2026-12-28T12:00:00.000Z", "material_change", ["health"], ["NHS"]),
      ev("upd_e5", "2026-12-28T09:00:00.000Z", "timeline_event", ["world"], ["Agency"]),
      ev("upd_e2", "2026-12-28T11:00:00.000Z", "verdict_move", ["politics", "health"], ["NHS"]), // duplicate id
    ];
    const page1 = paginateUpdatesFeed(events, { limit: 2 });
    expect(page1).toMatchObject({ version: UPDATES_FEED_VERSION, count: 2, totalMatched: 5, hasMore: true, limit: 2, filters: { topic: null, entity: null } });
    expect(page1.events.map((e) => e.eventId)).toEqual(["upd_e4", "upd_e3"]);
    expect(page1.nextCursor).toBe("2026-12-28T11:00:00.000Z|upd_e3");
    const page2 = paginateUpdatesFeed(events, { limit: 2, cursor: page1.nextCursor });
    expect(page2.events.map((e) => e.eventId)).toEqual(["upd_e2", "upd_e1"]);
    expect(page2.hasMore).toBe(true);
    const page3 = paginateUpdatesFeed(events, { limit: 2, cursor: page2.nextCursor });
    expect(page3.events.map((e) => e.eventId)).toEqual(["upd_e5"]);
    expect(page3.hasMore).toBe(false);
    expect(page3.nextCursor).toBeNull();
    const all = [...page1.events, ...page2.events, ...page3.events].map((e) => e.eventId);
    expect(new Set(all).size).toBe(5);
    expect(all).toEqual(["upd_e4", "upd_e3", "upd_e2", "upd_e1", "upd_e5"]);
    // Replaying page2 from same cursor returns identical ids (no duplicates/gaps).
    expect(paginateUpdatesFeed(events, { limit: 2, cursor: page1.nextCursor }).events.map((e) => e.eventId)).toEqual(["upd_e2", "upd_e1"]);
    // Filters.
    const health = paginateUpdatesFeed(events, { topic: "health", limit: 10 });
    expect(health.events.map((e) => e.eventId)).toEqual(["upd_e4", "upd_e2"]);
    expect(health.totalMatched).toBe(2);
    const nhs = paginateUpdatesFeed(events, { entity: "nhs", limit: 10 });
    expect(nhs.events.map((e) => e.eventId)).toEqual(["upd_e4", "upd_e2"]);
    expect(paginateUpdatesFeed(events, { topic: "none" })).toMatchObject({ count: 0, totalMatched: 0, hasMore: false, nextCursor: null });
    expect(() => paginateUpdatesFeed(events, { cursor: "bad" })).toThrow(/Invalid updates cursor/);
    expect(paginateUpdatesFeed(events, { limit: 999 }).limit).toBe(100);
    // Correction event helper is deterministic/idempotent.
    const c1 = buildCorrectionUpdateEvent({ correctionId: "cor_1", clusterId: "cl_test001", sourceId: "bbc-news", eventAt: "2026-12-28T12:00:00.000Z", title: "Corrected headline", note: "Fixed figure", topics: ["politics"], entities: ["Council"] });
    const c2 = buildCorrectionUpdateEvent({ correctionId: "cor_1", clusterId: "cl_test001", sourceId: "bbc-news", eventAt: "2026-12-28T12:00:00.000Z", title: "Other", note: "Other" });
    expect(c1).toMatchObject({ version: UPDATES_FEED_VERSION, kind: "correction", eventId: c2.eventId, title: "Corrected headline" });
    expect(c1.eventId).toMatch(/^upd_[a-z0-9]{16}$/);
  });
});

describe("Historical context linking (PRJ-5705)", () => {
  it("links clusters via shared entities/event cues with labels/confidence and excludable weak links", () => {
    expect(HISTORICAL_LINKS_VERSION).toBe("historical-links-v4");
    expect(extractEntities("Example River Authority and Minister Jane Smith meet")).toEqual(expect.arrayContaining(["example river authority", "minister jane smith"]));
    const target = { clusterId: "cl_target", headline: "Example River Authority inquiry hears evidence from minister", excerpt: "Hearing focuses on Example River Authority.", eventDate: "2026-03-12", topics: ["politics"], entities: ["Example River Authority"] };
    const candidates = [
      { clusterId: "cl_anniv", headline: "One year since devastating Example River Authority flood", eventDate: "2025-03-12", topics: ["politics"], entities: ["Example River Authority"] },
      { clusterId: "cl_sequel", headline: "Sequel planned for Example River Authority response", eventDate: "2026-03-10", topics: ["politics"], entities: ["Example River Authority"] },
      { clusterId: "cl_inquiry", headline: "Public inquiry hearing focuses on Example River Authority", eventDate: "2026-02-20", topics: ["politics"], entities: ["Example River Authority"] },
      { clusterId: "cl_follow", headline: "Example River Authority latest statement on response", eventDate: "2026-03-14", topics: ["politics"], entities: ["Example River Authority"] },
      { clusterId: "cl_weak", headline: "Unrelated commentary", eventDate: "2024-01-01", topics: ["politics"], entities: [] },
      { clusterId: "cl_none", headline: "Sport roundup", eventDate: "2026-03-12", topics: ["sport"], entities: [] },
      { clusterId: "cl_target", headline: "Self", eventDate: "2026-03-12", topics: ["politics"], entities: ["Example River Authority"] },
    ];
    const links = linkHistoricalContext(target, candidates, { minConfidence: 0.55, includeWeak: true });
    const byId = new Map(links.map((l) => [l.toClusterId, l]));
    expect(byId.has("cl_target")).toBe(false);
    expect(byId.has("cl_none")).toBe(false);
    expect(byId.get("cl_anniv")).toMatchObject({ relationship: "anniversary", label: "Anniversary", weak: false });
    expect(byId.get("cl_anniv")!.confidence).toBeGreaterThan(0.8);
    expect(byId.get("cl_anniv")!.daysApart).toBe(365);
    expect(byId.get("cl_sequel")).toMatchObject({ relationship: "sequel", label: "Sequel", weak: false });
    expect(byId.get("cl_inquiry")).toMatchObject({ relationship: "same_inquiry", label: "Same inquiry", weak: false });
    expect(byId.get("cl_follow")).toMatchObject({ relationship: "follow_up", label: "Follow-up", weak: false });
    expect(byId.get("cl_weak")).toMatchObject({ weak: true, sharedEntities: [], sharedTopics: ["politics"] });
    expect(byId.get("cl_weak")!.confidence).toBeLessThan(0.55);
    expect(links).toEqual([...links].sort((a, b) => b.confidence - a.confidence || a.toClusterId.localeCompare(b.toClusterId)));
    expect(links.every((l) => l.version === HISTORICAL_LINKS_VERSION && l.provenance.ruleVersion === HISTORICAL_LINKS_VERSION && l.reason.includes(l.label))).toBe(true);
    const strong = linkHistoricalContext(target, candidates, { minConfidence: 0.55, includeWeak: false });
    expect(strong.some((l) => l.toClusterId === "cl_weak")).toBe(false);
    const high = linkHistoricalContext(target, candidates, { minConfidence: 0.85, includeWeak: true });
    expect(high.every((l) => l.confidence >= 0 || l.weak)).toBe(true);
    expect(high.filter((l) => !l.weak).every((l) => l.confidence >= 0.85)).toBe(true);
  });

  it("validates snapshot input and rejects malformed payloads", () => {
    expect(CLUSTER_SNAPSHOT_VERSION).toBe("cluster-snapshot-v1");
    expect(parseClusterSnapshotInput({ headline: "A", claims: [{ id: "c1", text: "Claim", verdict: "supported" }], numbers: [{ key: "n", value: 1 }], verdicts: [{ claimId: "c1", verdict: "supported" }], topics: ["politics"], entities: ["X"], sourceIds: ["bbc-news"], version: 2, capturedAt: "2026-12-28T10:00:00Z" })).toMatchObject({
      ok: true,
      value: { snapshotVersion: 2, capturedAt: "2026-12-28T10:00:00.000Z", headline: "A", claims: [{ id: "c1", text: "Claim", verdict: "supported" }], numbers: [{ key: "n", value: 1 }], verdicts: [{ claimId: "c1", verdict: "supported" }], topics: ["politics"], entities: ["X"], sourceIds: ["bbc-news"] },
    });
    const bad = parseClusterSnapshotInput({ version: 0, capturedAt: "nope", claims: [{ id: "", text: "" }], numbers: [{ key: "x", value: true }], verdicts: [{ claimId: "c" }], topics: "not-array" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.length).toBeGreaterThanOrEqual(7);
      expect(bad.errors.join(" ")).toContain("headline is required");
    }
    expect(parseClusterSnapshotInput(null)).toMatchObject({ ok: false });
  });
});

describe("Timeline, updates and history API/MCP integration (PRJ-5700..5705)", () => {
  it("serves timeline, bundle fields, admin version diffs, cursor feed, related links and MCP tools", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const cluster = sandbox.pipeline.clusters[0];
    const timeline = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/timeline`);
    expect(timeline.status).toBe(200);
    expect(timeline.json).toMatchObject({ version: TIMELINE_EVENTS_VERSION, storyId: cluster.representativeArticleId, clusterId: cluster.id });
    expect(timeline.json.count).toBeGreaterThanOrEqual(1);
    expect(timeline.json.events.every((e: any) => e.citations.length >= 1 && e.version === TIMELINE_EVENTS_VERSION)).toBe(true);
    expect(timeline.json.provenance.rules ?? timeline.json.provenance.rule).toBeTruthy();
    const storyTimeline = await sandbox.req("GET", `/api/v1/clusters/${cluster.representativeArticleId}/timeline`);
    expect(storyTimeline.status).toBe(200);
    expect(storyTimeline.json.clusterId).toBe(cluster.id);

    const bundle = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle`);
    expect(bundle.status).toBe(200);
    expect(bundle.json.timeline).toMatchObject({ version: TIMELINE_EVENTS_VERSION, count: timeline.json.count });
    expect(bundle.json.historicalContext).toMatchObject({ version: HISTORICAL_LINKS_VERSION, threshold: 0.55, includeWeak: true });
    expect(bundle.json.provenance.rules.join(" ")).toContain(TIMELINE_EVENTS_VERSION);
    expect(bundle.json.provenance.rules.join(" ")).toContain(HISTORICAL_LINKS_VERSION);

    const related = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/related?minConfidence=0.9&includeWeak=false&limit=5`);
    expect(related.status).toBe(200);
    expect(related.json).toMatchObject({ version: HISTORICAL_LINKS_VERSION, clusterId: cluster.id, threshold: 0.9, includeWeak: false });
    expect(Array.isArray(related.json.links)).toBe(true);

    // Empty what-changed before any snapshots is explicit no-material-change.
    const emptyChanged = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/what-changed`);
    expect(emptyChanged.status).toBe(200);
    expect(emptyChanged.json).toMatchObject({ version: WHAT_CHANGED_VERSION, noMaterialChange: true, hasMaterialChanges: false, materialChanges: [] });
    expect((await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/what-changed?since=bogus`)).status).toBe(400);

    // Admin version ingest requires admin and validates payload.
    const v1Body = { version: 1, capturedAt: "2026-12-28T10:00:00.000Z", headline: "Council approves river plan", claims: [{ id: "c1", text: "The council approved the plan.", verdict: "unverified" }], numbers: [{ key: "funding", value: "£10m" }], topics: ["politics"], entities: ["Example Council"], sourceIds: [cluster.sourceIds[0]] };
    expect((await sandbox.req("POST", `/api/v1/admin/clusters/${cluster.id}/versions`, { key: sandbox.keys.agent, body: v1Body })).status).toBe(403);
    expect((await sandbox.req("POST", `/api/v1/admin/clusters/${cluster.id}/versions`, { key: sandbox.keys.admin, body: { claims: [] } })).status).toBe(400);
    const v1 = await sandbox.req("POST", `/api/v1/admin/clusters/${cluster.id}/versions`, { key: sandbox.keys.admin, body: v1Body });
    expect(v1.status).toBe(201);
    expect(v1.json).toMatchObject({ version: CLUSTER_SNAPSHOT_VERSION, clusterId: cluster.id, idempotent: false, applied: true, materialChange: null, updateEvent: null });
    expect(v1.json.snapshot).toMatchObject({ snapshotVersion: 1, headline: v1Body.headline });

    const v2Body = { version: 2, capturedAt: "2026-12-28T11:00:00.000Z", headline: "Council approves expanded river plan", claims: [{ id: "c1", text: "The council approved the plan.", verdict: "supported" }, { id: "c2", text: "Works begin in April." }], numbers: [{ key: "funding", value: "£12m" }], topics: ["politics"], entities: ["Example Council"] };
    const v2 = await sandbox.req("POST", `/api/v1/admin/clusters/${cluster.id}/versions`, { key: sandbox.keys.admin, body: v2Body });
    expect(v2.status).toBe(201);
    expect(v2.json).toMatchObject({ idempotent: false, applied: true, updateEventPersisted: true });
    expect(v2.json.materialChange).toMatchObject({ material: true, changes: { claimsAdded: ["c2"], numbersChanged: ["funding"], verdictsMoved: ["c1"] } });
    expect(v2.json.updateEvent).toMatchObject({ kind: "verdict_move", clusterId: cluster.id, provenance: { fromVersion: 1, toVersion: 2 } });
    expect(v2.json.whatChanged).toMatchObject({ fromVersion: 1, toVersion: 2, hasMaterialChanges: true });
    const persistedEventId = v2.json.updateEvent.eventId;
    expect(await sandbox.store.getUpdateEvent(persistedEventId)).toMatchObject({ eventId: persistedEventId });

    // Duplicate version ingest is idempotent: no second event, no duplicate.
    const dup = await sandbox.req("POST", `/api/v1/admin/clusters/${cluster.id}/versions`, { key: sandbox.keys.admin, body: v2Body });
    expect(dup.status).toBe(201);
    expect(dup.json).toMatchObject({ idempotent: true, applied: false, updateEvent: null, updateEventPersisted: false });
    expect((await sandbox.store.listUpdateEvents({ clusterId: cluster.id })).map((e) => e.eventId)).toEqual([persistedEventId]);

    // Cosmetic version does not emit an update event.
    const v3Body = { version: 3, capturedAt: "2026-12-28T12:00:00.000Z", headline: "COUNCIL APPROVES EXPANDED RIVER PLAN!", claims: v2Body.claims, numbers: v2Body.numbers, topics: ["politics"], entities: ["Example Council"] };
    const v3 = await sandbox.req("POST", `/api/v1/admin/clusters/${cluster.id}/versions`, { key: sandbox.keys.admin, body: v3Body });
    expect(v3.status).toBe(201);
    expect(v3.json.materialChange).toMatchObject({ material: false, cosmetic: true });
    expect(v3.json.updateEvent).toBeNull();
    expect(v3.json.updateEventPersisted).toBe(false);
    // Material v4 to create a second event for pagination.
    const v4Body = { version: 4, capturedAt: "2026-12-28T12:30:00.000Z", headline: "Council approves expanded river plan after vote", claims: [...v2Body.claims, { id: "c3", text: "Homes will be built." }], numbers: v2Body.numbers, topics: ["politics"], entities: ["Example Council"] };
    const v4 = await sandbox.req("POST", `/api/v1/admin/clusters/${cluster.id}/versions`, { key: sandbox.keys.admin, body: v4Body });
    expect(v4.status).toBe(201);
    expect(v4.json.updateEvent).toMatchObject({ kind: "material_change" });
    expect(v4.json.updateEventPersisted).toBe(true);

    // What-changed since baseline lists exactly seeded material changes; since latest explicit no change.
    const changed = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/what-changed?since=2026-12-28T10:30:00.000Z`);
    expect(changed.status).toBe(200);
    expect(changed.json).toMatchObject({ fromVersion: 1, toVersion: 4, hasMaterialChanges: true, noMaterialChange: false });
    expect(changed.json.materialChanges.map((m: any) => m.type).sort()).toEqual(["claim_added", "claim_added", "number_changed", "verdict_moved"]);
    const noChange = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/what-changed?since=2026-12-28T12:45:00.000Z`);
    expect(noChange.json).toMatchObject({ fromVersion: 4, toVersion: 4, hasMaterialChanges: false, noMaterialChange: true, materialChanges: [] });

    // Add a correction and verify it appears in feed.
    await sandbox.store.saveCorrection({
      id: "cor_test001",
      sourceId: cluster.sourceIds[0],
      clusterId: cluster.id,
      storyId: cluster.representativeArticleId,
      type: "correction",
      severity: "minor",
      originalHeadline: v4Body.headline,
      correctedHeadline: "Council approves expanded river plan after vote (corrected)",
      note: "Fixed vote count.",
      sourceUrl: "https://example.test/correction",
      publishedAt: "2026-12-28T12:40:00.000Z",
      detectedAt: "2026-12-28T12:41:00.000Z",
      responseTimeMinutes: 10,
      createdBy: "opencode",
    });
    const feed1 = await sandbox.req("GET", "/api/v1/updates?limit=2");
    expect(feed1.status).toBe(200);
    expect(feed1.json).toMatchObject({ version: UPDATES_FEED_VERSION, limit: 2, count: 2, totalMatched: 3, hasMore: true });
    expect(feed1.json.events[0]).toMatchObject({ kind: "correction", clusterId: cluster.id });
    expect(feed1.json.nextCursor).toBeTruthy();
    const feed2 = await sandbox.req("GET", `/api/v1/updates?limit=2&cursor=${encodeURIComponent(feed1.json.nextCursor)}`);
    expect(feed2.status).toBe(200);
    expect(feed2.json.count).toBe(1);
    expect(feed2.json.hasMore).toBe(false);
    const allIds = [...feed1.json.events, ...feed2.json.events].map((e: any) => e.eventId);
    expect(new Set(allIds).size).toBe(3);
    const feedAgain = await sandbox.req("GET", `/api/v1/updates?limit=2&cursor=${encodeURIComponent(feed1.json.nextCursor)}`);
    expect(feedAgain.json.events.map((e: any) => e.eventId)).toEqual(feed2.json.events.map((e: any) => e.eventId));
    const byTopic = await sandbox.req("GET", "/api/v1/updates?topic=politics&limit=10");
    expect(byTopic.json.count).toBe(2);
    const byEntity = await sandbox.req("GET", "/api/v1/updates?entity=Example%20Council&limit=10");
    expect(byEntity.status).toBe(200);
    expect(byEntity.json.count).toBe(2);
    expect((await sandbox.req("GET", "/api/v1/updates?cursor=bad")).status).toBe(400);
    expect((await sandbox.req("GET", "/api/v1/updates?since=nope")).status).toBe(400);

    // MCP tools listed and callable.
    const list = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
    const names = list.json.result.tools.map((t: any) => t.name);
    for (const n of ["get_story_timeline", "get_what_changed", "get_updates", "get_related_stories"]) expect(names).toContain(n);
    const tlCall = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_story_timeline", arguments: { id: cluster.id } } } });
    expect(tlCall.json.result.structuredContent).toMatchObject({ version: TIMELINE_EVENTS_VERSION, clusterId: cluster.id });
    const wcCall = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_what_changed", arguments: { id: cluster.id, since: "2026-12-28T10:30:00.000Z" } } } });
    expect(wcCall.json.result.structuredContent).toMatchObject({ version: WHAT_CHANGED_VERSION, hasMaterialChanges: true });
    const upCall = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_updates", arguments: { limit: 2 } } } });
    expect(upCall.json.result.structuredContent).toMatchObject({ version: UPDATES_FEED_VERSION, count: 2 });
    const relCall = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "get_related_stories", arguments: { id: cluster.id } } } });
    expect(relCall.json.result.structuredContent).toMatchObject({ version: HISTORICAL_LINKS_VERSION, clusterId: cluster.id });

    const doc = readFileSync(path.join(root, "docs/ops/TIMELINE_UPDATES.md"), "utf8");
    for (const term of ["PRJ-5700", "PRJ-5701", "PRJ-5702", "PRJ-5704", "PRJ-5705", "timeline-events-v1", "material-change-v1", "what-changed-v1", "updates-feed-v1", "historical-links-v4", "cluster-snapshot-v1", "GET /api/v1/clusters/:id/timeline", "GET /api/v1/clusters/:id/what-changed", "GET /api/v1/clusters/:id/related", "GET /api/v1/updates", "POST /api/v1/admin/clusters/:id/versions", "get_story_timeline", "get_what_changed", "get_updates", "get_related_stories", "0034_cluster_timeline_updates", "noMaterialChange", "nextCursor", "Limitations"]) expect(doc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5700", "PRJ-5701", "PRJ-5702", "PRJ-5704", "PRJ-5705", "timeline-events-v1", "material-change-v1", "what-changed-v1", "updates-feed-v1", "historical-links-v3", "TIMELINE_UPDATES.md"]) expect(changelog).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0034_cluster_timeline_updates");
  });
});
