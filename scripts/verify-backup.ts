/**
 * Test-restores a D1 export and prints row counts only, because CI logs are public (PRJ-6140).
 * Usage: npm run backup:verify -- --file backup.sql [--max-age-hours 24] [--restoring]
 * --restoring accepts a backup from before the latest migrations and lists the ones to apply. It also drops the age limit.
 */
import { readFileSync } from "node:fs";
import { checkBackupSql } from "../apps/api/src/backup-sql";

const arg = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
};
const file = arg("file");
if (!file) throw new Error("Pass --file <export.sql>");
const restoring = process.argv.includes("--restoring");
const result = checkBackupSql(readFileSync(file, "utf8"), { now: new Date(), maxAgeHours: Number(arg("max-age-hours") ?? (restoring ? Infinity : 24)), restoring });
for (const [table, n] of Object.entries(result.counts)) if (n) console.log(`${table}: ${n}`);
console.log(`Newest story: ${result.newestStoryAt}. Restored in ${result.restoreMs} ms.`);
if (restoring && result.migrationsToApply.length) console.log(`Apply after restoring: ${result.migrationsToApply.join(", ")}`);
for (const p of result.problems) console.error(`PROBLEM: ${p}`);
console.log(result.ok ? "BACKUP OK" : "BACKUP NOT USABLE");
process.exit(result.ok ? 0 : 1);
