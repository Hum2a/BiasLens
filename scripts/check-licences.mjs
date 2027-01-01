/**
 * Open-source licence audit + NOTICE generator (PRJ-6167).
 * Scans package-lock entries / installed package.json metadata, classifies licences and keeps NOTICE in sync.
 * Usage: node scripts/check-licences.mjs [--write] [--json] [--help]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ALLOWED_LICENCES = new Set([
  "MIT", "MIT-0", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "CC0-1.0", "Unlicense", "BlueOak-1.0.0",
  "Python-2.0", "WTFPL", "Zlib", "Artistic-2.0", "CC-BY-4.0", "MPL-2.0",
]);
export const DISALLOWED_PATTERNS = [
  /^GPL-/i, /^LGPL-/i, /^AGPL-/i, /^SSPL-/i, /^BUSL-/i, /^Elastic-/i, /Commons-Clause/i, /^UNLICENSED$/i,
  /^SEE LICENSE IN/i, /^Proprietary/i, /^Commercial/i,
];

export function normalizeLicence(raw) {
  if (!raw) return "";
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) return raw.map((x) => (typeof x === "string" ? x : x?.type ?? "")).filter(Boolean).join(" OR ").trim();
  if (typeof raw === "object" && typeof raw.type === "string") return raw.type.trim();
  return "";
}

export function classifyLicence(licence) {
  const raw = normalizeLicence(licence);
  if (!raw) return "unknown";
  // Take first SPDX token for OR/AND expressions (all parts must be allowed in practice; check each token).
  const tokens = raw.replace(/[()]/g, " ").split(/\s+(?:OR|AND|WITH)\s+|\s+/i).map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) return "unknown";
  if (tokens.some((t) => DISALLOWED_PATTERNS.some((re) => re.test(t)))) return "disallowed";
  if (tokens.every((t) => ALLOWED_LICENCES.has(t) || ALLOWED_LICENCES.has(t.replace(/\+$/, "")))) return tokens.includes("MPL-2.0") ? "review" : "allowed";
  return "unknown";
}

function repoUrl(pkg) {
  const r = pkg?.repository;
  if (!r) return "";
  const url = typeof r === "string" ? r : r.url ?? "";
  return String(url).replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:\/\//, "https://");
}

export function scanLicences(rootDir) {
  const lockPath = path.join(rootDir, "package-lock.json");
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  const packages = lock.packages ?? {};
  const entries = [];
  let skippedOptional = 0;
  for (const [key, meta] of Object.entries(packages)) {
    if (!key.includes("node_modules/")) continue; // includes packages npm keeps inside a workspace
    if (meta.link) continue;
    const name = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    const pkgPath = path.join(rootDir, key, "package.json");
    const installed = existsSync(pkgPath);
    let pkg = null;
    if (installed) {
      try {
        pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      } catch {
        pkg = null;
      }
    }
    // Deterministic across OSes: lockfile licence first; installed metadata only for platform-independent packages.
    const platformSpecific = Boolean(meta.os || meta.cpu);
    const lockedLicence = normalizeLicence(meta.license);
    const licence = lockedLicence || (!platformSpecific ? normalizeLicence(pkg?.license) : "");
    if (!licence && (meta.optional || platformSpecific)) {
      skippedOptional++;
      continue;
    }
    const status = classifyLicence(licence);
    entries.push({
      name: name,
      version: meta.version ?? pkg?.version ?? "",
      licence: licence || "UNKNOWN",
      status,
      dev: Boolean(meta.dev),
      optional: Boolean(meta.optional),
      // Avoid platform-specific repository URLs (e.g. @esbuild/win32-x64 vs linux-x64) so NOTICE is identical everywhere.
      repo: repoUrl(meta) || (platformSpecific ? "" : repoUrl(pkg)),
      installed,
    });
  }
  // de-dupe by name@version
  const seen = new Set();
  const unique = entries.filter((e) => {
    const k = `${e.name}@${e.version}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const unknown = unique.filter((e) => e.status === "unknown");
  const disallowed = unique.filter((e) => e.status === "disallowed");
  const review = unique.filter((e) => e.status === "review");
  const licences = {};
  for (const e of unique) licences[e.licence] = (licences[e.licence] ?? 0) + 1;
  const notice = buildNotice(unique);
  const noticePath = path.join(rootDir, "NOTICE");
  const noticeExists = existsSync(noticePath);
  // Normalise line endings so the check passes on Windows CRLF checkouts and Linux CI alike.
  const eol = (s) => s.replace(/\r\n/g, "\n");
  const noticeUpToDate = noticeExists && eol(readFileSync(noticePath, "utf8")) === eol(notice);
  return {
    version: "licence-audit-v1",
    total: unique.length,
    production: unique.filter((e) => !e.dev).length,
    dev: unique.filter((e) => e.dev).length,
    skippedOptional,
    licences,
    unknown: unknown.map((e) => `${e.name}@${e.version}`),
    disallowed: disallowed.map((e) => `${e.name}@${e.version} (${e.licence})`),
    review: review.map((e) => `${e.name}@${e.version} (${e.licence})`),
    noticeUpToDate,
    entries: unique,
    notice,
    noticePath,
  };
}

export function buildNotice(entries) {
  const lines = [];
  lines.push("BiasLens — Third-party software notices");
  lines.push("");
  lines.push("This product includes third-party open-source software. Licences and repository links below are");
  lines.push("generated from package-lock.json and installed package metadata by scripts/check-licences.mjs.");
  lines.push("Do not edit by hand; run `npm run licences:write` after dependency changes.");
  lines.push("");
  lines.push("BiasLens itself is licensed under the MIT License (see LICENSE).");
  const prod = entries.filter((e) => !e.dev);
  const dev = entries.filter((e) => e.dev);
  const fmt = (e) => `- ${e.name}@${e.version} — ${e.licence}${e.repo ? ` — ${e.repo}` : ""}`;
  lines.push("");
  lines.push(`## Production dependencies (${prod.length})`);
  for (const e of prod) lines.push(fmt(e));
  lines.push("");
  lines.push(`## Development / build tooling (${dev.length})`);
  for (const e of dev) lines.push(fmt(e));
  lines.push("");
  return lines.join("\n");
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/check-licences.mjs [--write] [--json]");
    return 0;
  }
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const result = scanLicences(rootDir);
  if (args.includes("--write")) {
    writeFileSync(result.noticePath, result.notice, "utf8");
    result.noticeUpToDate = true;
  }
  const summary = {
    version: result.version,
    total: result.total,
    production: result.production,
    dev: result.dev,
    skippedOptional: result.skippedOptional,
    licences: result.licences,
    unknown: result.unknown,
    disallowed: result.disallowed,
    review: result.review,
    noticeUpToDate: result.noticeUpToDate,
  };
  if (args.includes("--json")) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`licence audit: ${result.total} packages (${result.production} production, ${result.dev} dev), skipped optional ${result.skippedOptional}`);
    console.log(`licences: ${Object.entries(result.licences).map(([k, v]) => `${k}×${v}`).join(", ")}`);
    if (result.review.length) console.log(`review (weak copyleft): ${result.review.join(", ")}`);
  }
  const failed = result.unknown.length > 0 || result.disallowed.length > 0 || !result.noticeUpToDate;
  if (result.unknown.length) console.error(`ERROR unknown licences: ${result.unknown.join(", ")}`);
  if (result.disallowed.length) console.error(`ERROR disallowed licences: ${result.disallowed.join(", ")}`);
  if (!result.noticeUpToDate) console.error("ERROR NOTICE is missing or out of date; run `npm run licences:write` and commit NOTICE.");
  return failed ? 1 : 0;
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) process.exitCode = main(process.argv);
