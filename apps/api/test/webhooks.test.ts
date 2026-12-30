import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, inQuietHours, validateEvent, type Claim, type Feed, type FeedItem, type Publisher, type SourceRegistry, type StoryCluster } from "@biaslens/shared";
import { SafeFetcher, parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { runPipeline } from "@biaslens/core";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord, type AuthContext } from "../src/auth";
import { WebhookService, verifyWebhookSignature } from "../src/webhooks";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

interface Captured {
  url: string;
  headers: Headers;
  body: string;
}

function makeReceiver() {
  const state = {
    calls: [] as Captured[],
    statusFor: (_url: string, _call: number): number => 200,
  };
  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    const body = typeof init?.body === "string" ? init.body : "";
    const callIdx = state.calls.length;
    state.calls.push({ url: String(input), headers, body });
    const status = state.statusFor(String(input), callIdx);
    return new Response(status >= 200 && status < 300 ? "ok" : "fail", { status });
  };
  return { state, fetchImpl };
}

async function setup(opts: { registry?: SourceRegistry; emptyData?: boolean; resolveHost?: (h: string) => Promise<string[]>; env?: Record<string, string>; ingestionFetcher?: SafeFetcher } = {}) {
  let nowMs = Date.parse("2026-12-28T12:30:00Z");
  const now = () => new Date(nowMs);
  const registry = opts.registry ?? SOURCE_REGISTRY_SEED;
  const bySource = Object.fromEntries(registry.publishers.map((p) => [p.id, p]));
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
  if (!opts.emptyData) {
    const bbcFeed = registry.feeds.find((f) => f.id === "bbc-news-world-rss")!;
    const guardianFeed = registry.feeds.find((f) => f.id === "guardian-world-rss")!;
    const gdeltFeed = registry.feeds.find((f) => f.id === "gdelt-doc")!;
    for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
    for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
    for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
  }
  const pipeline = opts.emptyData ? { stories: [], clusters: [] } : runPipeline(raw, { now: now(), publishers: registry.publishers, feeds: registry.feeds });
  const meme = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write", "subscriptions:write"], key: "bl_live_meme_webhook_secret_01" });
  const other = await makeApiKeyRecord({ agent: "other-agent", scopes: ["stories:read", "stories:claim", "subscriptions:write"], key: "bl_live_other_webhook_secret_02" });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_webhook_secret_03" });
  const keys = { meme: meme.plaintext!, other: other.plaintext!, admin: admin.plaintext! };
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [meme.record, other.record, admin.record] });
  const receiver = makeReceiver();
  const env = { RATE_LIMIT_DISABLED: "1", WEBHOOK_BACKOFF_BASE_MS: "0", WEBHOOK_MAX_ATTEMPTS: "3", ...(opts.env ?? {}) };
  const app = createApp({ store, registry, env, now, apiKeys: [meme.record, other.record, admin.record], fetchImpl: receiver.fetchImpl, resolveHost: opts.resolveHost, ingestionFetcher: opts.ingestionFetcher });
  const req = async (method: string, p: string, o: { key?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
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
  const advance = (ms: number) => {
    nowMs += ms;
  };
  return { req, keys, store, registry, pipeline, receiver, advance, now, app };
}

function authFor(agent: string): AuthContext {
  return { agent, scopes: ["subscriptions:write"], keyId: "key_test" };
}

function withHighScores(cluster: StoryCluster, meme: number, virality = 80, freshness = 80): StoryCluster {
  return { ...cluster, scores: { ...(cluster.scores ?? { virality: 0, memeability: 0, freshness: 0, risk: 0, diversity: 0 }), memeability: meme, virality, freshness, risk: 10 } };
}

describe("Subscriptions, webhook delivery and events (PRJ-5906..5913)", () => {
  it("creates verified subscriptions owner-scoped and blocks private/unsafe URLs (PRJ-5906, 5909)", async () => {
    const { req, keys, receiver } = await setup();
    // SSRF / scheme guards
    for (const url of ["http://receiver.example/hook", "http://127.0.0.1/hook", "https://localhost/hook", "https://169.254.169.254/hook", "https://10.0.0.5/hook"]) {
      const bad = await req("POST", "/api/v1/subscriptions", { key: keys.meme, body: { url, filters: { topic: "weird" } } });
      expect(bad.status).toBe(400);
      expect(["WEBHOOK_URL_BLOCKED", "VALIDATION_ERROR"]).toContain(bad.json.code);
    }
    // Create valid subscription -> verification challenge sent, marked verified on 2xx
    const created = await req("POST", "/api/v1/subscriptions", { key: keys.meme, body: { name: "weird watch", url: "https://receiver.example/hook", filters: { topic: "weird", minMeme: 20 }, mode: "realtime" } });
    expect(created.status).toBe(201);
    expect(created.json.subscriptionId).toMatch(/^sub_/);
    expect(created.json.verified).toBe(true);
    expect(created.json.verification.ok).toBe(true);
    expect(created.json.signingSecret).toMatch(/^whsec_/);
    expect(created.json.signingSecret).toBe(receiver.state.calls[0].headers.get("BiasLens-Signature") ? created.json.signingSecret : "");
    expect(receiver.state.calls.length).toBe(1);
    const verifyBody = JSON.parse(receiver.state.calls[0].body);
    expect(verifyBody.type).toBe("webhook.verification");
    expect(validateEvent(verifyBody).ok).toBe(true);
    const sigHeader = receiver.state.calls[0].headers.get("BiasLens-Signature")!;
    const verifyTs = Number(receiver.state.calls[0].headers.get("BiasLens-Timestamp"));
    expect(await verifyWebhookSignature(created.json.signingSecret, sigHeader, receiver.state.calls[0].body, verifyTs)).toBe(true);
    expect(await verifyWebhookSignature("wrong-secret", sigHeader, receiver.state.calls[0].body, verifyTs)).toBe(false);
    expect(await verifyWebhookSignature(created.json.signingSecret, sigHeader, receiver.state.calls[0].body, verifyTs + 1000)).toBe(false);

    // List never leaks secret; owner scoping on get/update/delete
    const list = await req("GET", "/api/v1/subscriptions", { key: keys.meme });
    expect(list.status).toBe(200);
    expect(list.json.count).toBe(1);
    expect(list.json.items[0].signingSecret).toBeUndefined();
    expect(list.text).not.toContain(created.json.signingSecret);
    const otherGet = await req("GET", `/api/v1/subscriptions/${created.json.subscriptionId}`, { key: keys.other });
    expect(otherGet.status).toBe(404);
    const otherPatch = await req("PATCH", `/api/v1/subscriptions/${created.json.subscriptionId}`, { key: keys.other, body: { enabled: false } });
    expect(otherPatch.status).toBe(404);
    const otherDelete = await req("DELETE", `/api/v1/subscriptions/${created.json.subscriptionId}`, { key: keys.other });
    expect(otherDelete.status).toBe(404);

    // Pause/resume/update, URL change requires re-verification
    receiver.state.statusFor = () => 500;
    const moved = await req("PATCH", `/api/v1/subscriptions/${created.json.subscriptionId}`, { key: keys.meme, body: { url: "https://receiver.example/new-hook" } });
    expect(moved.status).toBe(200);
    expect(moved.json.verified).toBe(false);
    expect(moved.json.verification.ok).toBe(false);
    expect(moved.json.verificationToken).toBeTruthy();
    receiver.state.statusFor = () => 200;
    const verified = await req("POST", `/api/v1/subscriptions/${created.json.subscriptionId}/verify`, { key: keys.meme });
    expect(verified.status).toBe(200);
    expect(verified.json.verified).toBe(true);
    const paused = await req("PATCH", `/api/v1/subscriptions/${created.json.subscriptionId}`, { key: keys.meme, body: { enabled: false } });
    expect(paused.json.enabled).toBe(false);
    const resumed = await req("PATCH", `/api/v1/subscriptions/${created.json.subscriptionId}`, { key: keys.meme, body: { enabled: true } });
    expect(resumed.json.enabled).toBe(true);
    const del = await req("DELETE", `/api/v1/subscriptions/${created.json.subscriptionId}`, { key: keys.meme });
    expect(del.json.deleted).toBe(true);
    expect((await req("GET", `/api/v1/subscriptions/${created.json.subscriptionId}`, { key: keys.meme })).status).toBe(404);
  });

  it("blocks DNS-rebinding webhook hosts at creation and re-checks on delivery (PRJ-5909)", async () => {
    let resolved = ["93.184.216.34"];
    const { req, keys, receiver } = await setup({ resolveHost: async () => resolved });
    const privateCreate = await req("POST", "/api/v1/subscriptions", { key: keys.meme, body: { url: "https://rebind.example/hook" } });
    expect(privateCreate.status).toBe(201);
    const subId = privateCreate.json.subscriptionId;
    // Simulate DNS rebinding: same hostname now resolves to loopback before delivery
    resolved = ["127.0.0.1"];
    const test = await req("POST", `/api/v1/subscriptions/${subId}/test`, { key: keys.meme });
    expect(test.status).toBe(200);
    expect(test.json.delivery.status).not.toBe("delivered");
    expect(test.json.delivery.responseCode).toBeNull();
    expect(test.json.delivery.error).toMatch(/private|unsafe|rejected/i);
    // Receiver got only the creation challenge, not the blocked delivery
    expect(receiver.state.calls.length).toBe(1);
    // Pending retries eventually dead-letter while still blocked
    await req("POST", "/api/v1/admin/webhooks/process", { key: keys.admin });
    await req("POST", "/api/v1/admin/webhooks/process", { key: keys.admin });
    const deliveries = await req("GET", `/api/v1/subscriptions/${subId}/deliveries`, { key: keys.meme });
    expect(deliveries.json.items[0].status).toBe("dead_letter");
    expect(deliveries.json.deadLetters).toBe(1);
    expect(receiver.state.calls.length).toBe(1);
  });

  it("sends signed test events, retries with backoff, dead-letters and replays (PRJ-5907, 5912)", async () => {
    const { req, keys, receiver } = await setup();
    const created = await req("POST", "/api/v1/subscriptions", { key: keys.meme, body: { url: "https://receiver.example/hook" } });
    const subId = created.json.subscriptionId;
    const secret = created.json.signingSecret;
    receiver.state.calls.length = 0; // ignore verification exchange

    // Fails twice, then succeeds on third attempt
    let failsLeft = 2;
    receiver.state.statusFor = () => (failsLeft-- > 0 ? 500 : 200);
    const first = await req("POST", `/api/v1/subscriptions/${subId}/test`, { key: keys.meme });
    expect(first.status).toBe(200);
    expect(first.json.delivery.status).toBe("pending");
    expect(first.json.delivery.attempt).toBe(1);
    expect(first.json.delivery.responseCode).toBe(500);
    expect(first.json.event.type).toBe("subscription.test");
    expect(validateEvent(first.json.event).ok).toBe(true);
    // Receiver can verify signature of the test event
    const call0 = receiver.state.calls[0];
    const ts0 = Number(call0.headers.get("BiasLens-Timestamp"));
    expect(call0.headers.get("X-BiasLens-Event-Type")).toBe("subscription.test");
    expect(await verifyWebhookSignature(secret, call0.headers.get("BiasLens-Signature")!, call0.body, ts0)).toBe(true);
    expect(await verifyWebhookSignature(secret, call0.headers.get("BiasLens-Signature")!, call0.body + "x", ts0)).toBe(false);
    const retry1 = await req("POST", "/api/v1/admin/webhooks/process", { key: keys.admin });
    expect(retry1.json.processed).toBe(1);
    expect(retry1.json.delivered).toBe(0);
    const retry2 = await req("POST", "/api/v1/admin/webhooks/process", { key: keys.admin });
    expect(retry2.json.delivered).toBe(1);
    expect(receiver.state.calls.length).toBe(3);
    // Signature valid on each attempt (same event id across attempts)
    for (const c of receiver.state.calls) {
      const ts = Number(c.headers.get("BiasLens-Timestamp"));
      expect(await verifyWebhookSignature(secret, c.headers.get("BiasLens-Signature")!, c.body, ts)).toBe(true);
      expect(c.headers.get("X-BiasLens-Event-Id")).toBe(first.json.eventId);
    }
    const log = await req("GET", `/api/v1/subscriptions/${subId}/deliveries`, { key: keys.meme });
    expect(log.json.items[0].status).toBe("delivered");
    expect(log.json.items[0].attempt).toBe(3);
    expect(log.json.items[0].responseCode).toBe(200);
    expect(log.json.items[0].latencyMs).toBeGreaterThanOrEqual(0);
    expect(log.json.items[0].deliveredAt).toBeTruthy();

    // Dead-letter then replay to a healthy receiver
    receiver.state.calls.length = 0;
    receiver.state.statusFor = () => 500;
    const failing = await req("POST", `/api/v1/subscriptions/${subId}/test`, { key: keys.meme });
    const failingId = failing.json.delivery.deliveryId;
    await req("POST", "/api/v1/admin/webhooks/process", { key: keys.admin });
    await req("POST", "/api/v1/admin/webhooks/process", { key: keys.admin });
    const dead = await req("GET", `/api/v1/subscriptions/${subId}/deliveries?status=dead_letter`, { key: keys.meme });
    expect(dead.json.items[0].deliveryId).toBe(failingId);
    expect(dead.json.items[0].status).toBe("dead_letter");
    expect(dead.json.items[0].attempt).toBe(3);
    receiver.state.statusFor = () => 200;
    receiver.state.calls.length = 0;
    const replay = await req("POST", `/api/v1/subscriptions/${subId}/deliveries/${failingId}/replay`, { key: keys.meme });
    expect(replay.status).toBe(200);
    expect(replay.json.replayOf).toBe(failingId);
    expect(replay.json.delivery.status).toBe("delivered");
    expect(replay.json.delivery.eventId).toBe(failing.json.eventId);
    expect(receiver.state.calls.length).toBe(1);
    const after = await req("GET", `/api/v1/subscriptions/${subId}/deliveries`, { key: keys.meme });
    expect(after.json.items.find((d: any) => d.deliveryId === replay.json.delivery.deliveryId).status).toBe("delivered");
  });

  it("matches new stories during ingest, delivers only to matching subscriptions, and replays events from a cursor (PRJ-5906, 5908, 5911)", async () => {
    const registry: SourceRegistry = {
      ...SOURCE_REGISTRY_SEED,
      feeds: SOURCE_REGISTRY_SEED.feeds.map((f) => ({ ...f, enabled: f.id === "bbc-news-world-rss" })),
    };
    const ingestionFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => {
        if (String(url).endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200, headers: { "content-type": "text/plain" } });
        return new Response(fixture("rss/bbc-world.xml"), { status: 200, headers: { "content-type": "application/rss+xml" } });
      },
    });
    const { req, keys, receiver } = await setup({ registry, emptyData: true, ingestionFetcher });
    const matchSub = await req("POST", "/api/v1/subscriptions", { key: keys.meme, body: { name: "cat watch", url: "https://receiver.example/match", filters: { q: "cat" } } });
    const noMatchSub = await req("POST", "/api/v1/subscriptions", { key: keys.meme, body: { name: "nomatch watch", url: "https://receiver.example/nomatch", filters: { q: "zzzznotfound" } } });
    expect(matchSub.json.verified).toBe(true);
    expect(noMatchSub.json.verified).toBe(true);
    receiver.state.calls.length = 0;

    const ingest = await req("POST", "/api/v1/admin/ingest", { key: keys.admin, body: { forceAll: true, maxFeeds: 1 } });
    expect(ingest.status).toBe(200);
    expect(ingest.json.summary.clusters).toBeGreaterThan(0);
    expect(ingest.json.webhooks.matched).toBeGreaterThanOrEqual(1);
    expect(ingest.json.webhooks.breaking).toBe(0);
    // Only the matching subscription received a story.matched webhook
    const matchCalls = receiver.state.calls.filter((c) => c.url.endsWith("/match"));
    const noMatchCalls = receiver.state.calls.filter((c) => c.url.endsWith("/nomatch"));
    expect(matchCalls.length).toBeGreaterThanOrEqual(1);
    expect(noMatchCalls.length).toBe(0);
    const secret = matchSub.json.signingSecret;
    for (const c of matchCalls) {
      expect(c.headers.get("X-BiasLens-Event-Type")).toBe("story.matched");
      const ts = Number(c.headers.get("BiasLens-Timestamp"));
      expect(await verifyWebhookSignature(secret, c.headers.get("BiasLens-Signature")!, c.body, ts)).toBe(true);
      const parsed = JSON.parse(c.body);
      expect(parsed.type).toBe("story.matched");
      expect(parsed.version).toBe("1");
      expect(validateEvent(parsed).ok).toBe(true);
      expect(parsed.data.subscriptionId).toBe(matchSub.json.subscriptionId);
      expect(parsed.data.headline.toLowerCase()).toContain("cat");
      expect(parsed.data.claimStatus).toBe("unclaimed");
    }

    // Pull catch-up shares event IDs and validates against catalogue
    const events = await req("GET", "/api/v1/events", { key: keys.meme });
    expect(events.status).toBe(200);
    expect(events.json.items.length).toBe(matchCalls.length);
    for (const ev of events.json.items) {
      expect(validateEvent(ev).ok).toBe(true);
      expect(ev.type).toBe("story.matched");
      expect(matchCalls.some((c) => c.headers.get("X-BiasLens-Event-Id") === ev.id)).toBe(true);
    }
    const ids = events.json.items.map((e: any) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const first = events.json.items[0];
    const page = await req("GET", `/api/v1/events?since=${encodeURIComponent(first.id)}&limit=1`, { key: keys.meme });
    expect(page.json.since).toBe(first.id);
    for (const ev of page.json.items) expect(ev.id).not.toBe(first.id);
    if (events.json.items.length > 1) expect(page.json.hasMore).toBe(true);
    const badCursor = await req("GET", "/api/v1/events?since=evt_missing", { key: keys.meme });
    expect(badCursor.status).toBe(400);
    expect(badCursor.json.code).toBe("INVALID_CURSOR");
    expect((await req("GET", "/api/v1/events")).status).toBe(401);

    // Second ingest of the same unchanged feed creates no new clusters -> no duplicate events
    const before = receiver.state.calls.length;
    const again = await req("POST", "/api/v1/admin/ingest", { key: keys.admin, body: { forceAll: true, maxFeeds: 1 } });
    expect(again.status).toBe(200);
    expect(receiver.state.calls.length).toBe(before);
    const events2 = await req("GET", "/api/v1/events", { key: keys.meme });
    expect(events2.json.items.length).toBe(events.json.items.length);
  });

  it("batches digest subscriptions (top-N deduped, claim status refreshed) (PRJ-5910)", async () => {
    const { store, registry, pipeline, receiver, now } = await setup();
    receiver.state.calls.length = 0;
    const webhooks = new WebhookService({ store, registry, env: { SUBSCRIPTION_HOURLY_MS: "3600000" }, now, fetchImpl: receiver.fetchImpl });
    const auth = authFor("meme-agent");
    const created = await webhooks.createSubscription({ url: "https://receiver.example/digest", mode: "hourly", digestLimit: 2, filters: {} }, auth);
    expect(created.verified).toBe(true);
    receiver.state.calls.length = 0; // ignore verification
    const clusters = pipeline.clusters.slice(0, 3).map((c, i) => withHighScores(c, [50, 90, 70][i], 20, 20));
    expect(clusters.length).toBe(3);
    const stories = pipeline.stories;
    const at0 = now();
    const d1 = await webhooks.dispatchNewClusters(clusters, stories, at0);
    expect(d1.matched).toBe(3);
    expect(d1.digestsSent).toBe(0);
    expect(receiver.state.calls.length).toBe(0);
    // Duplicate dispatch dedupes buffer entries
    await webhooks.dispatchNewClusters(clusters, stories, at0);
    const listed = await webhooks.listSubscriptions(auth);
    expect(listed.items[0].pendingDigestItems).toBe(3);
    // Claim the top-meme cluster's story before digest send -> status refreshed at send time
    const topCluster = clusters[1];
    const topStoryId = topCluster.representativeArticleId;
    const claim: Claim = {
      claimId: "clm_digesttest",
      storyId: topStoryId,
      clusterId: topCluster.id,
      agent: "meme-agent",
      intent: "meme",
      status: "active",
      createdAt: at0.toISOString(),
      expiresAt: new Date(at0.getTime() + 3600_000).toISOString(),
    };
    await store.saveClaim(claim);
    // Still within interval -> no digest yet
    const early = await webhooks.processDue(new Date(at0.getTime() + 1000));
    expect(early.digestsSent).toBe(0);
    const due = await webhooks.processDue(new Date(at0.getTime() + 3_600_001));
    expect(due.digestsSent).toBe(1);
    expect(receiver.state.calls.length).toBe(1);
    const call = receiver.state.calls[0];
    const body = JSON.parse(call.body);
    expect(body.type).toBe("subscription.digest");
    expect(validateEvent(body).ok).toBe(true);
    expect(body.data.mode).toBe("hourly");
    expect(body.data.items.length).toBe(2);
    expect(body.data.items[0].storyId).toBe(topStoryId);
    expect(body.data.items[0].memeability).toBe(90);
    expect(body.data.items[0].claimStatus).toBe("claimed");
    expect(body.data.items[1].memeability).toBe(70);
    expect(body.data.totalMatched).toBe(3);
    expect(body.data.truncated).toBe(true);
    expect(await verifyWebhookSignature(created.signingSecret!, call.headers.get("BiasLens-Signature")!, call.body, Number(call.headers.get("BiasLens-Timestamp")))).toBe(true);
    const after = await webhooks.listSubscriptions(auth);
    expect(after.items[0].pendingDigestItems).toBe(0);
    // Events endpoint shares digest event ID
    const events = await webhooks.listEvents({}, auth);
    expect(events.items.some((e: any) => e.id === body.id && e.type === "subscription.digest")).toBe(true);
  });

  it("breaking-alert subscriptions cross thresholds, alert once per cluster and respect the cooldown cap (PRJ-5913)", async () => {
    let nowMs = Date.parse("2026-12-28T12:30:00Z");
    const { store, registry, pipeline, receiver } = await setup();
    receiver.state.calls.length = 0;
    const webhooks = new WebhookService({ store, registry, env: {}, now: () => new Date(nowMs), fetchImpl: receiver.fetchImpl });
    const auth = authFor("meme-agent");
    await webhooks.createSubscription({ url: "https://receiver.example/breaking", kind: "breaking", breaking: { minMeme: 70, minVelocity: 60, cooldownMinutes: 60 } }, auth);
    receiver.state.calls.length = 0;
    const clusters = pipeline.clusters.slice(0, 3);
    expect(clusters.length).toBe(3);
    const A = withHighScores(clusters[0], 90, 80, 80); // velocity 80
    const B = withHighScores(clusters[1], 80, 70, 70); // velocity 70
    const C = withHighScores(clusters[2], 40, 90, 90); // meme below threshold
    const stories = pipeline.stories;
    const r1 = await webhooks.dispatchNewClusters([A], stories, new Date(nowMs));
    expect(r1.breaking).toBe(1);
    expect(receiver.state.calls.length).toBe(1);
    const alert = JSON.parse(receiver.state.calls[0].body);
    expect(alert.type).toBe("story.matched");
    expect(validateEvent(alert).ok).toBe(true);
    expect(alert.data.reason).toBe("breaking_alert");
    expect(alert.data.velocity).toBe(80);
    expect(alert.data.scores.memeability).toBe(90);
    // Same cluster again -> no second alert
    const r2 = await webhooks.dispatchNewClusters([A], stories, new Date(nowMs + 1000));
    expect(r2.breaking).toBe(0);
    expect(receiver.state.calls.length).toBe(1);
    // Different high cluster inside cooldown -> rate-capped
    nowMs += 60_000;
    const r3 = await webhooks.dispatchNewClusters([B], stories, new Date(nowMs));
    expect(r3.breaking).toBe(0);
    expect(receiver.state.calls.length).toBe(1);
    // Low meme cluster never alerts
    nowMs += 61 * 60_000;
    const r4 = await webhooks.dispatchNewClusters([C], stories, new Date(nowMs));
    expect(r4.breaking).toBe(0);
    // After cooldown, B alerts
    const r5 = await webhooks.dispatchNewClusters([B], stories, new Date(nowMs));
    expect(r5.breaking).toBe(1);
    expect(receiver.state.calls.length).toBe(2);
    // A still never alerts again even after cooldown
    nowMs += 61 * 60_000;
    const r6 = await webhooks.dispatchNewClusters([A], stories, new Date(nowMs));
    expect(r6.breaking).toBe(0);
  });

  it("filters breaking alerts, sends the strongest first and lets older stories take off (PRJ-5441)", async () => {
    const { store, registry, pipeline, receiver } = await setup();
    let at = new Date("2026-12-28T12:30:00Z");
    const webhooks = new WebhookService({ store, registry, env: {}, now: () => at, fetchImpl: receiver.fetchImpl });
    const auth = authFor("meme-agent");
    const sent = () => receiver.state.calls.map((c) => JSON.parse(c.body)).filter((e) => e.type === "story.matched").map((e) => e.data.clusterId);
    const [a, b, c] = pipeline.clusters.slice(0, 3).map((x) => ({ ...x, topics: ["science"] }));
    await webhooks.createSubscription({ url: "https://receiver.example/breaking", kind: "breaking", filters: { topic: "sport,science", maxRisk: 100 } }, auth);
    const weaker = withHighScores(a, 80, 80, 80);
    const stronger = withHighScores(b, 95, 80, 80);
    const wrongTopic = { ...withHighScores(c, 99, 90, 90), topics: ["politics"] };
    expect((await webhooks.dispatchNewClusters([weaker, wrongTopic, stronger], pipeline.stories, at)).breaking).toBe(1);
    expect(sent()).toEqual([b.id]);
    // An older story that changed can alert later, even when this update did not load its text.
    at = new Date("2026-12-28T20:00:00Z");
    expect((await webhooks.dispatchNewClusters([], [], at, [weaker, stronger])).breaking).toBe(1);
    expect(sent()).toEqual([b.id, a.id]);
  });

  it("holds alerts in quiet hours, then sends the best one that is still up (PRJ-5441)", async () => {
    const { store, registry, pipeline, receiver } = await setup();
    let at = new Date("2026-12-28T06:00:00Z");
    const webhooks = new WebhookService({ store, registry, env: {}, now: () => at, fetchImpl: receiver.fetchImpl });
    const auth = authFor("meme-agent");
    const sent = () => receiver.state.calls.map((c) => JSON.parse(c.body)).filter((e) => e.type === "story.matched").map((e) => e.data.clusterId);
    const sub = await webhooks.createSubscription({ url: "https://receiver.example/breaking", kind: "breaking", breaking: { minMeme: 75, quietHours: { start: "22:00", end: "08:00" } } }, auth);
    expect(sub.breaking).toMatchObject({ minMeme: 75, quietHours: { timeZone: "Europe/London" } });
    const [a, b] = pipeline.clusters.slice(0, 2);
    const night = [withHighScores(a, 95, 80, 80), withHighScores(b, 85, 80, 80)];
    expect((await webhooks.dispatchNewClusters(night, pipeline.stories, at)).breaking).toBe(0);
    expect((await webhooks.dispatchNewClusters([], [], at, night)).breaking).toBe(0);
    expect(sent()).toEqual([]);
    expect((await webhooks.listSubscriptions(auth)).items[0].pendingDigestItems).toBe(2);
    // The strongest was taken down overnight.
    await store.upsertStoriesAndClusters([], [{ ...a, lifecycle: "takedown" }]);
    at = new Date("2026-12-28T13:00:00Z");
    expect((await webhooks.dispatchNewClusters([], [], at)).breaking).toBe(1);
    expect(sent()).toEqual([b.id]);
    expect((await webhooks.listSubscriptions(auth)).items[0].pendingDigestItems).toBe(0);
    // Changing one setting keeps the others, and null turns quiet hours off.
    expect((await webhooks.updateSubscription(sub.subscriptionId, { breaking: { cooldownMinutes: 90 } }, auth)).breaking).toMatchObject({ minMeme: 75, cooldownMinutes: 90, quietHours: { start: "22:00" } });
    expect((await webhooks.updateSubscription(sub.subscriptionId, { breaking: { quietHours: null } }, auth)).breaking).toMatchObject({ minMeme: 75, quietHours: null });
  });

  it("drops held alerts after 12 hours and refuses bad quiet hours (PRJ-5441)", async () => {
    const { store, registry, pipeline, receiver } = await setup();
    let at = new Date("2026-12-28T06:00:00Z");
    const webhooks = new WebhookService({ store, registry, env: {}, now: () => at, fetchImpl: receiver.fetchImpl });
    const auth = authFor("meme-agent");
    await webhooks.createSubscription({ url: "https://receiver.example/breaking", kind: "breaking", breaking: { quietHours: { start: "22:00", end: "08:00" } } }, auth);
    await webhooks.dispatchNewClusters([withHighScores(pipeline.clusters[0], 95, 80, 80)], pipeline.stories, at);
    at = new Date("2026-12-28T20:00:00Z");
    expect((await webhooks.dispatchNewClusters([], [], at)).breaking).toBe(0);
    for (const quietHours of [{ start: "25:00", end: "08:00" }, { start: "08:00", end: "08:00" }, { start: "22:00", end: "08:00", timeZone: "Mars/Base" }])
      await expect(webhooks.createSubscription({ url: "https://receiver.example/b", kind: "breaking", breaking: { quietHours } }, auth)).rejects.toMatchObject({ status: 400 });
    // London is an hour ahead of UTC in summer.
    const quiet = { start: "22:00", end: "08:00", timeZone: "Europe/London" };
    expect(inQuietHours(quiet, new Date("2026-07-01T07:30:00Z"))).toBe(false);
    expect(inQuietHours(quiet, new Date("2026-07-01T21:30:00Z"))).toBe(true);
    expect(inQuietHours({ ...quiet, start: "09:00", end: "17:00" }, new Date("2026-12-01T17:00:00Z"))).toBe(false);
  });

  it("emits catalogue-valid claim.expiring, post.published and meme.completed events (PRJ-5908)", async () => {
    const { req, keys, receiver, pipeline, advance } = await setup();
    const created = await req("POST", "/api/v1/subscriptions", { key: keys.meme, body: { url: "https://receiver.example/events", filters: {} } });
    expect(created.json.verified).toBe(true);
    receiver.state.calls.length = 0;

    // claim -> nudge -> claim.expiring
    const story = pipeline.stories[0];
    const claimed = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.meme, body: { intent: "meme", ttlSeconds: 100 } });
    expect(claimed.status).toBe(200);
    advance(76_000);
    const mine = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    expect(mine.json.nudges.length).toBe(1);

    // posted feedback -> post.published
    const fb = await req("POST", "/api/v1/feedback", {
      key: keys.meme,
      body: { storyId: story.id, claimId: claimed.json.claimId, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/42" },
    });
    expect(fb.status).toBe(200);

    // handoff -> meme.completed (pick a low-risk story)
    const lowRisk = pipeline.stories.find((s) => (pipeline.clusters.find((c) => c.id === s.clusterId)?.scores?.risk ?? 100) < 85) ?? story;
    const ho = await req("POST", "/api/v1/handoff", { key: keys.meme, body: { storyId: lowRisk.id, format: "two-panel", preset: "meme-hunt" } });
    expect(ho.status).toBe(200);

    const events = await req("GET", "/api/v1/events?limit=50", { key: keys.meme });
    expect(events.status).toBe(200);
    const types = events.json.items.map((e: any) => e.type);
    expect(types).toContain("claim.expiring");
    expect(types).toContain("post.published");
    expect(types).toContain("meme.completed");
    for (const ev of events.json.items) expect(validateEvent(ev).ok).toBe(true);
    const claimEv = events.json.items.find((e: any) => e.type === "claim.expiring");
    expect(claimEv.agent).toBe("meme-agent");
    expect(claimEv.data.claimId).toBe(claimed.json.claimId);
    expect(claimEv.data.graceUntil).toBeTruthy();
    const postEv = events.json.items.find((e: any) => e.type === "post.published");
    expect(postEv.data.postedUrl).toBe("https://meme.humza.website/p/42");
    expect(postEv.data.feedbackId).toBe(fb.json.feedbackId);
    const memeEv = events.json.items.find((e: any) => e.type === "meme.completed");
    expect(memeEv.data.handoffId).toBe(ho.json.handoffId);
    expect(memeEv.data.format).toBe("two-panel");
    // ordered oldest -> newest by createdAt, then event id
    for (let i = 1; i < events.json.items.length; i++) {
      const prev = events.json.items[i - 1];
      const cur = events.json.items[i];
      expect(prev.createdAt < cur.createdAt || (prev.createdAt === cur.createdAt && prev.id < cur.id)).toBe(true);
    }

    // Every emitted event was also delivered signed to the verified realtime subscription
    const deliveredTypes = receiver.state.calls.map((c) => c.headers.get("X-BiasLens-Event-Type"));
    expect(deliveredTypes).toEqual(expect.arrayContaining(["claim.expiring", "post.published", "meme.completed"]));
    expect(deliveredTypes.every((t) => t !== "story.matched")).toBe(true); // filters never ran (no new clusters)
    for (const c of receiver.state.calls) {
      const sig = c.headers.get("BiasLens-Signature")!;
      expect(await verifyWebhookSignature(created.json.signingSecret, sig, c.body, Number(c.headers.get("BiasLens-Timestamp")))).toBe(true);
      const parsed = JSON.parse(c.body);
      expect(validateEvent(parsed).ok).toBe(true);
      expect(c.headers.get("X-BiasLens-Event-Id")).toBe(parsed.id);
    }
    // Delivered IDs match the pull events endpoint
    const deliveredIds = new Set(receiver.state.calls.map((c) => c.headers.get("X-BiasLens-Event-Id")));
    for (const ev of events.json.items) expect(deliveredIds.has(ev.id)).toBe(true);
  });
});
