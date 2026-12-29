/**
 * Offline mock/sandbox server for agent development (PRJ-5934).
 * Usage: npm run mock:server  (PORT=8787 by default; no network/paid spend)
 */
import { serve } from "@hono/node-server";
import { createSandbox } from "../apps/api/src/sandbox";

const sandbox = await createSandbox({ env: process.env as Record<string, string> });
const port = Number(process.env.PORT ?? 8787);
serve({ fetch: sandbox.app.fetch, port }, (info) => {
  console.log(`BiasLens mock sandbox on http://localhost:${info.port} (${sandbox.pipeline.stories.length} stories, ${sandbox.pipeline.clusters.length} clusters)`);
  console.log(sandbox.note);
  console.log(`Demo keys: agent=${sandbox.keys.agent} admin=${sandbox.keys.admin} reader=${sandbox.keys.reader}`);
});
