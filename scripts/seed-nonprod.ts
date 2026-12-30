/**
 * Writes SQL that fills a staging or preview database with the made-up sandbox stories (PRJ-6048).
 * Dates are moved so the stories look recent. It connects to nothing unless --check-budget is passed.
 * Usage: npx tsx scripts/seed-nonprod.ts --out seed.sql [--check-budget --env preview|staging]
 */
import { writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { buildSeedSql } from "../apps/api/src/seed-sql";

const at = process.argv.indexOf("--out");
const out = process.argv[at + 1];
if (at < 0 || !out) throw new Error("Pass --out <file>");
const { sql, rows } = await buildSeedSql(new Date());
const estimatedWrites = rows * 2;
if (process.argv.includes("--check-budget")) {
  const envIdx = process.argv.indexOf("--env");
  const envName = envIdx >= 0 && process.argv[envIdx + 1] ? process.argv[envIdx + 1] : "preview";
  const check = spawnSync("node", ["scripts/check-d1-budget.mjs", "--env", envName, "--budget-writes", "5000", "--account-budget-writes", "50000", "--estimated-writes", String(estimatedWrites)], { stdio: "inherit" });
  if (check.status !== 0) process.exit(check.status ?? 1);
}
writeFileSync(out, sql);
console.log(`Wrote ${rows} rows to ${out} (estimated D1 writes: ~${estimatedWrites})`);
