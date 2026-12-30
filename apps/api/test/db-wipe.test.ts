import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_REGISTRY_SEED, type Story, type StoryCluster } from "@biaslens/shared";
import { D1Store, type D1Like } from "../src/d1";
import { buildWipePlan, executeWipe, expectedConfirmPhrase, isProtectedR2Key } from "../src/db-wipe";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../migrations");

function createLocalSqliteD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  for (const f of fs.readdirSync(MIGRATIONS_DIR).filter((n) => n.endsWith(".sql")).sort()) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"));
    db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(f);
  }
  const d1: D1Like = {
    prepare(query: string) {
      let params: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { params = args; return stmt; },
        async first<T = unknown>() { return (db.prepare(query).get(...(params as never[])) ?? null) as T | null; },
        async all<T = unknown>() { return { results: db.prepare(query).all(...(params as never[])) as T[] }; },
        async run() { const info = db.prepare(query).run(...(params as never[])); return { success: true, meta: { changes: Number(info.changes) } }; },
      };
      return stmt;
    },
    async batch(statements) { const out: unknown[] = []; for (const s of statements) out.push(await s.run()); return out; },
  };
  return { db, d1 };
}

const now = "2026-12-30T08:00:00.000Z";
function sampleStory(id: string): Story {
  return {
    id, sourceId: "bbc-news", feedId: "bbc-news-top-rss", title: "Story " + id, excerpt: "Excerpt", url: "https://bbc.co.uk/" + id, canonicalUrl: "https://bbc.co.uk/" + id,
    guid: null, author: null, publishedAt: now, fetchedAt: now, updatedAt: null, language: "en", topics: ["uk"], entities: [],
    rights: { licenceStatus: "open_feed", excerptLimit: 280, imageRights: "none", paywall: false, attributionText: "BBC News" },
    contentHash: "hash_" + id, simhash: "0", clusterId: "cl_" + id, duplicateOf: null, lifecycle: "active",
  } as Story;
}
function sampleCluster(id: string, articleIds: string[]): StoryCluster {
  return { id, representativeHeadline: "Story", representativeArticleId: articleIds[0], articleIds, sourceIds: ["bbc-news"], firstSeenAt: now, lastSeenAt: now, topics: ["uk"], bias: { min: 0, max: 0, median: 0, spread: 0, bySource: {} }, lifecycle: "developing", confidence: 0.5, summary: "s" } as unknown as StoryCluster;
}

describe("db:wipe engine (local SQLite only)", () => {
  it("defaults to dry-run and refuses execution without exact confirmation phrase", async () => {
    const { db, d1 } = createLocalSqliteD1();
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);
    await store.upsertStoriesAndClusters([sampleStory("a")], [sampleCluster("cl_a", ["a"])]);

    const dry = await executeWipe({ target: "local", db: d1, yes: false });
    expect(dry.dryRun).toBe(true);
    expect(dry.executed).toBe(false);
    expect(dry.plan.totalD1Rows).toBeGreaterThan(0);
    expect(dry.plan.warnings.join(" ")).toContain("Mass DELETEs");
    expect((db.prepare("SELECT count(*) AS n FROM articles").get() as { n: number }).n).toBe(1);

    await expect(executeWipe({ target: "local", db: d1, yes: true, confirm: "wrong" })).rejects.toThrow("Confirmation mismatch");
    expect((db.prepare("SELECT count(*) AS n FROM articles").get() as { n: number }).n).toBe(1);
  });

  it("empties D1 + Neon + R2 raw archive while preserving schema, migrations, backups/, and reseeding sources", async () => {
    const { db, d1 } = createLocalSqliteD1();
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);
    await store.upsertStoriesAndClusters([sampleStory("a"), sampleStory("b")], [sampleCluster("cl_a", ["a", "b"])]);
    const migCountBefore = (db.prepare("SELECT count(*) AS n FROM d1_migrations").get() as { n: number }).n;
    const schemaMigBefore = (db.prepare("SELECT count(*) AS n FROM schema_migrations").get() as { n: number }).n;

    const neonQueries: string[] = [];
    const mockNeon = {
      async query(sql: string) {
        neonQueries.push(sql);
        if (sql.includes("pg_tables")) {
          return { rows: [{ tablename: "neon_stories" }, { tablename: "neon_clusters" }, { tablename: "neon_meta" }] };
        }
        return { rows: [] };
      },
    };

    const deletedR2: string[] = [];
    const mockR2 = {
      async listKeys() {
        return ["raw/2026-12-30/feed1.xml", "backups/2026-12-30/biaslens.sql.gz", "/backups/old.sql.gz", "raw/2026-12-29/feed2.xml"];
      },
      async deleteKeys(keys: string[]) {
        deletedR2.push(...keys);
        return keys.length;
      },
    };

    const res = await executeWipe({
      target: "local",
      db: d1,
      neon: mockNeon,
      r2: mockR2,
      includeR2: true,
      yes: true,
      confirm: expectedConfirmPhrase("local"),
    });

    expect(res.executed).toBe(true);
    expect(res.dryRun).toBe(false);
    expect((db.prepare("SELECT count(*) AS n FROM articles").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT count(*) AS n FROM story_clusters").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT count(*) AS n FROM cluster_articles").get() as { n: number }).n).toBe(0);
    // Migrations preserved
    expect((db.prepare("SELECT count(*) AS n FROM d1_migrations").get() as { n: number }).n).toBe(migCountBefore);
    expect((db.prepare("SELECT count(*) AS n FROM schema_migrations").get() as { n: number }).n).toBe(schemaMigBefore);
    // Source registry reseeded
    expect((db.prepare("SELECT count(*) AS n FROM publishers").get() as { n: number }).n).toBe(SOURCE_REGISTRY_SEED.publishers.length);
    expect((db.prepare("SELECT count(*) AS n FROM feeds").get() as { n: number }).n).toBe(SOURCE_REGISTRY_SEED.feeds.length);
    // Neon truncated
    expect(res.neonTruncated).toBe(true);
    expect(neonQueries.some((q) => q.includes("TRUNCATE TABLE") && q.includes("neon_stories"))).toBe(true);
    // R2 backups/ protected
    expect(res.r2Deleted).toBe(2);
    expect(res.r2SkippedProtected).toBe(2);
    expect(deletedR2).toEqual(["raw/2026-12-30/feed1.xml", "raw/2026-12-29/feed2.xml"]);
    expect(isProtectedR2Key("backups/2026-12-30/a.sql.gz")).toBe(true);
    expect(isProtectedR2Key("raw/2026-12-30/a.xml")).toBe(false);

    // App still works after wipe (can insert new stories immediately)
    await store.upsertStoriesAndClusters([sampleStory("c")], [sampleCluster("cl_c", ["c"])]);
    expect((db.prepare("SELECT count(*) AS n FROM articles").get() as { n: number }).n).toBe(1);
    void buildWipePlan;
  });
});
