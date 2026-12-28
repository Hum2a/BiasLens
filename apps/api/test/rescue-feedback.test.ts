import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { runPipeline } from "@biaslens/core";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

async function setup() {
  let nowMs = Date.parse("2026-12-28T12:30:00Z");
  const now = () => new Date(nowMs);
  const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
  const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
  const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
  for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
  for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
  for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
  const pipeline = runPipeline(raw, { now: now(), publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
  const meme = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_meme_rescue_secret_01" });
  const other = await makeApiKeyRecord({ agent: "other-agent", scopes: ["stories:read", "stories:claim"], key: "bl_live_other_rescue_secret_02" });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_rescue_secret_03" });
  const keys = { meme: meme.plaintext!, other: other.plaintext!, admin: admin.plaintext! };
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [meme.record, other.record, admin.record] });
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1", CLAIM_NUDGE_GRACE_MS: "1000" }, now, apiKeys: [meme.record, other.record, admin.record] });
  const req = async (method: string, p: string, opts: { key?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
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
  const advance = (ms: number) => {
    nowMs += ms;
  };
  return { req, keys, pipeline, advance, now, store };
}

describe("Stale-claim rescue nudge and grace release (PRJ-5875)", () => {
  it("nudges once at 75% TTL and releases an unresponsive claim after grace", async () => {
    const { req, keys, pipeline, advance } = await setup();
    const story = pipeline.stories[0];
    const claimed = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.meme, body: { intent: "meme", ttlSeconds: 100 } });
    expect(claimed.status).toBe(200);
    expect(claimed.json.expiresAt).toBe("2026-12-28T12:31:40.000Z"); // +100s
    const claimId = claimed.json.claimId;

    // 50s: before 75% (75s) -> no nudge
    advance(50_000);
    const early = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    expect(early.json.nudges.length).toBe(0);
    expect(early.json.items[0].nudgedAt ?? null).toBeNull();

    // 76s: past 75% -> nudge delivered once
    advance(26_000);
    const nudged = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    expect(nudged.json.nudges.length).toBe(1);
    expect(nudged.json.nudges[0].claimId).toBe(claimId);
    expect(nudged.json.nudges[0].graceUntil).toBe("2026-12-28T12:31:17.000Z"); // nudgedAt 12:31:16 + 1s grace
    expect(nudged.json.items[0].nudge.message).toContain("heartbeat_claim");
    const nudgedAt = nudged.json.items[0].nudgedAt;
    expect(nudgedAt).toBe("2026-12-28T12:31:16.000Z");

    // 76.5s: still within grace -> active and nudgedAt unchanged (delivered once)
    advance(500);
    const withinGrace = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    expect(withinGrace.json.nudges.length).toBe(1);
    expect(withinGrace.json.items[0].nudgedAt).toBe(nudgedAt);

    // 78s: grace elapsed with no heartbeat -> released early
    advance(1500);
    const released = await req("GET", "/api/v1/claims/mine?includeExpired=true", { key: keys.meme });
    expect(released.json.items[0].status).toBe("expired");
    expect(released.json.items[0].releasedAt).toBe("2026-12-28T12:31:18.000Z");
    expect(released.json.nudges.length).toBe(0);

    // Story becomes claimable by another agent well before the original TTL
    const otherClaim = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.other, body: { intent: "meme", ttlSeconds: 60 } });
    expect(otherClaim.status).toBe(200);
    expect(otherClaim.json.claimId).not.toBe(claimId);
  });

  it("leaves a responsive agent unaffected after heartbeating a nudged claim", async () => {
    const { req, keys, pipeline, advance } = await setup();
    const story = pipeline.stories[1];
    const claimed = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.meme, body: { intent: "meme", ttlSeconds: 100 } });
    expect(claimed.status).toBe(200);
    advance(76_000);
    const nudged = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    expect(nudged.json.nudges.length).toBe(1);
    const hb = await req("POST", `/api/v1/claims/${claimed.json.claimId}/heartbeat`, { key: keys.meme, body: { ttlSeconds: 100 } });
    expect(hb.status).toBe(200);
    expect(hb.json.lastHeartbeatAt).toBe("2026-12-28T12:31:16.000Z");
    expect(hb.json.nudged).toBe(true);
    // Past the original nudge grace window, but agent responded -> still active
    advance(5000);
    const after = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    expect(after.json.items.length).toBe(1);
    expect(after.json.items[0].status).toBe("active");
    expect(after.json.items[0].nudgedAt).toBe("2026-12-28T12:31:16.000Z");
    // Another agent cannot take the responsive claim
    const blocked = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.other, body: {} });
    expect(blocked.status).toBe(409);
    expect(blocked.json.code).toBe("CLAIM_CONFLICT");
  });
});

describe("Brief angle quality feedback and summary (PRJ-5902)", () => {
  it("validates angle feedback and reports acceptance rate by brief version", async () => {
    const { req, keys, pipeline } = await setup();
    const storyId = pipeline.stories[0].id;
    const base = { storyId, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/1" };

    // rejected without reason -> 400; reason without outcome -> 400; outcome without angleId -> 400
    const noReason = await req("POST", "/api/v1/feedback", { key: keys.meme, body: { ...base, angleId: "deadpan", angleOutcome: "rejected" } });
    expect(noReason.status).toBe(400);
    expect(noReason.json.detail).toContain("rejectionReason");
    const noOutcome = await req("POST", "/api/v1/feedback", { key: keys.meme, body: { ...base, angleId: "deadpan", rejectionReason: "off-tone" } });
    expect(noOutcome.status).toBe(400);
    const noAngle = await req("POST", "/api/v1/feedback", { key: keys.meme, body: { ...base, angleOutcome: "used" } });
    expect(noAngle.status).toBe(400);

    const rejected = await req("POST", "/api/v1/feedback", { key: keys.meme, body: { ...base, angleId: "deadpan", angleOutcome: "rejected", rejectionReason: "off-tone", briefVersion: "1.0.0" } });
    expect(rejected.status).toBe(200);
    expect(rejected.json.angleId).toBe("deadpan");
    expect(rejected.json.angleOutcome).toBe("rejected");
    expect(rejected.json.briefVersion).toBe("1.0.0");
    const used = await req("POST", "/api/v1/feedback", { key: keys.meme, body: { ...base, angleId: "deadpan", angleOutcome: "used", briefVersion: "1.0.0" } });
    expect(used.status).toBe(200);
    const used2 = await req("POST", "/api/v1/feedback", { key: keys.meme, body: { ...base, angleId: "contrast", angleOutcome: "used", briefVersion: "1.1.0" } });
    expect(used2.status).toBe(200);
    const rejected2 = await req("POST", "/api/v1/feedback", { key: keys.meme, body: { ...base, angleId: "lore", angleOutcome: "rejected", rejectionReason: "off-tone", briefVersion: "1.1.0" } });
    expect(rejected2.status).toBe(200);

    // summary requires admin
    const noAuth = await req("GET", "/api/v1/admin/feedback/summary");
    expect(noAuth.status).toBe(401);
    const nonAdmin = await req("GET", "/api/v1/admin/feedback/summary", { key: keys.meme });
    expect(nonAdmin.status).toBe(403);

    const summary = await req("GET", "/api/v1/admin/feedback/summary", { key: keys.admin });
    expect(summary.status).toBe(200);
    expect(summary.json.totalFeedback).toBe(4);
    expect(summary.json.totalAngleFeedback).toBe(4);
    const v1 = summary.json.byBriefVersion.find((v: any) => v.briefVersion === "1.0.0");
    expect(v1).toMatchObject({ totalFeedback: 2, angleFeedback: 2, used: 1, rejected: 1, acceptanceRate: 0.5 });
    const v11 = summary.json.byBriefVersion.find((v: any) => v.briefVersion === "1.1.0");
    expect(v11.acceptanceRate).toBe(0.5);
    const deadpan = summary.json.byAngle.find((a: any) => a.angleId === "deadpan");
    expect(deadpan).toMatchObject({ used: 1, rejected: 1, total: 2, acceptanceRate: 0.5 });
    expect(deadpan.topRejectionReasons).toEqual([{ reason: "off-tone", count: 1 }]);
    expect(summary.json.topRejectionReasons).toEqual([{ reason: "off-tone", count: 2 }]);

    const filtered = await req("GET", "/api/v1/admin/feedback/summary?briefVersion=1.1.0", { key: keys.admin });
    expect(filtered.json.totalFeedback).toBe(2);
    expect(filtered.json.byBriefVersion.length).toBe(1);

    // stored feedback preserves angle fields (also via MCP args path)
    const stored = await req("GET", `/api/v1/stories/${storyId}`, { key: keys.meme });
    expect(stored.status).toBe(200);
    const mcp = await req("POST", "/api/v1/mcp", {
      key: keys.meme,
      body: { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "submit_feedback", arguments: { ...base, angleId: "relatable", angleOutcome: "used", briefVersion: "1.1.0" } } },
    });
    expect(mcp.status).toBe(200);
    expect(mcp.json.result.isError).toBe(false);
    const summary2 = await req("GET", "/api/v1/admin/feedback/summary?briefVersion=1.1.0", { key: keys.admin });
    expect(summary2.json.totalAngleFeedback).toBe(3);
  });
});
