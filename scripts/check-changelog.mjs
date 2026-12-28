#!/usr/bin/env node
/**
 * Changelog + migration-notes enforcement for schema/tool/API-surface changes (PRJ-5935).
 *
 * Rules:
 *  - Any change to a contract schema, MCP/REST surface or core brief builder requires
 *    a CHANGELOG.md entry in the same change set.
 *  - Any SQL migration requires both a CHANGELOG.md entry and a migration-notes update
 *    in docs/api/VERSIONING.md.
 *
 * Usage:
 *   node scripts/check-changelog.mjs [--base <git-ref>] [--files a,b,c] [--help]
 *
 * In CI: CHANGELOG_BASE_REF is set to the PR base SHA (or HEAD~1 on master pushes).
 * For local use without args, the merge-base with origin/master (or HEAD~1) is used.
 */
import { execFileSync } from "node:child_process";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const CHANGELOG_FILE = "CHANGELOG.md";
export const VERSIONING_FILE = "docs/api/VERSIONING.md";

/** Paths whose modification requires a CHANGELOG.md entry. */
export const CHANGELOG_REQUIRED_PATTERNS = [
  /^packages\/shared\/src\/schemas\.ts$/,
  /^schemas\/.+\.json$/,
  /^packages\/core\/src\/brief\.ts$/,
  /^apps\/api\/src\/mcp\.ts$/,
  /^apps\/api\/src\/app\.ts$/,
  /^migrations\/.+\.sql$/,
];

/** Paths whose modification requires migration notes in docs/api/VERSIONING.md. */
export const MIGRATION_REQUIRED_PATTERNS = [/^migrations\/.+\.sql$/];

export function matchesAny(file, patterns) {
  const norm = file.replace(/\\/g, "/").replace(/^\.\//, "");
  return patterns.some((re) => re.test(norm));
}

/**
 * Pure evaluation of a changed-file list.
 * @param {string[]} files
 * @returns {{ ok: boolean; reasons: string[]; required: { changelog: boolean; migrationNotes: boolean } }}
 */
export function evaluateChangedFiles(files) {
  const norm = files.map((f) => f.replace(/\\/g, "/").replace(/^\.\//, ""));
  const has = (f) => norm.includes(f);
  const changelogChanged = has(CHANGELOG_FILE);
  const versioningChanged = has(VERSIONING_FILE);
  const needsChangelog = norm.some((f) => matchesAny(f, CHANGELOG_REQUIRED_PATTERNS));
  const needsMigrationNotes = norm.some((f) => matchesAny(f, MIGRATION_REQUIRED_PATTERNS));
  const reasons = [];
  if (needsChangelog && !changelogChanged) {
    const offending = norm.filter((f) => matchesAny(f, CHANGELOG_REQUIRED_PATTERNS));
    reasons.push(`Contract/API change detected (${offending.join(", ")}) without a ${CHANGELOG_FILE} entry. Add a bullet under the current release section in ${CHANGELOG_FILE}.`);
  }
  if (needsMigrationNotes && !versioningChanged) {
    const offending = norm.filter((f) => matchesAny(f, MIGRATION_REQUIRED_PATTERNS));
    reasons.push(`Migration added/changed (${offending.join(", ")}) without migration notes in ${VERSIONING_FILE}. Add a Migration notes entry describing the expand/contract steps and compatibility.`);
  }
  return {
    ok: reasons.length === 0,
    reasons,
    required: { changelog: needsChangelog, migrationNotes: needsMigrationNotes },
  };
}

function gitDiffFiles(base) {
  try {
    const out = execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch {
    const out = execFileSync("git", ["diff", "--name-only", base, "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }
}

function localDefaultBase() {
  try {
    execFileSync("git", ["rev-parse", "--verify", "origin/master"], { stdio: "ignore" });
    return execFileSync("git", ["merge-base", "origin/master", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    try {
      execFileSync("git", ["rev-parse", "--verify", "HEAD~1"], { stdio: "ignore" });
      return "HEAD~1";
    } catch {
      return null;
    }
  }
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/check-changelog.mjs [--base <git-ref>] [--files a,b,c]");
    console.log("Requires CHANGELOG.md when schemas/API/MCP/migrations change; also requires migration notes in docs/api/VERSIONING.md for migrations/*.sql.");
    return 0;
  }
  let base = null;
  let files = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--base" && args[i + 1]) base = args[++i];
    else if (args[i].startsWith("--base=")) base = args[i].slice("--base=".length);
    else if (args[i] === "--files" && args[i + 1]) files = args[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (args[i].startsWith("--files=")) files = args[i].slice("--files=".length).split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (!files) {
    const ref = base || process.env.CHANGELOG_BASE_REF || localDefaultBase();
    if (!ref) {
      console.error("check:changelog: no base ref available (shallow clone?). Pass --base <ref> or --files <list>.");
      return 2;
    }
    try {
      files = gitDiffFiles(ref);
    } catch (err) {
      console.error(`check:changelog: failed to diff against ${ref}: ${err.message}`);
      return 2;
    }
  }
  const result = evaluateChangedFiles(files);
  if (result.ok) {
    const what = [];
    if (result.required.changelog) what.push("CHANGELOG.md present");
    if (result.required.migrationNotes) what.push("migration notes present");
    console.log(`check:changelog OK (${files.length} changed file${files.length === 1 ? "" : "s"}${what.length ? `; ${what.join(", ")}` : ""}).`);
    return 0;
  }
  console.error("check:changelog FAILED:");
  for (const reason of result.reasons) console.error(` - ${reason}`);
  return 1;
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) process.exitCode = main(process.argv);
