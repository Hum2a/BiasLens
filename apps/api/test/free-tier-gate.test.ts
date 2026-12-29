import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_REGISTRY_SEED, type Story, type StoryCluster } from "@biaslens/shared";
import { D1Store, type D1Like } from "../src/d1";
import { addLedgerUsage, evaluateGate, resolveBudgets } from "../src/usage-gate";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../migrations");

function createSqliteD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const f of fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"));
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

const now = "2026-12-29T12:00:00.000Z";
function story(id: string, extra: Partial<Story> = {}): Story {
  return {
    id, sourceId: "bbc-news", feedId: "bbc-news-top-rss", title: "Headline " + id, excerpt: "Excerpt", url: "https://bbc.co.uk/" + id, canonicalUrl: "https://bbc.co.uk/" + id,
    guid: null, author: null, publishedAt: now, fetchedAt: now, updatedAt: null, language: "en", topics: ["general"], entities: [],
    rights: { licenceStatus: "open_feed", excerptLimit: 280, imageRights: "none", paywall: false, attributionText: "BBC News" },
    contentHash: "hash_" + id, simhash: "0", clusterId: "cl_" + id, duplicateOf: null, lifecycle: "active", ...extra,
  } as Story;
}
function cluster(id: string, articleIds: string[]): StoryCluster {
  return { id, representativeHeadline: "Headline", representativeArticleId: articleIds[0], articleIds, sourceIds: ["bbc-news"], firstSeenAt: now, lastSeenAt: now, topics: ["general"], bias: { min: 0, max: 0, median: 0, spread: 0, bySource: {} }, lifecycle: "developing", confidence: 0.5, summary: "s" } as unknown as StoryCluster;
}

describe("change-only D1 upserts", () => {
  it("does not rewrite unchanged stories/clusters on re-ingestion", async () => {
    const { db, d1 } = createSqliteD1();
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);
    const stories = [story("a"), story("b")];
    const clusters = [cluster("cl_a", ["a"]), cluster("cl_b", ["b"])];
    await store.upsertStoriesAndClusters(stories, clusters);
    const before = db.prepare("SELECT total_changes() AS n").get() as { n: number };
    // Same content, later fetch time and different time-derived scores: must be a no-op.
    const later = stories.map((s) => ({ ...s, fetchedAt: "2026-12-29T18:00:00.000Z", lastSeenAt: "2026-12-29T18:00:00.000Z" }));
    await store.upsertStoriesAndClusters(later, clusters.map((c) => ({ ...c, lastSeenAt: "2026-12-29T18:00:00.000Z" })));
    const after = db.prepare("SELECT total_changes() AS n").get() as { n: number };
    expect(after.n - before.n).toBe(0);
    // Changed title is written.
    await store.upsertStoriesAndClusters([{ ...stories[0], title: "Updated", contentHash: "hash_new" }], []);
    const changed = db.prepare("SELECT total_changes() AS n").get() as { n: number };
    expect(changed.n - after.n).toBeGreaterThan(0);
    expect((db.prepare("SELECT title FROM articles WHERE id = 'a'").get() as { title: string }).title).toBe("Updated");
  });
});

describe("free-tier gate", () => {
  it("uses safe default budgets under the free limits and blocks when over budget", async () => {
    const { d1 } = createSqliteD1();
    const b = resolveBudgets({});
    expect(b.d1RowsWrittenPerDay).toBe(50_000);
    expect(b.d1RowsReadPerDay).toBe(2_500_000);
    const nowDate = new Date("2026-12-29T12:00:00Z");
    expect((await evaluateGate(d1, {}, nowDate)).allowed).toBe(true);
    await addLedgerUsage(d1, "2026-12-29", { d1RowsWritten: 50_000 });
    const blocked = await evaluateGate(d1, {}, nowDate);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reasons.join(" ")).toContain("D1 rows written");
    expect((await evaluateGate(d1, { BUDGET_D1_ROWS_WRITTEN_PER_DAY: "90000" }, nowDate)).allowed).toBe(true);
  });
});
