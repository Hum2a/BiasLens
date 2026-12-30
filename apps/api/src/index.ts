import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";
import { createApp } from "./app";
import { SourceRegistryCache } from "./source-registry";
import { D1Store, LIVE_WINDOW_DAYS, type D1Like } from "./d1";
import { BiasLensService, loadKillSwitches } from "./service";
import { MemoryStore } from "./store";
import type { RawArchiveBucket } from "./archive";
import { runWeeklyDigest } from "./digest";
import { SafeFetcher, createDohHostResolver } from "@biaslens/ingestion";
import { refreshOfficialData } from "./official-data";
import { runBudgetedIngestion, type IngestionEnv } from "./ingestion-runner";
import { answerFromEdge, edgeStore, sharedRows } from "./edge-cache";
import { TokenBucketLimiter } from "./rate-limit";
import { ReadCache } from "./read-cache";
import { LedgerBuffer, addLedgerUsage, meterD1, type D1Meter } from "./usage-gate";

/** Default production DNS resolver (DoH JSON; free, Workers-compatible) for SSRF/DNS-rebinding guards (PRJ-5613). */
const defaultResolveHost = createDohHostResolver();

/** Per-isolate copy of the active registry, so most requests need no revision lookup (PRJ-5487). */
const registryCache = new SourceRegistryCache(SOURCE_REGISTRY_SEED);

/** Story and cluster rows kept while this Worker instance lives, one set per database (PRJ-6142). */
const readCaches = new WeakMap<D1Like, ReadCache>();
function readCacheFor(db: D1Like): ReadCache {
  let cache = readCaches.get(db);
  if (!cache) readCaches.set(db, (cache = new ReadCache(Date.now, () => {
    const edge = edgeStore();
    return edge && sharedRows(edge);
  })));
  return cache;
}

export interface WorkerEnv extends IngestionEnv {
  DB?: D1Like;
  /** Full-text index of older stories. Optional: without it, search covers the live window only. */
  SEARCH_DB?: D1Like;
  RAW?: unknown;
  INGESTION_ENABLED?: string;
  [key: string]: unknown;
}

/**
 * Reads from the copy of the database nearest the Worker, so a request no longer crosses the Atlantic for every query (PRJ-6049).
 * Public reads may be a moment out of date. A request with a key first asks the main database, so an agent always sees
 * what it has just done. Writes always go to the main database.
 */
function nearestCopy(db: D1Like, request: Request): D1Like {
  return db.withSession?.(request.headers.has("authorization") ? "first-primary" : "first-unconstrained") ?? db;
}

function meterEnv(env: WorkerEnv, request?: Request): { env: WorkerEnv; meter: D1Meter; rawDb?: D1Like } {
  const meter: D1Meter = { rowsRead: 0, rowsWritten: 0 };
  if (!env.DB) return { env, meter };
  const rawDb = env.DB;
  return { env: { ...env, DB: meterD1(request ? nearestCopy(rawDb, request) : rawDb, meter), ...(env.SEARCH_DB ? { SEARCH_DB: meterD1(request ? nearestCopy(env.SEARCH_DB, request) : env.SEARCH_DB, meter) } : {}) }, meter, rawDb };
}

/** Counts callers across requests. Each Worker instance has its own, so the real limit is per instance, not global. */
const limiter = new TokenBucketLimiter();
const ledger = new LedgerBuffer();

async function handleRequest(request: Request, env: WorkerEnv, ctx: unknown): Promise<Response> {
  const m = meterEnv(env, request);
  const registry = m.env.DB ? await registryCache.forReaders(new D1Store(m.env.DB)) : SOURCE_REGISTRY_SEED;
  const store = m.env.DB ? new D1Store(m.env.DB, registry) : new MemoryStore();
  if (store instanceof D1Store && m.rawDb) {
    store.rawDb = m.rawDb;
    store.readCache = readCacheFor(m.rawDb);
    store.liveDays = LIVE_WINDOW_DAYS;
    store.searchDb = m.env.SEARCH_DB;
  }
  const archiveBucket = env.RAW ? (env.RAW as RawArchiveBucket) : undefined;
  const context = ctx as { waitUntil?: (p: Promise<unknown>) => void } | undefined;
  const waitUntil = context?.waitUntil ? (work: Promise<unknown>) => context.waitUntil!(work) : undefined;
  const app = createApp({ store, registry, registryResolved: Boolean(m.env.DB), onRegistryChange: (r) => registryCache.set(r), env: env as Record<string, string | undefined>, archiveBucket, resolveHost: defaultResolveHost, limiter, ledger, waitUntil, workerEnv: m.env, meter: m.meter, rawDb: m.rawDb });
  return app.fetch(request, env as never, ctx as never);
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: unknown): Promise<Response> {
    const later = (work: Promise<unknown>) => (ctx as { waitUntil?: (p: Promise<unknown>) => void } | undefined)?.waitUntil?.(work);
    return answerFromEdge(request, edgeStore(), () => handleRequest(request, env, ctx), later);
  },

  /** Cron Trigger consumer (3x/day): budgeted ingestion via the Neon working store, syncing only new/changed rows to D1. */
  async scheduled(_event: unknown, env: WorkerEnv, _ctx: unknown): Promise<void> {
    if (env.INGESTION_ENABLED === "false") return;
    if (!env.DB) return;
    const m = meterEnv(env);
    const kill = await loadKillSwitches(new D1Store(m.env.DB!, SOURCE_REGISTRY_SEED), env);
    if (!kill.ingestionEnabled) {
      console.log(JSON.stringify({ event: "scheduled_ingestion", status: "kill_switch" }));
      return;
    }
    // Fails closed: if the active registry cannot be read, skip the run rather than poll feeds an admin may have stopped.
    let registry: SourceRegistry;
    try {
      registry = await registryCache.forIngestion(new D1Store(m.env.DB!));
    } catch (err) {
      console.error(JSON.stringify({ event: "scheduled_ingestion_skipped", reason: "source_registry_unavailable", errorMessage: String((err as Error)?.message ?? err).slice(0, 500) }));
      return;
    }
    const result = await runBudgetedIngestion({ env: m.env, trigger: "cron", registry, resolveHost: defaultResolveHost, publishRankings: async (db) => {
      const store = new D1Store(db, registry);
      store.readCache = readCacheFor(m.rawDb!);
      store.liveDays = LIVE_WINDOW_DAYS;
      return new BiasLensService({ store, registry, registryResolved: true, env: env as unknown as Record<string, string | undefined> }).publishRankings();
    } });
    console.log(JSON.stringify({ event: "scheduled_ingestion", status: result.status, d1RowsWritten: result.d1RowsWritten, d1RowsRead: result.d1RowsRead, neonActiveMs: result.neonActiveMs }));
    if (result.status !== "ok") return;
    try {
      const official = await refreshOfficialData({ store: new D1Store(m.env.DB!, registry), fetcher: new SafeFetcher({ timeoutMs: 12_000, retries: 1, perHostMinIntervalMs: 1500, resolveHost: defaultResolveHost }) });
      if (official.read.length || official.failed.length) console.log(JSON.stringify({ event: "official_data", ...official }));
    } catch (err) {
      console.error(JSON.stringify({ event: "official_data_error", errorMessage: String((err as Error)?.message ?? err).slice(0, 500) }));
    }
    if (env.WEEKLY_DIGEST_ENABLED !== "false") {
      try {
        const store = new D1Store(m.env.DB!, registry);
        const digest = await runWeeklyDigest({ store, registry, env: env as Record<string, string | undefined> });
        if (!digest.skipped) console.log(JSON.stringify({ event: "weekly_digest", weekStart: digest.digest.weekStart, empty: digest.digest.empty, deliveries: digest.deliveries }));
      } catch (err) {
        console.error(JSON.stringify({ event: "weekly_digest_error", errorName: (err as Error)?.name ?? "Error", errorMessage: String((err as Error)?.message ?? err).slice(0, 500) }));
      }
    }
    if (m.rawDb && (m.meter.rowsRead || m.meter.rowsWritten)) {
      try {
        await addLedgerUsage(m.rawDb, new Date().toISOString().slice(0, 10), {
          d1RowsRead: m.meter.rowsRead,
          d1RowsWritten: m.meter.rowsWritten + 1,
        });
      } catch {
        // Ledger flush failure must never fail scheduled handler.
      }
    }
  },
};
