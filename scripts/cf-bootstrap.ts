/**
 * Cloudflare resources-as-code bootstrap planner (PRJ-6129). Dry-run/idempotent:
 * prints create/noop commands for desired staging resources against an inventory.
 * Usage: tsx scripts/cf-bootstrap.ts [--env staging] [--existing path.json] [--json]
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planCloudflareBootstrap, STAGING_DESIRED_RESOURCES, CLOUDFLARE_IAC_VERSION, type ExistingCloudflareResource } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const envIdx = args.indexOf("--env");
const env = envIdx >= 0 ? args[envIdx + 1] ?? "staging" : "staging";
const exIdx = args.indexOf("--existing");
let existing: ExistingCloudflareResource[] = [];
if (exIdx >= 0 && args[exIdx + 1]) {
  const p = path.resolve(root, args[exIdx + 1]);
  if (existsSync(p)) existing = JSON.parse(readFileSync(p, "utf8"));
}
const desired = env === "staging" ? STAGING_DESIRED_RESOURCES : STAGING_DESIRED_RESOURCES.map((r) => ({ ...r, env: env as "staging" | "preview" | "production" }));
const plan = planCloudflareBootstrap({ env, desired, existing });
if (args.includes("--json")) console.log(JSON.stringify(plan, null, 2));
else {
  console.log(`cloudflare iac bootstrap (${CLOUDFLARE_IAC_VERSION}) env=${plan.env} creates=${plan.creates} noops=${plan.noops} orphans=${plan.orphans.length}`);
  for (const a of plan.actions) console.log(` - ${a.action.toUpperCase()} ${a.type}:${a.name} -> ${a.command}`);
  console.log(`secretsWritten=${plan.secretsWritten} policy=${plan.secretsPolicy}`);
}
