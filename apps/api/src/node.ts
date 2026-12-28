import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { runPipeline } from "@biaslens/core";
import { createApp } from "./app";
import { MemoryStore } from "./store";
import { loadApiKeysFromEnv } from "./auth";

/**
 * Local dev server with fixture dataset (no network, no keys).
 * Set API_KEYS_JSON to enable write tools locally; otherwise reads/pick/mcp read tools work anonymously.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
const pipeline = runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
const apiKeys = await loadApiKeysFromEnv(process.env);
const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys });
const app = createApp({ store, env: process.env, now: () => NOW });

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`BiasLens dev API on http://localhost:${info.port} (fixture dataset: ${pipeline.stories.length} stories, ${pipeline.clusters.length} clusters)`);
  if (apiKeys.length === 0) console.log("No API_KEYS_JSON set: read/pick/rank/MCP read tools work; write tools return 401.");
});
