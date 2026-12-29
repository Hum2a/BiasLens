import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_REGISTRY_SEED, type Story, type StoryCluster } from "@biaslens/shared";
import { D1Store, type D1Like } from "../src/d1";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../migrations");

function createSqliteD1(): { db: DatabaseSyncType; d1: D1Like } {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"));
  }
  const d1: D1Like = {
    prepare(query: string) {
      let params: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          params = args;
          return stmt;
        },
        async first<T = unknown>() {
          return (db.prepare(query).get(...(params as never[])) ?? null) as T | null;
        },
        async all<T = unknown>() {
          return { results: db.prepare(query).all(...(params as never[])) as T[] };
        },
        async run() {
          const info = db.prepare(query).run(...(params as never[]));
          return { success: true, meta: { changes: Number(info.changes) } };
        },
      };
      return stmt;
    },
    async batch(statements) {
      const out: unknown[] = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
  return { db, d1 };
}

function makeStory(overrides: Partial<Story> & { id: string; canonicalUrl: string }): Story {
  const now = "2026-12-29T12:00:00.000Z";
  return {
    sourceId: "bbc-news",
    feedId: "bbc-news-top-rss",
    title: "Test headline",
    excerpt: "Short excerpt",
    url: overrides.canonicalUrl,
    guid: null,
    author: null,
    publishedAt: now,
    fetchedAt: now,
    updatedAt: null,
    language: "en",
    topics: ["general"],
    entities: [],
    rights: { licenceStatus: "open_feed", excerptLimit: 280, imageRights: "none", paywall: false, attributionText: "BBC News" },
    contentHash: `hash_${overrides.id}`,
    simhash: "0000000000000000",
    clusterId: "cl_test_1",
    duplicateOf: null,
    lifecycle: "active",
    ...overrides,
  };
}

function makeCluster(overrides: Partial<StoryCluster> & { id: string; representativeArticleId: string; articleIds: string[] }): StoryCluster {
  const now = "2026-12-29T12:00:00.000Z";
  return {
    representativeHeadline: "Test headline",
    sourceIds: ["bbc-news"],
    firstSeenAt: now,
    lastSeenAt: now,
    topics: ["general"],
    bias: { min: 0, max: 0, median: 0, spread: 0, bySource: { "bbc-news": 0 } },
    lifecycle: "developing",
    confidence: 0.5,
    summary: "BBC News report: Test headline",
    bullets: [{ text: "Bullet one", evidenceIds: [overrides.representativeArticleId] }] as unknown as StoryCluster["bullets"],
    bulletsAsOf: now,
    bulletsVersion: "bullets-v1",
    bulletsMaterialHash: "mat_hash_1",
    bulletsStale: false,
    bulletsStaleSince: null,
    ...overrides,
  };
}

describe("D1Store ingestion persistence (real SQLite + all migrations)", () => {
  it("drops the old cluster link when a story moves, and finds a cluster for stories whose own cluster is missing", async () => {
    const { db, d1 } = createSqliteD1();
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);
    const a = makeStory({ id: "st_a", canonicalUrl: "https://bbc.co.uk/news/a", clusterId: "cl_old" });
    const b = makeStory({ id: "st_b", canonicalUrl: "https://bbc.co.uk/news/b", clusterId: "cl_old" });
    await store.upsertStoriesAndClusters([a, b], [makeCluster({ id: "cl_old", representativeArticleId: "st_a", articleIds: ["st_a", "st_b"] })]);
    await store.upsertStoriesAndClusters([{ ...b, clusterId: "cl_new" }], [makeCluster({ id: "cl_new", representativeArticleId: "st_b", articleIds: ["st_b"] })]);
    const links = db.prepare("SELECT cluster_id, article_id FROM cluster_articles ORDER BY article_id").all();
    expect(links.map((l: any) => [l.cluster_id, l.article_id])).toEqual([["cl_old", "st_a"], ["cl_new", "st_b"]]);
    expect((await store.findClusterForStory("st_b"))?.id).toBe("cl_new");
    expect(await store.findClusterForStory("st_none")).toBeUndefined();
  });

  it("upserts duplicate stories whose canonical target appears later in the batch without FK errors", async () => {
    const { db, d1 } = createSqliteD1();
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);

    const dupFirst = makeStory({
      id: "st_dup_first",
      feedId: "bbc-news-top-rss",
      canonicalUrl: "https://bbc.co.uk/news/articles/dup-1",
      duplicateOf: "st_canonical_later",
    });
    const canonicalLater = makeStory({
      id: "st_canonical_later",
      feedId: "bbc-news-world-rss",
      canonicalUrl: "https://bbc.co.uk/news/articles/canon-1",
      duplicateOf: null,
    });
    const cluster = makeCluster({
      id: "cl_fk_order",
      representativeArticleId: "st_canonical_later",
      articleIds: ["st_canonical_later", "st_dup_first"],
    });

    await store.upsertStoriesAndClusters([dupFirst, canonicalLater], [cluster]);

    const rows = db.prepare("SELECT id, duplicate_of FROM articles ORDER BY id").all() as { id: string; duplicate_of: string | null }[];
    expect(rows).toEqual([
      { id: "st_canonical_later", duplicate_of: null },
      { id: "st_dup_first", duplicate_of: "st_canonical_later" },
    ]);
  });

  it("remaps incoming story IDs that collide on (source_id, canonical_url) and updates existing clusters with bullets_json", async () => {
    const { db, d1 } = createSqliteD1();
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);

    // First insert with legacy URL-based ID
    const legacyStory = makeStory({
      id: "st_legacy_url_id",
      canonicalUrl: "https://bbc.co.uk/news/articles/shared-url",
    });
    const initialCluster = makeCluster({
      id: "cl_shared",
      representativeArticleId: "st_legacy_url_id",
      articleIds: ["st_legacy_url_id"],
      bulletsMaterialHash: "mat_hash_v1",
    });
    await store.upsertStoriesAndClusters([legacyStory], [initialCluster]);

    // Re-ingest same (source_id, canonical_url) with new GUID-based ID + updated cluster bulletsMaterialHash
    const guidStory = makeStory({
      id: "st_new_guid_id",
      canonicalUrl: "https://bbc.co.uk/news/articles/shared-url",
      title: "Updated headline",
    });
    const updatedCluster = makeCluster({
      id: "cl_shared",
      representativeArticleId: "st_new_guid_id",
      articleIds: ["st_new_guid_id"],
      bulletsMaterialHash: "mat_hash_v2",
    });
    await store.upsertStoriesAndClusters([guidStory], [updatedCluster]);

    const arts = db.prepare("SELECT id, title FROM articles").all() as { id: string; title: string }[];
    expect(arts).toEqual([{ id: "st_legacy_url_id", title: "Updated headline" }]);

    const cl = db.prepare("SELECT representative_article_id, bullets_stale, bullets_json FROM story_clusters WHERE id = ?").get("cl_shared") as any;
    expect(cl.representative_article_id).toBe("st_legacy_url_id");
    expect(cl.bullets_stale).toBe(1);
    expect(cl.bullets_json).toContain("Bullet one");
  });
});
