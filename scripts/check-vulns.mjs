/**
 * Dependency vulnerability scan (SCA) with Critical-blocking CI gate (PRJ-6204).
 * Usage: node scripts/check-vulns.mjs [--input audit.json] [--fail-on critical|high|moderate|low|none] [--json] [--strict]
 * Without --input it runs `npm audit --json` in the repo root. Exit 1 when a vulnerability at/above the fail threshold is found.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const VULN_AUDIT_VERSION = "vuln-audit-v1";
export const SEVERITY_ORDER = ["info", "low", "moderate", "high", "critical"];
export const DEFAULT_FAIL_ON = "critical";

/** Patch SLAs by severity (PRJ-6204): Critical <7 days, High <30, Medium <90, Low next release. */
export const PATCH_SLA_DAYS = { critical: 7, high: 30, moderate: 90, low: 90 };

export function severityRank(sev) {
  const i = SEVERITY_ORDER.indexOf(String(sev ?? "").toLowerCase());
  return i < 0 ? 0 : i;
}

/** Normalise npm audit v2 JSON (and tolerate v1 advisories) into a deterministic report. */
export function classifyAuditReport(report, opts = {}) {
  const failOn = String(opts.failOn ?? DEFAULT_FAIL_ON).toLowerCase();
  const advisories = [];
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
  if (report && typeof report === "object" && report.vulnerabilities && typeof report.vulnerabilities === "object") {
    for (const [name, v] of Object.entries(report.vulnerabilities)) {
      const sev = String(v?.severity ?? "info").toLowerCase();
      const via = Array.isArray(v?.via) ? v.via : [];
      const titles = via
        .filter((x) => x && typeof x === "object")
        .map((x) => ({ title: x.title, url: x.url, range: x.range, cwe: x.cwe }))
        .filter((x) => x.title || x.url);
      const range = v?.range ?? titles[0]?.range ?? "";
      const fixAvailable = v?.fixAvailable;
      const fix = fixAvailable === true ? "available" : fixAvailable && typeof fixAvailable === "object" ? `available (${fixAvailable.name}@${fixAvailable.version})` : "none";
      counts[sev] = (counts[sev] ?? 0) + 1;
      advisories.push({
        name,
        severity: sev,
        isDirect: Boolean(v?.isDirect),
        range,
        fixAvailable: fix,
        titles: titles.length ? titles : [{ title: `Vulnerability in ${name}`, url: null }],
      });
    }
  } else if (Array.isArray(report?.advisories)) {
    for (const a of report.advisories) {
      const sev = String(a.severity ?? "info").toLowerCase();
      counts[sev] = (counts[sev] ?? 0) + 1;
      advisories.push({
        name: a.module_name ?? "unknown",
        severity: sev,
        isDirect: false,
        range: a.vulnerable_versions ?? "",
        fixAvailable: a.patched_versions ?? "unknown",
        titles: [{ title: a.title ?? "Advisory", url: a.url ?? null }],
      });
    }
  } else if (report?.error) {
    return {
      version: VULN_AUDIT_VERSION,
      scanUnavailable: true,
      error: typeof report.error === "string" ? report.error : report.error.summary ?? report.error.code ?? "audit failed",
      counts,
      total: 0,
      highestSeverity: "none",
      advisories: [],
      failOn,
      blocksCi: false,
      patchSlaDays: PATCH_SLA_DAYS,
    };
  }
  advisories.sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || a.name.localeCompare(b.name));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const highestSeverity = advisories[0]?.severity ?? "none";
  const threshold = severityRank(failOn);
  const blocking = failOn !== "none" ? advisories.filter((a) => severityRank(a.severity) >= threshold) : [];
  return {
    version: VULN_AUDIT_VERSION,
    scanUnavailable: false,
    counts,
    total,
    highestSeverity,
    advisories,
    failOn,
    blocksCi: blocking.length > 0,
    blockingCount: blocking.length,
    patchSlaDays: PATCH_SLA_DAYS,
  };
}

function runNpmAudit(rootDir) {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const res = spawnSync(npmCmd, ["audit", "--json"], { cwd: rootDir, encoding: "utf8", shell: process.platform === "win32", timeout: 120_000 });
  const out = res.stdout ?? "";
  try {
    return JSON.parse(out);
  } catch {
    return { error: (res.stderr ?? "").slice(0, 300) || "npm audit produced no JSON (offline or npm unavailable)" };
  }
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/check-vulns.mjs [--input audit.json] [--fail-on critical|high|moderate|low|none] [--json] [--strict]");
    return 0;
  }
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const inputIdx = args.indexOf("--input");
  const failIdx = args.indexOf("--fail-on");
  const failOn = failIdx >= 0 ? args[failIdx + 1] ?? DEFAULT_FAIL_ON : DEFAULT_FAIL_ON;
  let report;
  if (inputIdx >= 0) {
    const file = path.resolve(args[inputIdx + 1] ?? "");
    report = JSON.parse(readFileSync(file, "utf8"));
  } else {
    report = runNpmAudit(rootDir);
  }
  const result = classifyAuditReport(report, { failOn });
  if (args.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.scanUnavailable) {
    console.error(`vuln audit unavailable: ${result.error}`);
  } else {
    console.log(`vuln audit: ${result.total} advisories (critical ${result.counts.critical}, high ${result.counts.high}, moderate ${result.counts.moderate}, low ${result.counts.low}, info ${result.counts.info})`);
    console.log(`fail-on: ${result.failOn}; blocking: ${result.blockingCount ?? 0}; patch SLA days: critical ${PATCH_SLA_DAYS.critical}, high ${PATCH_SLA_DAYS.high}, moderate ${PATCH_SLA_DAYS.moderate}`);
    for (const a of result.advisories.slice(0, 20)) {
      const title = a.titles[0]?.title ?? "";
      console.log(` - [${a.severity}] ${a.name}${a.range ? ` (${a.range})` : ""}: ${title} [fix: ${a.fixAvailable}]`);
    }
  }
  if (result.scanUnavailable) {
    console.error("ERROR: vulnerability scan could not run; refusing to claim a clean scan.");
    return args.includes("--strict") ? 1 : 0;
  }
  if (result.blocksCi) {
    console.error(`ERROR: ${result.blockingCount} vulnerabilities at or above "${failOn}" severity (CI blocks criticals).`);
    return 1;
  }
  return 0;
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) process.exitCode = main(process.argv);
