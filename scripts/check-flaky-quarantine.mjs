/**
 * Flaky-test quarantine registry gate + weekly report (PRJ-6159).
 * Quarantined tests need an owner, reason, quarantinedAt and auto-expire after 14 days (maxDays <= 14).
 * Usage: node scripts/check-flaky-quarantine.mjs [--file scripts/flaky-quarantine.json] [--now ISO] [--report] [--json]
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const QUARANTINE_VERSION = "flaky-quarantine-v1";
export const MAX_QUARANTINE_DAYS = 14;
const DAY_MS = 86_400_000;

/** Pure evaluation: validates ownership, reasons, timestamps and 14-day auto-expiry; emits a weekly report view. */
export function evaluateQuarantine(registry, now = new Date()) {
  const nowMs = now.getTime();
  const errors = [];
  const warnings = [];
  const maxDays = Number.isFinite(Number(registry?.maxDays)) ? Math.min(MAX_QUARANTINE_DAYS, Math.max(1, Number(registry.maxDays))) : MAX_QUARANTINE_DAYS;
  const entries = Array.isArray(registry?.entries) ? registry.entries : [];
  if (!Array.isArray(registry?.entries)) errors.push("registry.entries must be an array");
  if (Number(registry?.maxDays) > MAX_QUARANTINE_DAYS) errors.push(`registry.maxDays ${registry.maxDays} exceeds policy max ${MAX_QUARANTINE_DAYS}`);
  const report = [];
  const seen = new Set();
  for (const [i, e] of entries.entries()) {
    const label = e?.testId || `entries[${i}]`;
    const testId = typeof e?.testId === "string" ? e.testId.trim() : "";
    const owner = typeof e?.owner === "string" ? e.owner.trim() : "";
    const reason = typeof e?.reason === "string" ? e.reason.trim() : "";
    if (!testId) errors.push(`${label}: testId is required`);
    else if (seen.has(testId)) errors.push(`${testId}: duplicate quarantine entry`);
    else seen.add(testId);
    if (!owner) errors.push(`${label}: owner is required`);
    if (reason.length < 3) errors.push(`${label}: reason is required (min 3 chars)`);
    const qMs = Date.parse(e?.quarantinedAt ?? "");
    if (!Number.isFinite(qMs)) {
      errors.push(`${label}: quarantinedAt must be an ISO datetime`);
      continue;
    }
    const maxExpiryMs = qMs + maxDays * DAY_MS;
    let expiresMs;
    if (e?.expiresAt !== undefined && e?.expiresAt !== null) {
      expiresMs = Date.parse(e.expiresAt);
      if (!Number.isFinite(expiresMs)) {
        errors.push(`${label}: expiresAt must be an ISO datetime`);
        continue;
      }
      if (expiresMs > maxExpiryMs) errors.push(`${label}: expiresAt ${e.expiresAt} exceeds the ${maxDays}-day auto-expire limit (${new Date(maxExpiryMs).toISOString()})`);
    } else {
      expiresMs = maxExpiryMs;
    }
    const expired = nowMs > expiresMs;
    const daysRemaining = Math.round(((expiresMs - nowMs) / DAY_MS) * 100) / 100;
    if (expired) errors.push(`${testId}: quarantine expired on ${new Date(expiresMs).toISOString()} (auto-expire after ${maxDays} days) — fix/remove the test or re-triage with a new owner`);
    else if (daysRemaining <= 3) warnings.push(`${testId}: quarantine expires in ${daysRemaining} day(s)`);
    report.push({ testId, workspace: e?.workspace ?? null, owner, reason, quarantinedAt: new Date(qMs).toISOString(), expiresAt: new Date(expiresMs).toISOString(), daysRemaining, expired });
  }
  return {
    version: QUARANTINE_VERSION,
    generatedAt: now.toISOString(),
    maxDays,
    counts: { total: entries.length, expired: report.filter((r) => r.expired).length, expiringSoon: warnings.length },
    ok: errors.length === 0,
    errors,
    warnings,
    report,
  };
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/check-flaky-quarantine.mjs [--file path] [--now ISO] [--report] [--json]");
    return 0;
  }
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const fileIdx = args.indexOf("--file");
  const nowIdx = args.indexOf("--now");
  const filePath = path.resolve(rootDir, fileIdx >= 0 ? args[fileIdx + 1] : "scripts/flaky-quarantine.json");
  const now = nowIdx >= 0 ? new Date(args[nowIdx + 1]) : new Date();
  if (!Number.isFinite(now.getTime())) {
    console.error("ERROR --now must be a valid ISO datetime");
    return 1;
  }
  if (!existsSync(filePath)) {
    console.error(`ERROR quarantine registry not found: ${path.relative(rootDir, filePath)}`);
    return 1;
  }
  const registry = JSON.parse(readFileSync(filePath, "utf8"));
  const res = evaluateQuarantine(registry, now);
  if (args.includes("--json")) {
    console.log(JSON.stringify({ ...res, file: path.relative(rootDir, filePath) }, null, 2));
  } else if (args.includes("--report")) {
    console.log(`Weekly flaky-test quarantine report (${res.generatedAt.slice(0, 10)})`);
    console.log(`  quarantined: ${res.counts.total}, expiring soon: ${res.counts.expiringSoon}, expired: ${res.counts.expired}`);
    for (const r of res.report) console.log(`  - ${r.testId} | owner: ${r.owner} | expires: ${r.expiresAt} (${r.daysRemaining}d) | ${r.reason}`);
    if (res.report.length === 0) console.log("  No quarantined tests.");
  } else {
    console.log(`Flaky-test quarantine: ${res.counts.total} quarantined, ${res.counts.expired} expired, max ${res.maxDays} days`);
  }
  if (res.warnings.length) for (const w of res.warnings) console.warn(`WARN ${w}`);
  if (!res.ok) {
    for (const e of res.errors) console.error(`ERROR ${e}`);
    return 1;
  }
  return 0;
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) process.exitCode = main(process.argv);
