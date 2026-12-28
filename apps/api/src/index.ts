import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { createApp } from "./app";
import { D1Store, type D1Like } from "./d1";
import { MemoryStore } from "./store";

export interface WorkerEnv {
  DB?: D1Like;
  RAW?: unknown;
  [key: string]: unknown;
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: unknown): Promise<Response> {
    const store = env.DB ? new D1Store(env.DB, SOURCE_REGISTRY_SEED) : new MemoryStore();
    const app = createApp({ store, env: env as Record<string, string | undefined> });
    return app.fetch(request, env as never, ctx as never);
  },
};
