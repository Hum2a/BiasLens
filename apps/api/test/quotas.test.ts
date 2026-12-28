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
import { TokenBucketLimiter } from "../src/rate-limit";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

describe("token bucket limiter (PRJ-5861)", () => {
  it("consumes capacity, refills over time and returns retry-after", () => {
    let now = 1_000_000;
    const limiter = new TokenBucketLimiter({ now: () => now });
    const cfg = { capacity: 2, refillPerSecond: 1 };
    expect(limiter.consume("claim", "a", cfg)).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.consume("claim", "a", cfg)).toMatchObject({ allowed: true, remaining: 0 });
    const blocked = limiter.consume("claim", "a", cfg);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);
    // separate bucket/actor unaffected
    expect(limiter.consume("claim", "b", cfg).allowed).toBe(true);
    now += 1000;
    expect(limiter.consume("claim", "a", cfg).allowed).toBe(true);
    now += 100;
    expect(limiter.consume("claim", "a", cfg).allowed).toBe(false);
  });

  it("enforces per-IP/per-agent rate limit in API with 429 + Retry-After", async () => {
    const store = new MemoryStore();
    const app = createApp({ store, env: { RATE_LIMIT_CAPTIONS_PER_MIN: "2" } });
    const call = async () => app.request("/api/v1/captions/validate", { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9" }, body: JSON.stringify({ text: "No notes. Just the headline." }) });
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    const third = await call();
    expect(third.status).toBe(429);
    const body = (await third.json()) as any;
    expect(body.code).toBe("RATE_LIMITED");
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("daily quotas + key rotation overlap (PRJ-5862, PRJ-5860)", () => {
  async function setup() {
    let clock = Date.parse("2026-12-28T12:30:00Z");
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
    const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_quota_secret_00001" });
    const meme = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "handoff:write", "feedback:write"], key: "bl_live_meme_quota_secret_000002" });
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [admin.record, meme.record] });
    const env: Record<string, string> = {
      RATE_LIMIT_DISABLED: "1",
      DAILY_QUOTA_PICK: "1",
      DAILY_QUOTA_CLAIM: "1",
      DAILY_QUOTA_HANDOFF: "1",
    };
    const app = createApp({ store, env, now, apiKeys: [admin.record, meme.record] });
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
        json = text;
      }
      return { status: res.status, json, text, headers: res.headers };
    };
    return { req, keys: { admin: admin.plaintext!, meme: meme.plaintext! }, pipeline, advance: (ms: number) => { clock += ms; } };
  }

  it("enforces per-agent daily quotas for pick/claim/handoff and resets on next UTC day", async () => {
    const { req, keys, pipeline, advance } = await setup();
    const active = pipeline.clusters.filter((c) => c.lifecycle !== "archived" && (c.scores?.risk ?? 0) < 60);
    const a = active[0];
    const b = active[1];
    // pick quota 1/day (authenticated)
    expect((await req("POST", "/api/v1/pick", { key: keys.meme, body: {} })).status).toBe(200);
    const pick2 = await req("POST", "/api/v1/pick", { key: keys.meme, body: {} });
    expect(pick2.status).toBe(429);
    expect(pick2.json.code).toBe("DAILY_QUOTA");
    // claim quota 1/day
    const c1 = await req("POST", `/api/v1/stories/${a.id}/claim`, { key: keys.meme, body: {} });
    expect(c1.status).toBe(200);
    const c2 = await req("POST", `/api/v1/stories/${b.id}/claim`, { key: keys.meme, body: {} });
    expect(c2.status).toBe(429);
    expect(c2.json.code).toBe("DAILY_QUOTA");
    // handoff quota 1/day
    const h1 = await req("POST", "/api/v1/handoff", { key: keys.meme, body: { storyId: c1.json.storyId, claimId: c1.json.claimId } });
    expect(h1.status).toBe(200);
    const h2 = await req("POST", "/api/v1/handoff", { key: keys.meme, body: { storyId: c1.json.storyId, claimId: c1.json.claimId } });
    expect(h2.status).toBe(429);
    expect(h2.json.code).toBe("DAILY_QUOTA");
    // next UTC day resets quotas
    advance(24 * 3600_000);
    expect((await req("POST", "/api/v1/pick", { key: keys.meme, body: {} })).status).toBe(200);
    expect((await req("POST", `/api/v1/stories/${b.id}/claim`, { key: keys.meme, body: {} })).status).toBe(200);
  });

  it("rotates keys with overlap grace window: old key valid until validUntil then 401; new key works", async () => {
    const { req, keys, advance } = await setup();
    const issued = await req("POST", "/api/v1/admin/keys", { key: keys.admin, body: { agent: "rotate-agent", scopes: ["stories:read"], expiresInDays: 30 } });
    expect(issued.status).toBe(201);
    const oldKey: string = issued.json.plaintextKey;
    const oldId: string = issued.json.key.id;
    expect((await req("GET", "/api/v1/claims/mine", { key: oldKey })).status).toBe(200);
    const rotated = await req("POST", `/api/v1/admin/keys/${oldId}/rotate`, { key: keys.admin, body: { graceSeconds: 60, expiresInDays: 10 } });
    expect(rotated.status).toBe(201);
    const newKey: string = rotated.json.plaintextKey;
    expect(newKey).not.toBe(oldKey);
    expect(rotated.json.old.validUntil).toBeTruthy();
    expect(JSON.stringify(rotated.json.new)).not.toContain(newKey);
    // both work during grace
    expect((await req("GET", "/api/v1/claims/mine", { key: oldKey })).status).toBe(200);
    expect((await req("GET", "/api/v1/claims/mine", { key: newKey })).status).toBe(200);
    // after grace old fails, new continues
    advance(61_000);
    expect((await req("GET", "/api/v1/claims/mine", { key: oldKey })).status).toBe(401);
    expect((await req("GET", "/api/v1/claims/mine", { key: newKey })).status).toBe(200);
    // rotate with zero grace revokes old immediately
    const rotated0 = await req("POST", `/api/v1/admin/keys/${rotated.json.new.id}/rotate`, { key: keys.admin, body: { graceSeconds: 0 } });
    expect(rotated0.status).toBe(201);
    expect((await req("GET", "/api/v1/claims/mine", { key: newKey })).status).toBe(401);
    expect((await req("GET", "/api/v1/claims/mine", { key: rotated0.json.plaintextKey })).status).toBe(200);
    // rotating revoked key conflicts; unknown 404
    expect((await req("POST", `/api/v1/admin/keys/${rotated.json.new.id}/rotate`, { key: keys.admin, body: {} })).status).toBe(409);
    expect((await req("POST", "/api/v1/admin/keys/key_unknown/rotate", { key: keys.admin, body: {} })).status).toBe(404);
  });
});
