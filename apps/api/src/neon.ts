/**
 * Neon (Free plan) working store for ingestion.
 *
 * Neon holds the ingestion-side state and history: feed sync state, fetch attempts, ingestion run logs,
 * raw archive metadata/links and a full copy of every story/cluster payload. It is only contacted from
 * ingestion runs (3x/day) and the retention sweep that follows them, never from public/API/health routes,
 * so the compute can scale to zero between runs.
 *
 * The connection string lives in the Hyperdrive config (binding HYPERDRIVE), never in code or vars.
 * Rotate it with: npm run rotate:neon-connection
 */
import { Client } from "pg";
import type { Story, StoryCluster } from "@biaslens/shared";
import type { FeedFetchResult, FeedSyncState } from "@biaslens/ingestion";
import type { IngestionRunSummary } from "./ingest";

export interface HyperdriveLike {
  connectionString: string;
}

export const NEON_SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS neon_stories (
     id TEXT PRIMARY KEY,
     source_id TEXT NOT NULL,
     canonical_url TEXT NOT NULL,
     content_hash TEXT,
     cluster_id TEXT,
     duplicate_of TEXT,
     lifecycle TEXT,
     published_at TEXT,
     fetched_at TEXT,
     payload JSONB NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS neon_stories_source_url ON neon_stories (source_id, canonical_url)`,
  `CREATE INDEX IF NOT EXISTS neon_stories_fetched ON neon_stories (fetched_at)`,
  `CREATE TABLE IF NOT EXISTS neon_clusters (
     id TEXT PRIMARY KEY,
     representative_article_id TEXT,
     last_seen_at TEXT,
     payload JSONB NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS neon_cluster_articles (
     cluster_id TEXT NOT NULL,
     article_id TEXT NOT NULL,
     added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (cluster_id, article_id)
   )`,
  `CREATE TABLE IF NOT EXISTS neon_feed_states (
     feed_id TEXT PRIMARY KEY,
     state JSONB NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS neon_fetch_attempts (
     id BIGSERIAL PRIMARY KEY,
     feed_id TEXT NOT NULL,
     ts TIMESTAMPTZ NOT NULL,
     status TEXT NOT NULL,
     http_status INTEGER,
     latency_ms INTEGER,
     items INTEGER NOT NULL DEFAULT 0,
     error_class TEXT,
     error_message TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS neon_fetch_attempts_ts ON neon_fetch_attempts (ts)`,
  `CREATE TABLE IF NOT EXISTS neon_ingestion_runs (
     run_id TEXT PRIMARY KEY,
     started_at TIMESTAMPTZ NOT NULL,
     finished_at TIMESTAMPTZ,
     stats JSONB NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS neon_raw_archive (
     content_hash TEXT PRIMARY KEY,
     feed_id TEXT NOT NULL,
     source_id TEXT,
     r2_key TEXT NOT NULL,
     fetched_at TEXT NOT NULL,
     expires_at TEXT NOT NULL,
     bytes INTEGER NOT NULL,
     record JSONB NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS neon_raw_archive_links (
     content_hash TEXT NOT NULL,
     article_id TEXT NOT NULL,
     linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (content_hash, article_id)
   )`,
  `CREATE TABLE IF NOT EXISTS neon_meta (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
];

export interface NeonStoryIndexRow {
  id: string;
  sourceId: string;
  canonicalUrl: string;
  clusterId: string | null;
}

export class NeonWorkingStore {
  queries = 0;
  private constructor(private client: Client) {}

  static async connect(connectionString: string): Promise<NeonWorkingStore> {
    const client = new Client({ connectionString, connectionTimeoutMillis: 15_000, application_name: "biaslens-ingestion" });
    await client.connect();
    return new NeonWorkingStore(client);
  }

  async close(): Promise<void> {
    try {
      await this.client.end();
    } catch {
      /* ignore */
    }
  }

  private async q<T extends Record<string, unknown> = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
    this.queries++;
    const res = await this.client.query(text, values);
    return res.rows as T[];
  }

  async ensureSchema(): Promise<void> {
    for (const stmt of NEON_SCHEMA) await this.q(stmt);
  }

  async getMeta(key: string): Promise<string | null> {
    const rows = await this.q<{ value: string }>(`SELECT value FROM neon_meta WHERE key = $1`, [key]);
    return rows[0]?.value ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.q(`INSERT INTO neon_meta (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [key, value]);
  }

  async countStories(): Promise<number> {
    const rows = await this.q<{ n: string }>(`SELECT COUNT(*)::text AS n FROM neon_stories`);
    return Number(rows[0]?.n ?? 0);
  }

  /** Lightweight index used for dedupe and stable cluster assignment across runs. */
  async storyIndex(): Promise<NeonStoryIndexRow[]> {
    const rows = await this.q<{ id: string; source_id: string; canonical_url: string; cluster_id: string | null }>(
      `SELECT id, source_id, canonical_url, cluster_id FROM neon_stories`,
    );
    return rows.map((r) => ({ id: r.id, sourceId: r.source_id, canonicalUrl: r.canonical_url, clusterId: r.cluster_id ?? null }));
  }

  async clusterIds(): Promise<Set<string>> {
    const rows = await this.q<{ id: string }>(`SELECT id FROM neon_clusters`);
    return new Set(rows.map((r) => r.id));
  }

  async upsertStories(stories: Story[]): Promise<void> {
    for (let i = 0; i < stories.length; i += 200) {
      const chunk = stories.slice(i, i + 200);
      await this.q(
        `INSERT INTO neon_stories (id, source_id, canonical_url, content_hash, cluster_id, duplicate_of, lifecycle, published_at, fetched_at, payload, updated_at)
         SELECT x.id, x.source_id, x.canonical_url, x.content_hash, x.cluster_id, x.duplicate_of, x.lifecycle, x.published_at, x.fetched_at, x.payload, now()
         FROM jsonb_to_recordset($1::jsonb) AS x(id text, source_id text, canonical_url text, content_hash text, cluster_id text, duplicate_of text, lifecycle text, published_at text, fetched_at text, payload jsonb)
         ON CONFLICT (id) DO UPDATE SET content_hash = excluded.content_hash, cluster_id = excluded.cluster_id, duplicate_of = excluded.duplicate_of,
           lifecycle = excluded.lifecycle, payload = excluded.payload, updated_at = now()`,
        [JSON.stringify(chunk.map((s) => ({
          id: s.id, source_id: s.sourceId, canonical_url: s.canonicalUrl, content_hash: s.contentHash ?? null, cluster_id: s.clusterId ?? null,
          duplicate_of: s.duplicateOf ?? null, lifecycle: s.lifecycle ?? null, published_at: s.publishedAt ?? null, fetched_at: s.fetchedAt, payload: s,
        })))],
      );
    }
  }

  async upsertClusters(clusters: StoryCluster[]): Promise<void> {
    for (let i = 0; i < clusters.length; i += 200) {
      const chunk = clusters.slice(i, i + 200);
      await this.q(
        `INSERT INTO neon_clusters (id, representative_article_id, last_seen_at, payload, updated_at)
         SELECT x.id, x.representative_article_id, x.last_seen_at, x.payload, now()
         FROM jsonb_to_recordset($1::jsonb) AS x(id text, representative_article_id text, last_seen_at text, payload jsonb)
         ON CONFLICT (id) DO UPDATE SET representative_article_id = excluded.representative_article_id, last_seen_at = excluded.last_seen_at, payload = excluded.payload, updated_at = now()`,
        [JSON.stringify(chunk.map((c) => ({ id: c.id, representative_article_id: c.representativeArticleId, last_seen_at: c.lastSeenAt, payload: c })))],
      );
      const links = chunk.flatMap((c) => c.articleIds.map((a) => ({ cluster_id: c.id, article_id: a })));
      if (links.length) {
        await this.q(
          `INSERT INTO neon_cluster_articles (cluster_id, article_id)
           SELECT x.cluster_id, x.article_id FROM jsonb_to_recordset($1::jsonb) AS x(cluster_id text, article_id text)
           ON CONFLICT DO NOTHING`,
          [JSON.stringify(links)],
        );
      }
    }
  }

  /** Seed Neon from the D1 read model (one-off migration of existing story data). */
  async seedFromD1(stories: Story[], clusters: StoryCluster[], feedStates: Record<string, FeedSyncState>): Promise<void> {
    await this.upsertStories(stories);
    await this.upsertClusters(clusters);
    for (const [feedId, st] of Object.entries(feedStates)) await this.saveFeedState(feedId, st);
    await this.setMeta("seeded_from_d1_at", new Date().toISOString());
  }

  async getFeedStates(): Promise<Record<string, FeedSyncState>> {
    const rows = await this.q<{ feed_id: string; state: FeedSyncState }>(`SELECT feed_id, state FROM neon_feed_states`);
    const out: Record<string, FeedSyncState> = {};
    for (const r of rows) out[r.feed_id] = typeof r.state === "string" ? JSON.parse(r.state) : r.state;
    return out;
  }

  async saveFeedState(feedId: string, state: FeedSyncState): Promise<void> {
    await this.q(
      `INSERT INTO neon_feed_states (feed_id, state, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (feed_id) DO UPDATE SET state = excluded.state, updated_at = now()`,
      [feedId, JSON.stringify(state)],
    );
  }

  async saveFeedResult(feedId: string, result: FeedFetchResult, prev: FeedSyncState | undefined): Promise<void> {
    const ok = result.status === "ok" || result.status === "not_modified";
    const next: FeedSyncState = {
      ...(prev ?? { feedId }),
      feedId,
      etag: ok ? result.etag ?? prev?.etag ?? null : prev?.etag ?? null,
      lastModified: ok ? result.lastModified ?? prev?.lastModified ?? null : prev?.lastModified ?? null,
      lastSuccessAt: ok ? result.fetchedAt : prev?.lastSuccessAt ?? null,
      lastErrorAt: result.status === "error" ? result.fetchedAt : prev?.lastErrorAt ?? null,
      lastErrorClass: result.status === "error" ? result.errorClass ?? "Error" : prev?.lastErrorClass ?? null,
      lastStatus: result.status,
      lastItems: result.items?.length ?? 0,
      consecutiveFailures: result.status === "error" ? (prev?.consecutiveFailures ?? 0) + 1 : ok ? 0 : prev?.consecutiveFailures ?? 0,
    } as FeedSyncState;
    await this.saveFeedState(feedId, next);
    await this.q(
      `INSERT INTO neon_fetch_attempts (feed_id, ts, status, http_status, latency_ms, items, error_class, error_message) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [feedId, result.fetchedAt, result.status, result.httpStatus ?? null, result.latencyMs ?? null, result.items?.length ?? 0, result.errorClass ?? null, result.errorMessage ?? null],
    );
  }

  async saveFeedValidators(rows: { feedId: string; etag: string | null; lastModified: string | null }[]): Promise<void> {
    await this.q(
      `UPDATE neon_feed_states f SET state = f.state || jsonb_build_object('etag', x."etag", 'lastModified', x."lastModified"), updated_at = now()
       FROM jsonb_to_recordset($1::jsonb) AS x("feedId" text, "etag" text, "lastModified" text) WHERE f.feed_id = x."feedId"`,
      [JSON.stringify(rows)],
    );
  }

  async saveIngestionRun(run: IngestionRunSummary, extra: Record<string, unknown> = {}): Promise<void> {
    await this.q(
      `INSERT INTO neon_ingestion_runs (run_id, started_at, finished_at, stats) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (run_id) DO UPDATE SET finished_at = excluded.finished_at, stats = excluded.stats`,
      [run.runId, run.startedAt, run.finishedAt, JSON.stringify({ ...run, ...extra })],
    );
  }

  async linkRawArchives(links: { contentHash: string; articleId: string }[]): Promise<void> {
    for (let i = 0; i < links.length; i += 500) {
      await this.q(
        `INSERT INTO neon_raw_archive_links (content_hash, article_id)
         SELECT x.content_hash, x.article_id FROM jsonb_to_recordset($1::jsonb) AS x(content_hash text, article_id text)
         ON CONFLICT DO NOTHING`,
        [JSON.stringify(links.slice(i, i + 500).map((l) => ({ content_hash: l.contentHash, article_id: l.articleId })))],
      );
    }
  }

  async saveRawArchive(rec: { contentHash: string; feedId: string; sourceId?: string | null; r2Key: string; fetchedAt: string; expiresAt: string; bytes: number }): Promise<void> {
    await this.q(
      `INSERT INTO neon_raw_archive (content_hash, feed_id, source_id, r2_key, fetched_at, expires_at, bytes, record)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT (content_hash) DO NOTHING`,
      [rec.contentHash, rec.feedId, rec.sourceId ?? null, rec.r2Key, rec.fetchedAt, rec.expiresAt, rec.bytes, JSON.stringify(rec)],
    );
  }

  async saveRawArchives(recs: { contentHash: string; feedId: string; sourceId?: string | null; r2Key: string; fetchedAt: string; expiresAt: string; bytes: number }[]): Promise<void> {
    for (let i = 0; i < recs.length; i += 500) {
      await this.q(
        `INSERT INTO neon_raw_archive (content_hash, feed_id, source_id, r2_key, fetched_at, expires_at, bytes, record)
         SELECT x.content_hash, x.feed_id, x.source_id, x.r2_key, x.fetched_at, x.expires_at, x.bytes, x.record
         FROM jsonb_to_recordset($1::jsonb) AS x(content_hash text, feed_id text, source_id text, r2_key text, fetched_at text, expires_at text, bytes int, record jsonb)
         ON CONFLICT (content_hash) DO NOTHING`,
        [JSON.stringify(recs.slice(i, i + 500).map((r) => ({ content_hash: r.contentHash, feed_id: r.feedId, source_id: r.sourceId ?? null, r2_key: r.r2Key, fetched_at: r.fetchedAt, expires_at: r.expiresAt, bytes: r.bytes, record: r })))],
      );
    }
  }

  async listRawArchive(): Promise<{ contentHash: string; r2Key: string; expiresAt: string; bytes: number }[]> {
    const rows = await this.q<{ content_hash: string; r2_key: string; expires_at: string; bytes: number }>(`SELECT content_hash, r2_key, expires_at, bytes FROM neon_raw_archive`);
    return rows.map((r) => ({ contentHash: r.content_hash, r2Key: r.r2_key, expiresAt: r.expires_at, bytes: Number(r.bytes) }));
  }

  async deleteRawArchive(contentHash: string): Promise<void> {
    await this.q(`DELETE FROM neon_raw_archive_links WHERE content_hash = $1`, [contentHash]);
    await this.q(`DELETE FROM neon_raw_archive WHERE content_hash = $1`, [contentHash]);
  }

  /** Retention sweep on the working store. Returns deleted row counts. */
  async prune(opts: { logRetentionDays: number; storyRetentionDays: number; now?: Date }): Promise<Record<string, number>> {
    const now = opts.now ?? new Date();
    const logCut = new Date(now.getTime() - opts.logRetentionDays * 86_400_000).toISOString();
    const storyCut = new Date(now.getTime() - opts.storyRetentionDays * 86_400_000).toISOString();
    const out: Record<string, number> = {};
    const del = async (name: string, sql: string, vals: unknown[]) => {
      this.queries++;
      const r = await this.client.query(sql, vals);
      out[name] = r.rowCount ?? 0;
    };
    await del("fetchAttempts", `DELETE FROM neon_fetch_attempts WHERE ts < $1`, [logCut]);
    await del("ingestionRuns", `DELETE FROM neon_ingestion_runs WHERE started_at < $1`, [logCut]);
    await del("rawArchiveLinks", `DELETE FROM neon_raw_archive_links WHERE linked_at < $1`, [logCut]);
    await del("clusterLinks", `DELETE FROM neon_cluster_articles WHERE article_id IN (SELECT id FROM neon_stories WHERE COALESCE(published_at, fetched_at) < $1)`, [storyCut]);
    await del("stories", `DELETE FROM neon_stories WHERE COALESCE(published_at, fetched_at) < $1`, [storyCut]);
    await del("clusters", `DELETE FROM neon_clusters WHERE id NOT IN (SELECT cluster_id FROM neon_cluster_articles) AND updated_at < $1`, [storyCut]);
    return out;
  }

  async databaseBytes(): Promise<number> {
    const rows = await this.q<{ n: string }>(`SELECT pg_database_size(current_database())::text AS n`);
    return Number(rows[0]?.n ?? 0);
  }
}
