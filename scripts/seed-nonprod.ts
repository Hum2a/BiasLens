/**
 * Writes SQL that fills a staging or preview database with the made-up sandbox stories (PRJ-6048).
 * Dates are moved so the stories look recent. It connects to nothing: apply the file with wrangler.
 * Usage: npx tsx scripts/seed-nonprod.ts --out seed.sql
 */
import { writeFileSync } from "node:fs";
import { buildSeedSql } from "../apps/api/src/seed-sql";

const at = process.argv.indexOf("--out");
const out = process.argv[at + 1];
if (at < 0 || !out) throw new Error("Pass --out <file>");
const { sql, rows } = await buildSeedSql(new Date());
writeFileSync(out, sql);
console.log(`Wrote ${rows} rows to ${out}`);
