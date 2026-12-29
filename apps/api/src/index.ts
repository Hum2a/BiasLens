import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { createApp } from "./app";
import { D1Store, type D1Like } from "./d1";
import { loadKillSwitches } from "./service";
import { MemoryStore } from "./store";
import type { RawArchiveBucket } from "./archive";
import { runWeeklyDigest } from "./digest";
import { createDohHostResolver } from "@biaslens/ingestion";
import { runBudgetedIngestion, type IngestionEnv } from "./ingestion-runner";
import { meterD1, type D1Meter } from "./usage-gate";

/** Default production DNS resolver (DoH JSON; free, Workers-compatible) for SSRF/DNS-rebinding guards (PRJ-5613). */
const defaultResolveHost = createDohHostResolver();

export interface WorkerEnv extends IngestionEnv {
  DB?: D1Like;
  RAW?: unknown;
  INGESTION_ENABLED?: string;
  [key: string]: unknown;
}

function meterEnv(env: WorkerEnv): { env: WorkerEnv; meter: D1Meter; rawDb?: D1Like } {
  const meter: D1Meter = { rowsRead: 0, rowsWritten: 0 };
  if (!env.DB) return { env, meter };
  const rawDb = env.DB;
  return { env: { ...env, DB: meterD1(rawDb, meter) }, meter, rawDb };
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: unknown): Promise<Response> {
    const m = meterEnv(env);
    const store = m.env.DB ? new D1Store(m.env.DB, SOURCE_REGISTRY_SEED) : new MemoryStore();
    if (store instanceof D1Store) store.rawDb = m.rawDb;
    const archiveBucket = env.RAW ? (env.RAW as RawArchiveBucket) : undefined;
    const app = createApp({ store, env: env as Record<string, string | undefined>, archiveBucket, resolveHost: defaultResolveHost, workerEnv: m.env, meter: m.meter, rawDb: m.rawDb });
    return app.fetch(request, env as never, ctx as never);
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
    const result = await runBudgetedIngestion({ env: m.env, trigger: "cron", resolveHost: defaultResolveHost });
    console.log(JSON.stringify({ event: "scheduled_ingestion", status: result.status, d1RowsWritten: result.d1RowsWritten, d1RowsRead: result.d1RowsRead, neonActiveMs: result.neonActiveMs }));
    if (result.status !== "ok") return;
    if (env.WEEKLY_DIGEST_ENABLED !== "false") {
      try {
        const store = new D1Store(m.env.DB!, SOURCE_REGISTRY_SEED);
        const digest = await runWeeklyDigest({ store, env: env as Record<string, string | undefined> });
        if (!digest.skipped) console.log(JSON.stringify({ event: "weekly_digest", weekStart: digest.digest.weekStart, empty: digest.digest.empty, deliveries: digest.deliveries }));
      } catch (err) {
        console.error(JSON.stringify({ event: "weekly_digest_error", errorName: (err as Error)?.name ?? "Error", errorMessage: String((err as Error)?.message ?? err).slice(0, 500) }));
      }
    }
  },
};
