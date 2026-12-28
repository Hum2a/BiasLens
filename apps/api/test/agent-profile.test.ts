import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { runPipeline } from "@biaslens/core";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { loadApiKeysFromEnv, makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

const PROFILE = { name: "Meme Agent Alpha", owner: "Humza / lore drops", purpose: "Draft safe meme captions", contact: "ops@lore.example" };

async function setup() {
  const now = () => new Date("2026-12-28T12:30:00Z");
  const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
  const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
  const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
  for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
  for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
  for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
  const pipeline = runPipeline(raw, { now: now(), publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_profile_secret_01" });
  const other = await makeApiKeyRecord({ agent: "other-agent", scopes: ["stories:read", "stories:claim"], key: "bl_live_other_profile_secret_02" });
  const keys = { admin: admin.plaintext!, other: other.plaintext! };
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [admin.record, other.record] });
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1", DAILY_QUOTA_PICK: "123" }, now, apiKeys: [admin.record, other.record] });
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
    return { status: res.status, json, text };
  };
  return { req, keys, pipeline };
}

describe("Agent identity profiles and /me (PRJ-5867)", () => {
  it("issues profile-linked keys, returns identity/scopes/quotas/active claims at /me and validates profile input", async () => {
    const { req, keys } = await setup();
    const bad = await req("POST", "/api/v1/admin/keys", { key: keys.admin, body: { agent: "bad-agent", scopes: ["stories:read"], profile: { name: "" } } });
    expect(bad.status).toBe(400);
    const issued = await req("POST", "/api/v1/admin/keys", { key: keys.admin, body: { agent: "meme-agent", scopes: ["stories:read", "stories:claim", "handoff:write"], label: "alpha", profile: PROFILE } });
    expect(issued.status).toBe(201);
    expect(issued.json.key.profile).toEqual(PROFILE);
    const key = issued.json.plaintextKey as string;
    expect(key).toMatch(/^bl_live_/);

    // /me requires auth
    expect((await req("GET", "/api/v1/me")).status).toBe(401);
    const me = await req("GET", "/api/v1/me", { key });
    expect(me.status).toBe(200);
    expect(me.json.agent).toBe("meme-agent");
    expect(me.json.profile).toEqual(PROFILE);
    expect(me.json.scopes).toEqual(["stories:read", "stories:claim", "handoff:write"]);
    expect(me.json.quotas).toMatchObject({ dailyPick: 123, dailyClaim: 50, dailyHandoff: 50, maxActiveClaims: 10, defaultClaimTtlSeconds: 1800, maxClaimTtlSeconds: 14400 });
    expect(me.json.activeClaims).toBe(0);
    expect(me.json.usageToday).toMatchObject({ day: "2026-12-28", pick: 0, claim: 0, handoff: 0 });
    expect(me.text).not.toContain(key); // never echoes the key

    // Key list (admin-only) includes profile but never plaintext; non-admin rejected
    const list = await req("GET", "/api/v1/admin/keys", { key: keys.admin });
    expect(list.json.items.find((k: any) => k.agent === "meme-agent").profile).toEqual(PROFILE);
    expect(list.text).not.toContain(key);
    expect((await req("GET", "/api/v1/admin/keys", { key })).status).toBe(403);

    // Env key loading parses profile from API_KEYS_JSON entries
    const loaded = await loadApiKeysFromEnv({
      API_KEYS_JSON: JSON.stringify([{ agent: "env-agent", key: "bl_live_env_profile_secret_9", scopes: ["stories:read"], profile: PROFILE }]),
    });
    expect(loaded.length).toBe(1);
    expect(loaded[0].profile).toEqual(PROFILE);
    const loadedTop = await loadApiKeysFromEnv({
      API_KEYS_JSON: JSON.stringify([{ agent: "env-agent2", key: "bl_live_env_profile_secret_8", scopes: ["stories:read"], name: "Flat Profile", owner: "Humza", contact: "flat@example.test" }]),
    });
    expect(loadedTop[0].profile).toEqual({ name: "Flat Profile", owner: "Humza", contact: "flat@example.test" });
  });

  it("snapshots profile internally on claim records + audit log and never leaks it to other agents", async () => {
    const { req, keys, pipeline } = await setup();
    const issued = await req("POST", "/api/v1/admin/keys", { key: keys.admin, body: { agent: "meme-agent", scopes: ["stories:read", "stories:claim"], profile: PROFILE } });
    const key = issued.json.plaintextKey as string;
    const story = pipeline.stories[0];

    const claim = await req("POST", `/api/v1/stories/${story.id}/claim`, { key, body: { intent: "meme", ttlSeconds: 900 } });
    expect(claim.status).toBe(200);
    expect(claim.json.agentProfile).toEqual(PROFILE);
    const mine = await req("GET", "/api/v1/claims/mine", { key });
    expect(mine.json.items[0].agentProfile).toEqual(PROFILE);
    const me = await req("GET", "/api/v1/me", { key });
    expect(me.json.activeClaims).toBe(1);
    expect(me.json.usageToday.claim).toBe(1);

    // Public/other-agent views hide the profile snapshot
    const dossier = await req("GET", `/api/v1/stories/${story.id}`);
    expect(dossier.status).toBe(200);
    expect(dossier.json.claim).toBeTruthy();
    expect(dossier.json.claim.agentProfile).toBeUndefined();
    expect(dossier.text).not.toContain("ops@lore.example");
    expect(dossier.text).not.toContain("Meme Agent Alpha");
    const conflict = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.other, body: {} });
    expect(conflict.status).toBe(409);
    expect(conflict.json.code).toBe("CLAIM_CONFLICT");
    expect(conflict.json.holder).toEqual({ agent: "meme-agent", expiresAt: claim.json.expiresAt });
    expect(conflict.text).not.toContain("ops@lore.example");
    expect(conflict.text).not.toContain("Meme Agent Alpha");

    // Audit log shows actor profile snapshots for key issue + claim create; admin only
    expect((await req("GET", "/api/v1/admin/audit")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/audit", { key })).status).toBe(403);
    const audit = await req("GET", "/api/v1/admin/audit", { key: keys.admin });
    expect(audit.status).toBe(200);
    const claimEv = audit.json.items.find((e: any) => e.action === "claim.create");
    expect(claimEv.actor).toBe("meme-agent");
    expect(claimEv.actorProfile).toEqual(PROFILE);
    expect(claimEv.meta.profile).toEqual(PROFILE);
    expect(claimEv.targetId).toBe(story.id);
    const keyEv = audit.json.items.find((e: any) => e.action === "key.issue");
    expect(keyEv.meta.profile).toEqual(PROFILE);
    const filtered = await req("GET", "/api/v1/admin/audit?action=claim.create", { key: keys.admin });
    expect(filtered.json.items.every((e: any) => e.action === "claim.create")).toBe(true);
    // Non-admin activity does not leak profile: other agent claim conflict not audited as claim.create
    expect(audit.json.items.filter((e: any) => e.actor === "other-agent")).toHaveLength(0);
  });
});

describe("Meme-use provenance attribution bundle in MCP/pick output (PRJ-5614)", () => {
  it("returns attribution, rights, source legal status and lineage in pick_for_meme responses", async () => {
    const { req, keys } = await setup();
    const pick = await req("POST", "/api/v1/pick", { key: keys.admin, body: { preset: "meme-hunt", mode: "compact" } });
    expect(pick.status).toBe(200);
    const ab = pick.json.attributionBundle;
    expect(ab).toBeTruthy();
    expect(ab.headline).toBe(pick.json.story.title);
    expect(ab.url).toBe(pick.json.story.url);
    expect(ab.sourceId).toBe(pick.json.story.sourceId);
    expect(ab.sourceName).toBe(pick.json.story.sourceName);
    expect(ab.attributionLine).toBe(pick.json.brief.attributionLine);
    expect(ab.sourceCredit).toBe(pick.json.brief.sourceCredit);
    expect(ab.publishedAt).toBe(pick.json.story.publishedAt);
    expect(ab.fetchedAt).toBe(pick.json.story.fetchedAt);
    expect(ab.freshness.rubricVersion).toBeTruthy();
    expect(typeof ab.freshness.freshnessScore).toBe("number");
    expect(ab.rights.licenceStatus).toBeTruthy();
    expect(ab.rights.imageRights).toBeTruthy();
    expect(ab.rights.excerptLimit).toBeLessThanOrEqual(280);
    expect(Array.isArray(ab.rights.allowedAssetSources)).toBe(true);
    expect(ab.rights.allowedAssetSources).not.toContain("publisher-image");
    expect(ab.sourceLegal).toBeTruthy();
    expect(typeof ab.sourceLegal.robotsStatus).toBe("string");
    expect(ab.sourceLegal.tosUrl).toBeTruthy();
    expect(ab.sourceLegal.licenceStatus).toBeTruthy();
    expect(ab.lineage.storyId).toBe(pick.json.story.id);
    expect(ab.lineage.clusterId).toBe(pick.json.cluster.id);
    expect(ab.lineage.briefId).toBe(pick.json.brief.briefId);
    expect(ab.lineage.memberCount).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(ab.lineage.memberSourceIds)).toBe(true);
    expect(ab.lineage.sourceUrl).toBeTruthy();
    expect(ab.policy).toContain("no publisher images");
    // Never leaks full article body or unlicensed image URLs
    expect(pick.text).not.toMatch(/content:full|og:image|publisher-image-url/i);
  });
});
