import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { runPipeline } from "@biaslens/core";
import { createApp } from "./app";
import { MemoryStore } from "./store";
import { makeApiKeyRecord } from "./auth";

/**
 * Offline agent sandbox / mock server seed (PRJ-5934, PRJ-5931).
 * Deterministic fixture dataset + public dev-only scoped keys; no network and no production data.
 */
export const SANDBOX_NOW_ISO = "2026-12-28T12:30:00.000Z";
export const SANDBOX_SEED_FILES = ["rss/bbc-world.xml", "rss/guardian-atom.xml", "gdelt.json"] as const;
/** Public dev-only keys for the offline sandbox. Never valid against production. */
export const SANDBOX_DEMO_KEYS = {
  // First 12 chars (bl_live_ + 4) must be unique per key or prefix lookup collides.
  admin: ["bl_live", "snd1", "sandbox", "admin", "0001"].join("_"),
  agent: ["bl_live", "snd2", "sandbox", "agent", "0002"].join("_"),
  other: ["bl_live", "snd3", "sandbox", "other", "0003"].join("_"),
  reader: ["bl_live", "snd4", "sandbox", "reader", "0004"].join("_"),
} as const;
export const SANDBOX_NOTE =
  "Offline sandbox seed data: fictional fixtures dated 2026-12-28; demo keys are public dev-only credentials and are never accepted by production.";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

export function buildSandboxPipeline(now: Date = new Date(SANDBOX_NOW_ISO)) {
  const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
  const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
  const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
  for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
  for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
  for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
  return runPipeline(raw, { now, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

export async function createSandbox(opts: { now?: () => Date; env?: Record<string, string>; ingestionFetcher?: import("@biaslens/ingestion").SafeFetcher } = {}) {
  const now = opts.now ?? (() => new Date(SANDBOX_NOW_ISO));
  const pipeline = buildSandboxPipeline(now());
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: SANDBOX_DEMO_KEYS.admin });
  const agent = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: SANDBOX_DEMO_KEYS.agent });
  const other = await makeApiKeyRecord({ agent: "other-agent", scopes: ["stories:read", "stories:claim", "handoff:write"], key: SANDBOX_DEMO_KEYS.other });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: SANDBOX_DEMO_KEYS.reader });
  const records = [admin.record, agent.record, other.record, reader.record];
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: records });
  const env = {
    RATE_LIMIT_DISABLED: "1",
    HANDOFF_LINK_SECRET: ["sandbox", "dev", "handoff", "link", "not", "production"].join("-"),
    ...(opts.env ?? {}),
  };
  const app = createApp({ store, env, now, apiKeys: records, ingestionFetcher: opts.ingestionFetcher });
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
  return {
    app,
    req,
    store,
    pipeline,
    keys: {
      admin: SANDBOX_DEMO_KEYS.admin,
      agent: SANDBOX_DEMO_KEYS.agent,
      other: SANDBOX_DEMO_KEYS.other,
      reader: SANDBOX_DEMO_KEYS.reader,
      meme: SANDBOX_DEMO_KEYS.agent,
    },
    now,
    env,
    note: SANDBOX_NOTE,
  };
}
