/**
 * Safety-critical line-coverage gate (PRJ-6159).
 * Reads Vitest v8 json-summary output and enforces >=80% line coverage on ranking, moderation, agent-trust and report modules.
 * Usage: node scripts/check-coverage.mjs [coverage-summary.json] [--min-lines 80] [--json]
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const COVERAGE_GATE_VERSION = "coverage-gate-v1";
export const DEFAULT_MIN_LINES = 80;

/** Required safety-critical modules; matched against summary keys by normalised path suffix. */
export const REQUIRED_SAFETY_MODULES = [
  { id: "ranking", suffix: "packages/core/src/ranking.ts" },
  { id: "controversy", suffix: "packages/core/src/controversy.ts" },
  { id: "check-worthiness", suffix: "packages/core/src/checkWorthiness.ts" },
  { id: "api-service (moderation/claims/agents)", suffix: "apps/api/src/service.ts" },
  { id: "abuse-guardrails", suffix: "packages/shared/src/abuse.ts" },
  { id: "reputation", suffix: "packages/shared/src/reputation.ts" },
  { id: "weekly-digest", suffix: "packages/shared/src/weeklyDigest.ts" },
  { id: "incidents", suffix: "packages/shared/src/incidents.ts" },
];

/** Evaluate a coverage-summary object against per-module line floors. Pure, so tests can pass fixtures. */
export function evaluateCoverage(summary, opts = {}) {
  const minLines = Number.isFinite(Number(opts.minLines)) ? Number(opts.minLines) : DEFAULT_MIN_LINES;
  const entries = Object.entries(summary ?? {}).filter(([k]) => k !== "total");
  const modules = [];
  const failures = [];
  for (const req of REQUIRED_SAFETY_MODULES) {
    const norm = (s) => s.replace(/\\/g, "/");
    const match = entries.find(([k]) => norm(k).endsWith(req.suffix));
    if (!match) {
      failures.push(`${req.id}: no coverage entry found for ${req.suffix}`);
      modules.push({ id: req.id, file: req.suffix, linesPct: null, branchesPct: null, met: false, missing: true });
      continue;
    }
    const [file, data] = match;
    const linesPct = Number(data?.lines?.pct ?? 0);
    const branchesPct = Number(data?.branches?.pct ?? 0);
    const met = Number.isFinite(linesPct) && linesPct >= minLines;
    if (!met) failures.push(`${req.id}: line coverage ${linesPct}% < ${minLines}% (${norm(file)})`);
    modules.push({ id: req.id, file: norm(file), linesPct, branchesPct, met, missing: false });
  }
  return { version: COVERAGE_GATE_VERSION, minLines, ok: failures.length === 0, modules, failures };
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/check-coverage.mjs [coverage-summary.json] [--min-lines 80] [--json]");
    return 0;
  }
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const positional = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--min-lines");
  const minIdx = args.indexOf("--min-lines");
  const minLines = minIdx >= 0 ? Number(args[minIdx + 1]) : DEFAULT_MIN_LINES;
  const summaryPath = path.resolve(rootDir, positional[0] ?? "apps/api/coverage/coverage-summary.json");
  if (!existsSync(summaryPath)) {
    console.error(`ERROR coverage summary not found at ${path.relative(rootDir, summaryPath)} — run \`npm run test:coverage\` first.`);
    return 1;
  }
  const summary = JSON.parse(readFileSync(summaryPath, "utf8"));
  const result = evaluateCoverage(summary, { minLines });
  if (args.includes("--json")) {
    console.log(JSON.stringify({ ...result, summaryPath: path.relative(rootDir, summaryPath) }, null, 2));
  } else {
    console.log(`Safety-critical coverage gate (min ${result.minLines}% lines)`);
    for (const m of result.modules) {
      console.log(`  ${m.met ? "OK  " : "FAIL"} ${String(m.linesPct ?? "missing").padStart(6)}% lines  ${String(m.branchesPct ?? "-").padStart(6)}% branches  ${m.id}`);
    }
  }
  if (!result.ok) {
    for (const f of result.failures) console.error(`ERROR ${f}`);
    return 1;
  }
  return 0;
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) process.exitCode = main(process.argv);
