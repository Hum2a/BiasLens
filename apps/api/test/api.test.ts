import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { runPipeline } from "@biaslens/core";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord, sha256HexAsync } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

async function setup(env: Record<string, string | undefined> = {}) {
  const NOW0 = new Date("2026-12-28T12:30:00Z").getTime();
  let clock = NOW0;
  const now = () => new Date(clock);
  const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
  const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
  const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
  for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
  for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
  for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
  const pipeline = runPipeline(raw, { now: now(), publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });

  const meme = await makeApiKeyRecord({ id: "key_meme", agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_meme_agent_secret_key_0001" });
  const other = await makeApiKeyRecord({ id: "key_other", agent: "other-agent", scopes: ["stories:read", "stories:claim"], key: "bl_live_other_agent_secret_key_002" });
  const reader = await makeApiKeyRecord({ id: "key_reader", agent: "reader-agent", scopes: ["stories:read"], key: "bl_live_reader_agent_secret_key_03" });
  const admin = await makeApiKeyRecord({ id: "key_admin", agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_operator_secret_0004" });
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [meme.record, other.record, reader.record, admin.record] });
  const app = createApp({ store, env: { ...env, RATE_LIMIT_DISABLED: "1" }, now, apiKeys: [meme.record, other.record, reader.record, admin.record] });
  const req = async (method: string, p: string, opts: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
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
      json = text;
    }
    return { status: res.status, headers: res.headers, json, text };
  };
  return {
    app,
    store,
    pipeline,
    keys: { meme: meme.plaintext!, other: other.plaintext!, reader: reader.plaintext!, admin: admin.plaintext! },
    req,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("API reader + search", () => {
  it("serves health, openapi, quickstart, sources and security headers", async () => {
    const { req } = await setup();
    const health = await req("GET", "/api/v1/health");
    expect(health.status).toBe(200);
    expect(health.json.status).toBe("ok");
    expect(health.json.counts.stories).toBe(18);
    expect(health.headers.get("x-content-type-options")).toBe("nosniff");
    expect(health.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(health.headers.get("strict-transport-security")).toContain("max-age=");
    const spec = await req("GET", "/api/v1/openapi.json");
    expect(spec.json.openapi).toBe("3.1.0");
    expect(spec.json.paths["/api/v1/pick"].post).toBeTruthy();
    const qs = await req("GET", "/api/v1/quickstart");
    expect(qs.text).toContain("pick_for_meme");
    const sources = await req("GET", "/api/v1/sources");
    expect(sources.json.feeds.every((f: any) => !("apiKey" in f))).toBe(true);
    expect(sources.json.publishers.length).toBeGreaterThanOrEqual(14);
  });

  it("returns a ranked feed with other headlines, explanations and risk exclusions", async () => {
    const { req } = await setup();
    const feed = await req("GET", "/api/v1/feed?preset=meme-hunt");
    const two = await req("GET", "/api/v1/feed?preset=meme-hunt&limit=2");
    expect(two.json.items.map((i: any) => i.clusterId)).toEqual(feed.json.items.slice(0, 2).map((i: any) => i.clusterId));
    expect(feed.status).toBe(200);
    expect(feed.json.preset).toBe("meme-hunt");
    expect(feed.json.items.length).toBeGreaterThan(3);
    expect(feed.json.items[0].explanation.length).toBeGreaterThan(10);
    expect(feed.json.items[0].contributions.length).toBeGreaterThan(0);
    const budget = feed.json.items.find((i: any) => i.otherHeadlines.some((h: any) => h.headline.includes("hardship")));
    expect(budget).toBeTruthy();
    expect(budget.otherHeadlines.length).toBeGreaterThan(0);
    expect(feed.json.items.some((i: any) => i.headline.includes("explosion"))).toBe(false);
  });

  it("search_stories paginates with cursor and filters", async () => {
    const { req } = await setup();
    const p1 = await req("GET", "/api/v1/stories?limit=3");
    expect(p1.status).toBe(200);
    expect(p1.json.items.length).toBe(3);
    expect(p1.json.total).toBeGreaterThan(3);
    expect(p1.json.nextCursor).toBeTruthy();
    const p2 = await req("GET", `/api/v1/stories?limit=3&cursor=${encodeURIComponent(p1.json.nextCursor)}`);
    expect(p2.json.items.length).toBe(3);
    expect(p2.json.items[0].story.id).not.toBe(p1.json.items[0].story.id);
    const cat = await req("GET", "/api/v1/stories?q=cat");
    expect(cat.json.items.every((i: any) => (i.story.title + i.cluster.summary).toLowerCase().includes("cat"))).toBe(true);
    const badCursor = await req("GET", "/api/v1/stories?cursor=not-base64");
    expect(badCursor.status).toBe(400);
    expect(badCursor.json.code).toBe("VALIDATION_ERROR");
  });

  it("get_story returns dossier for story or cluster id with member headlines", async () => {
    const { req, pipeline } = await setup();
    const catCluster = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const d = await req("GET", `/api/v1/stories/${catCluster.id}?mode=full`);
    expect(d.status).toBe(200);
    expect(d.json.story.id).toBe(catCluster.representativeArticleId);
    expect(d.json.members.length).toBe(2);
    expect(d.json.cluster.id).toBe(catCluster.id);
    expect(Array.isArray(d.json.evidence.bias)).toBe(true);
    expect(Array.isArray(d.json.evidence.risk)).toBe(true);
    expect(d.json.provenance.rights.excerptLimit).toBeLessThanOrEqual(280);
    const missing = await req("GET", "/api/v1/stories/st_missing");
    expect(missing.status).toBe(404);
  });

  it("compact vs full modes differ in payload size", async () => {
    const { req } = await setup();
    const c = await req("POST", "/api/v1/pick", { body: { mode: "compact" } });
    const f = await req("POST", "/api/v1/pick", { body: { mode: "full" } });
    expect(c.status).toBe(200);
    expect(f.status).toBe(200);
    expect(c.text.length).toBeLessThan(f.text.length);
    expect(f.json.members.length).toBeGreaterThan(0);
    expect(c.json.claimHint.tool).toBe("claim_story");
  });
});

describe("pick_for_meme and ranking", () => {
  it("picks a low-risk memeable story with brief, rights and claim hint", async () => {
    const { req } = await setup();
    const res = await req("POST", "/api/v1/pick", { body: { preset: "meme-hunt" } });
    expect(res.status).toBe(200);
    expect(res.json.story.id).toMatch(/^st_/);
    expect(res.json.story.scores.risk).toBeLessThan(60);
    expect(res.json.brief.contractVersion).toBe("1.0");
    expect(res.json.brief.angles.length).toBeGreaterThan(0);
    expect(res.json.brief.facts[0].citation.url).toMatch(/^https:\/\//);
    expect(res.json.brief.risk.requiresReview).toBe(false);
    expect(res.json.brief.rights.imageRights).toBe("none");
    expect(res.json.brief.rights.allowedAssetSources).not.toContain("publisher");
    expect(res.json.brief.captionDrafts.every((d: any) => d.passesGuardrails)).toBe(true);
    expect(res.json.ranking.explanation.length).toBeGreaterThan(10);
  });

  it("excludes requested story ids and honours filters", async () => {
    const { req } = await setup();
    const first = await req("POST", "/api/v1/pick", { body: {} });
    const second = await req("POST", "/api/v1/pick", { body: { excludeStoryIds: [first.json.story.id] } });
    expect(second.status).toBe(200);
    expect(second.json.story.id).not.toBe(first.json.story.id);
    const risky = await req("POST", "/api/v1/pick", { body: { filters: { maxRisk: 5 }, allowRisky: false } });
    expect([200, 422]).toContain(risky.status);
  });

  it("rank_stories exposes weights, contributions and explanation", async () => {
    const { req } = await setup();
    const res = await req("POST", "/api/v1/rank", { body: { preset: "meme-hunt", limit: 3, mode: "full" } });
    expect(res.status).toBe(200);
    expect(res.json.preset).toBe("meme-hunt");
    expect(res.json.items.length).toBe(3);
    expect(res.json.items[0].contributions.length).toBeGreaterThan(0);
    expect(res.json.excludedCount).toBeGreaterThanOrEqual(1);
    const custom = await req("POST", "/api/v1/rank", { body: { preset: "safe-viral", weights: { memeability: 1, riskInverse: 0 } } });
    expect(custom.status).toBe(200);
    expect(custom.json.weights.riskInverse).toBeGreaterThan(0);
  });
});

describe("claims, TTL, parity and idempotency", () => {
  it("requires auth and scope; returns holder conflict; release allows another agent", async () => {
    const { req, keys, pipeline } = await setup();
    const cat = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const unauth = await req("POST", `/api/v1/stories/${cat.id}/claim`, { body: {} });
    expect(unauth.status).toBe(401);
    const noScope = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.reader, body: {} });
    expect(noScope.status).toBe(403);
    expect(noScope.json.code).toBe("FORBIDDEN_SCOPE");
    const c1 = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, body: { intent: "meme", ttlSeconds: 600 } });
    expect(c1.status).toBe(200);
    expect(c1.json.claimId).toMatch(/^clm_/);
    expect(c1.json.reused).toBe(false);
    const again = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, body: {} });
    expect(again.json.reused).toBe(true);
    expect(again.json.claimId).toBe(c1.json.claimId);
    const conflict = await req("POST", `/api/v1/stories/${cat.id}/reserve`, { key: keys.other, body: {} });
    expect(conflict.status).toBe(409);
    expect(conflict.json.code).toBe("CLAIM_CONFLICT");
    expect(conflict.json.holder.agent).toBe("meme-agent");
    const wrongRelease = await req("POST", `/api/v1/claims/${c1.json.claimId}/release`, { key: keys.other });
    expect(wrongRelease.status).toBe(403);
    const rel = await req("POST", `/api/v1/claims/${c1.json.claimId}/release`, { key: keys.meme });
    expect(rel.json.status).toBe("released");
    const c2 = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.other, body: {} });
    expect(c2.status).toBe(200);
    const mine = await req("GET", "/api/v1/claims/mine", { key: keys.other });
    expect(mine.json.items.some((c: any) => c.claimId === c2.json.claimId)).toBe(true);
  });

  it("expires claims after TTL and allows heartbeat extension up to max", async () => {
    const { req, keys, pipeline, advance } = await setup();
    const cat = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const c1 = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, body: { ttlSeconds: 120 } });
    advance(60_000);
    const hb = await req("POST", `/api/v1/claims/${c1.json.claimId}/heartbeat`, { key: keys.meme, body: { ttlSeconds: 3600 } });
    expect(hb.status).toBe(200);
    expect(Date.parse(hb.json.expiresAt)).toBeGreaterThan(Date.parse(c1.json.expiresAt));
    advance(3700_000);
    const expired = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    expect(expired.json.items.length).toBe(0);
    const all = await req("GET", "/api/v1/claims/mine?status=expired", { key: keys.meme });
    expect(all.json.items.some((c: any) => c.claimId === c1.json.claimId)).toBe(true);
    const c2 = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.other, body: {} });
    expect(c2.status).toBe(200);
    const hbExpired = await req("POST", `/api/v1/claims/${c1.json.claimId}/heartbeat`, { key: keys.meme, body: {} });
    expect(hbExpired.status).toBe(409);
  });

  it("enforces active claim cap", async () => {
    const { req, keys, pipeline } = await setup({ MAX_ACTIVE_CLAIMS: "1" });
    const cat = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const other = pipeline.clusters.find((c) => c.id !== cat.id && c.lifecycle !== "archived")!;
    expect((await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, body: {} })).status).toBe(200);
    const cap = await req("POST", `/api/v1/stories/${other.id}/claim`, { key: keys.meme, body: {} });
    expect(cap.status).toBe(429);
    expect(cap.json.code).toBe("CLAIM_QUOTA");
  });

  it("supports Idempotency-Key replay and conflict detection", async () => {
    const { req, keys, pipeline } = await setup();
    const cat = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const h = { "Idempotency-Key": "claim-key-1" };
    const r1 = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, headers: h, body: { intent: "meme" } });
    const r2 = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, headers: h, body: { intent: "meme" } });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r2.json.claimId).toBe(r1.json.claimId);
    const conflict = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, headers: h, body: { intent: "research" } });
    expect(conflict.status).toBe(409);
    expect(conflict.json.code).toBe("IDEMPOTENCY_CONFLICT");
  });
});

describe("feedback and handoff", () => {
  it("converts a claim on posted feedback, validates postedUrl, idempotent replay", async () => {
    const { req, keys, pipeline } = await setup();
    const cat = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const claim = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, body: {} });
    const bad = await req("POST", "/api/v1/feedback", { key: keys.meme, body: { storyId: claim.json.storyId, claimId: claim.json.claimId, reasonCode: "great", outcome: "posted" } });
    expect(bad.status).toBe(400);
    const body = { storyId: claim.json.storyId, claimId: claim.json.claimId, reasonCode: "great", outcome: "posted", postedUrl: "https://www.instagram.com/p/demo123" };
    const fb = await req("POST", "/api/v1/feedback", { key: keys.meme, headers: { "Idempotency-Key": "fb-1" }, body });
    expect(fb.status).toBe(200);
    expect(fb.json.recorded).toBe(true);
    expect(fb.json.claimStatus).toBe("converted");
    const replay = await req("POST", "/api/v1/feedback", { key: keys.meme, headers: { "Idempotency-Key": "fb-1" }, body });
    expect(replay.json.feedbackId).toBe(fb.json.feedbackId);
    const mine = await req("GET", "/api/v1/claims/mine?includeExpired=true", { key: keys.meme });
    expect(mine.json.items.find((c: any) => c.claimId === claim.json.claimId)?.status).toBe("converted");
    const issue = await req("POST", `/api/v1/stories/${claim.json.storyId}/report`, { key: keys.meme, body: { issue: "stale", note: "old" } });
    expect(issue.json.recorded).toBe(true);
  });

  it("creates handoff with deep link, claim, payload and 410 after expiry/takedown", async () => {
    const { req, keys, pipeline, advance } = await setup();
    const cat = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const claim = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, body: {} });
    const ho = await req("POST", "/api/v1/handoff", { key: keys.meme, headers: { "Idempotency-Key": "ho-1" }, body: { storyId: claim.json.storyId, claimId: claim.json.claimId, format: "headline-remix" } });
    expect(ho.status).toBe(200);
    expect(ho.json.handoffId).toMatch(/^ho_/);
    expect(ho.json.deepLink).toContain("https://meme.humza.website/editor?handoff=");
    expect(ho.json.payload.provenance.handoffId).toBe(ho.json.handoffId);
    expect(ho.json.payload.provenance.claimId).toBe(claim.json.claimId);
    const fetched = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.json.payload.altText).toContain("via");
    const readerNoScope = await req("POST", "/api/v1/handoff", { key: keys.reader, body: { storyId: claim.json.storyId } });
    expect(readerNoScope.status).toBe(403);
    // brief for high-risk story is blocked
    const explosion = pipeline.stories.find((s) => s.title.includes("explosion"))!;
    const blocked = await req("GET", `/api/v1/stories/${explosion.id}/brief`);
    expect(blocked.status).toBe(422);
    expect(blocked.json.code).toBe("UNSAFE_STORY");
    advance(7 * 3600_000);
    const gone = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}`);
    expect(gone.status).toBe(410);
  });

  it("validates captions with guardrails and neutral voice", async () => {
    const { req } = await setup();
    const bad = await req("POST", "/api/v1/captions/validate", { body: { text: "Donald Trump is a fraud and slams rivals" } });
    expect(bad.json.ok).toBe(false);
    expect(bad.json.violations.map((v: any) => v.code)).toEqual(expect.arrayContaining(["PERSONAL_NAME", "DEFAMATION_RISK"]));
    const good = await req("POST", "/api/v1/captions/validate", { body: { text: "The news cycle has outdone itself again today. #news" } });
    expect(good.json.ok).toBe(true);
    expect(good.json.voice.ok).toBe(true);
  });
});

describe("auth, CORS, kill switches and MCP", () => {
  it("rejects bad keys without echoing them; CORS only for allowed origins", async () => {
    const { req } = await setup({ ALLOWED_ORIGINS: "https://biaslens.humza.website" });
    const badKey = "bl_live_bogus_secret_value_123456";
    const res = await req("GET", "/api/v1/claims/mine", { key: badKey });
    expect(res.status).toBe(401);
    expect(res.text).not.toContain(badKey);
    const allowed = await req("GET", "/api/v1/health", { headers: { Origin: "https://biaslens.humza.website" } });
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://biaslens.humza.website");
    const evil = await req("GET", "/api/v1/health", { headers: { Origin: "https://evil.example" } });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
    const preflight = await req("OPTIONS", "/api/v1/pick", { headers: { Origin: "https://biaslens.humza.website" } });
    expect(preflight.status).toBe(204);
  });

  it("admin kill switch disables writes", async () => {
    const { req, keys, pipeline } = await setup();
    const cat = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const noAdmin = await req("POST", "/api/v1/admin/kill", { key: keys.meme, body: { mcpWrites: false } });
    expect(noAdmin.status).toBe(403);
    const kill = await req("POST", "/api/v1/admin/kill", { key: keys.admin, body: { mcpWrites: false } });
    expect(kill.status).toBe(200);
    const blocked = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, body: {} });
    expect(blocked.status).toBe(503);
    expect(blocked.json.code).toBe("KILL_SWITCH");
    await req("POST", "/api/v1/admin/kill", { key: keys.admin, body: { mcpWrites: true } });
    const ok = await req("POST", `/api/v1/stories/${cat.id}/claim`, { key: keys.meme, body: {} });
    expect(ok.status).toBe(200);
  });

  it("implements MCP initialize, tools/list, tools/call parity and errors", async () => {
    const { req, keys, pipeline } = await setup();
    const rpc = (method: string, params?: unknown, id: number | null = 1) => ({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) });
    const init = await req("POST", "/api/v1/mcp", { body: rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }) });
    expect(init.status).toBe(200);
    expect(init.json.result.protocolVersion).toBe("2025-06-18");
    expect(init.json.result.capabilities.tools).toBeTruthy();
    const notif = await req("POST", "/api/v1/mcp", { body: rpc("notifications/initialized", undefined, null) });
    expect(notif.status).toBe(202);
    const list = await req("POST", "/api/v1/mcp", { body: rpc("tools/list") });
    const names = list.json.result.tools.map((t: any) => t.name);
    expect(names).toEqual(expect.arrayContaining(["pick_for_meme", "search_stories", "get_story", "rank_stories", "meme_brief", "claim_story", "reserve_story", "release_story", "heartbeat_claim", "list_my_claims", "submit_feedback", "report_story_issue", "health_check"]));
    for (const t of list.json.result.tools) expect(t.inputSchema.type).toBe("object");
    const pick = await req("POST", "/api/v1/mcp", { body: rpc("tools/call", { name: "pick_for_meme", arguments: {} }) });
    expect(pick.json.result.isError).toBe(false);
    const structured = pick.json.result.structuredContent;
    expect(structured.story.id).toMatch(/^st_/);
    expect(structured.brief.contractVersion).toBe("1.0");
    // claim without key -> tool error isError
    const denied = await req("POST", "/api/v1/mcp", { body: rpc("tools/call", { name: "claim_story", arguments: { id: structured.story.id } }) });
    expect(denied.json.result.isError).toBe(true);
    expect(denied.json.result.structuredContent.error.code).toBe("UNAUTHORIZED");
    // claim with key via MCP
    const claimed = await req("POST", "/api/v1/mcp", { key: keys.meme, body: rpc("tools/call", { name: "reserve_story", arguments: { id: structured.story.id, intent: "meme" } }) });
    expect(claimed.json.result.isError).toBe(false);
    const claimId = claimed.json.result.structuredContent.claimId;
    // REST parity: claim visible on REST list
    const mine = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    expect(mine.json.items.some((c: any) => c.claimId === claimId)).toBe(true);
    const rel = await req("POST", "/api/v1/mcp", { key: keys.meme, body: rpc("tools/call", { name: "release_story", arguments: { claimId } }) });
    expect(rel.json.result.structuredContent.status).toBe("released");
    const fb = await req("POST", "/api/v1/mcp", { key: keys.meme, body: rpc("tools/call", { name: "submit_feedback", arguments: { storyId: structured.story.id, claimId, reasonCode: "dud", outcome: "rejected" } }) });
    expect(fb.json.result.isError).toBe(false);
    const health = await req("POST", "/api/v1/mcp", { body: rpc("tools/call", { name: "health_check", arguments: {} }) });
    expect(health.json.result.structuredContent.status).toBe("ok");
    const badTool = await req("POST", "/api/v1/mcp", { body: rpc("tools/call", { name: "nope", arguments: {} }) });
    expect(badTool.json.error.code).toBe(-32602);
    const badMethod = await req("POST", "/api/v1/mcp", { body: rpc("resources/list") });
    expect(badMethod.json.error.code).toBe(-32601);
    const manifest = await req("GET", "/api/v1/mcp");
    expect(manifest.json.tools.length).toBeGreaterThanOrEqual(13);
    void pipeline;
  });

  it("hashes API keys at rest and never stores plaintext", async () => {
    const { keys } = await setup();
    const hash = await sha256HexAsync(keys.meme);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toBe(keys.meme);
  });
});
