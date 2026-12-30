/**
 * Synthetic checks for a deployed BiasLens instance (PRJ-6121):
 * homepage, API health, OpenAPI, feed, search, MCP initialize+tools/list, security.txt, domain/TLS expiry.
 * Usage: npm run synthetic:checks -- --base https://biaslens.humza.website [--json]
 */
import { DEFAULT_BASE_URL } from "../packages/cli/src/cli";
import { runSyntheticChecks } from "../packages/cli/src/synthetic";

const args = process.argv.slice(2);
const json = args.includes("--json");
const allowStale = args.includes("--allow-stale");
const allowGateBlocked = args.includes("--allow-gate-blocked");
const baseIdx = args.indexOf("--base");
const base = baseIdx >= 0 && args[baseIdx + 1] ? args[baseIdx + 1] : process.env.BIASLENS_BASE_URL ?? DEFAULT_BASE_URL;

const result = await runSyntheticChecks(base, { allowStale, allowGateBlocked });
if (json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  for (const c of result.checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name.padEnd(14)} ${String(c.durationMs).padStart(5)}ms  ${c.detail}`);
  console.log(`${result.ok ? "ALL CHECKS PASSED" : "SYNTHETIC CHECKS FAILED"}  base=${result.baseUrl}`);
}
process.exit(result.ok ? 0 : 1);

