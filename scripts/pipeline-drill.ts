/**
 * Pipeline drill on staging or preview (PRJ-6068): made-up stories go through every stage, one publish is broken on
 * purpose, and everything it added is removed. It cannot run on production.
 * Usage: npm run pipeline:drill -- --env staging [--write docs/ops/PIPELINE_DRILL_REPORT.md]
 * Needs a wrangler login. Uses roughly 1,000 of staging's 5,000 daily D1 writes.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { D1Like } from "../apps/api/src/d1";
import { cleanUpDrill, runPipelineDrill } from "../apps/api/src/pipeline-drill";

const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const env = arg("--env");
if (env !== "staging" && env !== "preview") throw new Error("Pass --env staging or --env preview");
const toml = readFileSync("apps/api/wrangler.toml", "utf8");
const id = toml.match(new RegExp(`database_name = "biaslens-db-${env}"\\s+database_id = "([^"]+)"`))?.[1];
if (!id) throw new Error(`No database for ${env} in apps/api/wrangler.toml`);

// wrangler is not a dependency of this repository, so it is installed in a temporary folder.
const dir = mkdtempSync(path.join(tmpdir(), "pipeline-drill-"));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
writeFileSync(path.join(dir, "package.json"), "{}");
execFileSync(npm, ["install", "--no-audit", "--no-fund", "--silent", "wrangler@4.177.0"], { cwd: dir, stdio: "inherit", shell: process.platform === "win32" });
const configPath = path.join(dir, "wrangler.json");
writeFileSync(configPath, JSON.stringify({ name: "pipeline-drill", compatibility_date: "2026-01-01", d1_databases: [{ binding: "DB", database_name: `biaslens-db-${env}`, database_id: id, remote: true }] }));
const { getPlatformProxy } = await import(pathToFileURL(path.join(dir, "node_modules/wrangler/wrangler-dist/cli.js")).href);
const proxy = await getPlatformProxy({ configPath, persist: false });
const db = proxy.env.DB as D1Like;
const base = `https://biaslens-${env}.humzab.workers.dev`;
const started = Date.now();
let failed = true;
try {
  const tag = `drill${Date.now().toString(36)}`;
  const checks = await runPipelineDrill({
    db,
    tag,
    call: async (method, p, body) => {
      const res = await fetch(`${base}${p}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, json: await res.json() };
    },
  });
  failed = checks.some((c) => !c.ok);
  const rows = checks.map((c) => `| ${c.stage} | ${c.ok ? "pass" : "FAIL"} | ${c.detail.replace(/\|/g, "/")} |`);
  const report = `# Pipeline drill report\n\n- **Result:** ${failed ? "FAIL" : "PASS"}\n- **Where:** ${env}, ${base}\n- **When:** ${new Date(started).toISOString()}, took ${Math.round((Date.now() - started) / 1000)} seconds\n- **How:** \`npm run pipeline:drill -- --env ${env}\` (\`apps/api/src/pipeline-drill.ts\`)\n\nTwo made-up outlets report the same event, a third is down and a fourth sends XML that is not allowed. The stories are then read back through the deployed site's API. A second update is broken while it is being written, and a third checks that its stories still arrive.\n\n| Stage | Result | Detail |\n| --- | --- | --- |\n${rows.join("\n")}\n\nEverything the drill added was removed afterwards.\n`;
  console.log(report);
  const out = arg("--write");
  if (out) writeFileSync(out, report);
} finally {
  await cleanUpDrill(db);
  await proxy.dispose();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
