/**
 * Measures how the deployed site answers as more people ask at once (PRJ-6145). Reads only.
 *   tsx scripts/capacity-probe.ts --base https://biaslens.humza.website --steps 1,10 --each 20 [--json out.json]
 * Every request uses the shared daily database allowance, so it stops at --max requests (default 200) and at the first
 * step where over 5% fail. Run it against staging first when testing a change.
 */
import { writeFileSync } from "node:fs";

const arg = (name: string, fallback: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1]! : fallback);
const base = arg("--base", "https://biaslens-staging.humzab.workers.dev");
const steps = arg("--steps", "1,10").split(",").map(Number);
const each = Number(arg("--each", "20"));
let left = Number(arg("--max", "200"));
const only = arg("--only", "").split(",").filter(Boolean);

const mcp = (name: string, args: object) => ({ method: "POST", path: "/api/v1/mcp", body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
/** `n` makes each address new, so the answer is worked out instead of coming from the cache. */
const ROUTES: Record<string, (n: string) => { method: string; path: string; body?: unknown }> = {
  "feed, cached": () => ({ method: "GET", path: "/api/v1/feed" }),
  "feed, worked out": (n) => ({ method: "GET", path: `/api/v1/feed?x=${n}` }),
  "search, worked out": (n) => ({ method: "GET", path: `/api/v1/stories?q=police&x=${n}` }),
  "MCP rank_stories": () => mcp("rank_stories", { limit: 5 }),
  "MCP pick_for_meme": () => mcp("pick_for_meme", { compact: true }),
};

const at = (sorted: number[], q: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0);
const results: { route: string; atOnce: number; requests: number; failed: number; perSecond: number; p50: number; p95: number; statuses: Record<string, number> }[] = [];
for (const [route, make] of Object.entries(ROUTES)) {
  if (only.length && !only.some((o) => route.includes(o))) continue;
  for (const atOnce of steps) {
    const total = Math.min(each, left);
    if (!total) break;
    left -= total;
    const times: number[] = [];
    const statuses: Record<string, number> = {};
    let sent = 0;
    const started = performance.now();
    await Promise.all(
      Array.from({ length: Math.min(atOnce, total) }, async () => {
        while (sent < total) {
          const { method, path, body } = make(`${Date.now()}${sent++}`);
          const t = performance.now();
          let status = "network error";
          try {
            const res = await fetch(base + path, { method, headers: { "user-agent": "BiasLensBot/1.0 (+https://biaslens.humza.website/bot)", ...(body ? { "content-type": "application/json", accept: "application/json, text/event-stream" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30_000) });
            const text = await res.text();
            status = res.ok && body && /"isError":\s*true|"error":\s*\{/.test(text) ? "tool error" : String(res.status);
          } catch {
            /* counted as a network error */
          }
          times.push(performance.now() - t);
          statuses[status] = (statuses[status] ?? 0) + 1;
        }
      }),
    );
    const seconds = (performance.now() - started) / 1000;
    times.sort((a, b) => a - b);
    const failed = total - (statuses["200"] ?? 0);
    results.push({ route, atOnce, requests: total, failed, perSecond: Math.round((total / seconds) * 10) / 10, p50: at(times, 0.5), p95: at(times, 0.95), statuses });
    console.log(JSON.stringify(results.at(-1)));
    if (failed / total > 0.05) break;
  }
}
const out = arg("--json", "");
if (out) writeFileSync(out, JSON.stringify({ base, at: new Date().toISOString(), results }, null, 1));
