import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { createApp } from "./app";
import { D1Store, type D1Like } from "./d1";
import { runIngestion } from "./ingest";
import { MemoryStore } from "./store";
import { WebhookService } from "./webhooks";
import type { RawArchiveBucket } from "./archive";
import { runWeeklyDigest } from "./digest";
import { createDohHostResolver } from "@biaslens/ingestion";

/** Default production DNS resolver (DoH JSON; free, Workers-compatible) for SSRF/DNS-rebinding guards (PRJ-5613). */
const defaultResolveHost = createDohHostResolver();

export interface WorkerEnv {
  DB?: D1Like;
  RAW?: unknown;
  INGESTION_ENABLED?: string;
  [key: string]: unknown;
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: unknown): Promise<Response> {
    const store = env.DB ? new D1Store(env.DB, SOURCE_REGISTRY_SEED) : new MemoryStore();
    const archiveBucket = env.RAW ? (env.RAW as RawArchiveBucket) : undefined;
    const app = createApp({ store, env: env as Record<string, string | undefined>, archiveBucket, resolveHost: defaultResolveHost });
    return app.fetch(request, env as never, ctx as never);
  },

  /** Cron Trigger consumer: polls due feeds, clusters/scores and persists to D1 (PRJ-6074). */
  async scheduled(_event: unknown, env: WorkerEnv, _ctx: unknown): Promise<void> {
    if (env.INGESTION_ENABLED === "false") return;
    if (!env.DB) return;
    try {
      const store = new D1Store(env.DB, SOURCE_REGISTRY_SEED);
      const webhooks = new WebhookService({ store, registry: SOURCE_REGISTRY_SEED, env: env as Record<string, string | undefined>, resolveHost: defaultResolveHost });
      const summary = await runIngestion({
        store,
        registry: SOURCE_REGISTRY_SEED,
        env: env as Record<string, string | undefined>,
        resolveHost: defaultResolveHost,
        forceAll: false,
        archiveBucket: env.RAW ? (env.RAW as RawArchiveBucket) : undefined,
        onNewClusters: (clusters, stories) => webhooks.dispatchNewClusters(clusters, stories),
      });
      const webhookSummary = await webhooks.processDue();
      console.log(JSON.stringify({ event: "ingestion_run", ...summary, webhooks: webhookSummary }));
      if (env.WEEKLY_DIGEST_ENABLED !== "false") {
        try {
          const digest = await runWeeklyDigest({ store, env: env as Record<string, string | undefined> });
          if (!digest.skipped) console.log(JSON.stringify({ event: "weekly_digest", weekStart: digest.digest.weekStart, empty: digest.digest.empty, deliveries: digest.deliveries }));
        } catch (err) {
          console.error(JSON.stringify({ event: "weekly_digest_error", errorName: (err as Error)?.name ?? "Error", errorMessage: String((err as Error)?.message ?? err).slice(0, 500) }));
        }
      }
    } catch (err) {
      console.error(JSON.stringify({ event: "ingestion_error", errorName: (err as Error)?.name ?? "Error", errorMessage: String((err as Error)?.message ?? err).slice(0, 500) }));
    }
  },
};
