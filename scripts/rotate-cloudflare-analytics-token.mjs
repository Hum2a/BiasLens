#!/usr/bin/env node
/**
 * Rotates the scoped read-only Cloudflare Analytics token ("biaslens-d1-analytics-read")
 * used by the shared account-wide D1 usage gate (CLOUDFLARE_ANALYTICS_TOKEN) and updates
 * every place it is stored:
 *   1. Cloudflare Worker secret CLOUDFLARE_ANALYTICS_TOKEN on biaslens (production)
 *   2. Cloudflare Worker secret CLOUDFLARE_ANALYTICS_TOKEN on biaslens-staging
 *   3. Cloudflare Worker secret CLOUDFLARE_ANALYTICS_TOKEN on biaslens-preview
 *   4. GitHub Actions secret CLOUDFLARE_ANALYTICS_TOKEN on Hum2a/BiasLens
 *
 * Never prints, logs, or writes the token value to disk.
 *
 * Requirements:
 *   - CLOUDFLARE_ADMIN_API_TOKEN (or CLOUDFLARE_API_TOKEN) with Account API Tokens Write + Workers Scripts Write
 *   - gh CLI authenticated with repo secrets write permission on Hum2a/BiasLens
 *
 * Usage:
 *   node scripts/rotate-cloudflare-analytics-token.mjs [--dry-run]
 */
import { spawnSync } from "node:child_process";

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "e6d408ebc85e159e6e22ee963641d342";
const TOKEN_NAME = "biaslens-d1-analytics-read";
const REPO = "Hum2a/BiasLens";
const API = "https://api.cloudflare.com/client/v4";
const dryRun = process.argv.includes("--dry-run");
const admin = process.env.CLOUDFLARE_ADMIN_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN;

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

if (!admin) {
  fail("Set CLOUDFLARE_ADMIN_API_TOKEN (or CLOUDFLARE_API_TOKEN) with Account API Tokens Write + Workers Scripts Write.");
}

async function cf(method, path) {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${admin}` } });
  let body = null;
  try { body = await r.json(); } catch { /* ignore */ }
  return { status: r.status, body };
}

function runCmd(cmd, args, input, extraEnv = {}) {
  return spawnSync(cmd, args, {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ...extraEnv },
  });
}

// 1. Locate the analytics token by name (metadata only).
const list = await cf("GET", `/accounts/${ACCOUNT_ID}/tokens?per_page=100`);
if (!list.body?.success) {
  fail(`Could not list account tokens (HTTP ${list.status}): ${JSON.stringify(list.body?.errors ?? [])}`);
}
const matches = (list.body.result ?? []).filter((t) => t.name === TOKEN_NAME);
if (matches.length !== 1) {
  fail(`Expected exactly one account token named "${TOKEN_NAME}", found ${matches.length}.`);
}
const tokenId = matches[0].id;
console.log(`Found Cloudflare token "${TOKEN_NAME}" (id ${tokenId}, status ${matches[0].status}).`);

// 2. Check gh can manage this repo's secrets.
const probe = runCmd("gh", ["secret", "list", "-R", REPO]);
if (probe.status !== 0) fail(`gh cannot list secrets on ${REPO}: ${(probe.stderr || "").trim()}`);
console.log(`gh can manage Actions secrets on ${REPO}.`);

if (dryRun) {
  console.log("Dry run: nothing was rotated or changed.");
  process.exit(0);
}

// 3. Roll the token value. The previous value stops working immediately.
const rolled = await cf("PUT", `/accounts/${ACCOUNT_ID}/tokens/${tokenId}/value`);
let value = rolled.body?.result;
if (!rolled.body?.success || typeof value !== "string" || !value) {
  fail(`Rolling the token failed (HTTP ${rolled.status}): ${JSON.stringify(rolled.body?.errors ?? [])}`);
}
console.log("Rolled the Cloudflare token value.");

// 4. Verify the new token can query GraphQL D1 analytics (never print the token).
const verify = await fetch(`${API}/graphql`, {
  method: "POST",
  headers: { Authorization: `Bearer ${value}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    query: `query { viewer { accounts(filter: { accountTag: "${ACCOUNT_ID}" }) { d1AnalyticsAdaptiveGroups(limit: 1, filter: { datetimeHour_geq: "${new Date().toISOString().slice(0, 10)}T00:00:00Z" }) { sum { rowsWritten } } } } }`,
  }),
});
const vBody = await verify.json().catch(() => null);
if (!verify.ok || (vBody?.errors && vBody.errors.length)) {
  fail(`New token failed GraphQL verification (HTTP ${verify.status}).`);
}
console.log("Verified new token against Cloudflare GraphQL D1 analytics.");

// 5. Push to Worker secrets (production, staging, preview) via stdin.
const targets = [
  { label: "production", args: [] },
  { label: "staging", args: ["--env", "staging"] },
  { label: "preview", args: ["--env", "preview"] },
];
for (const t of targets) {
  const res = runCmd(
    "npx",
    ["--yes", "wrangler@4.177.0", "secret", "put", "CLOUDFLARE_ANALYTICS_TOKEN", "--config", "apps/api/wrangler.toml", ...t.args],
    value,
    { CLOUDFLARE_API_TOKEN: admin, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
  );
  if (res.status !== 0) {
    fail(`Failed to set CLOUDFLARE_ANALYTICS_TOKEN on ${t.label}: ${(res.stderr || res.stdout || "").slice(0, 300)}`);
  }
  console.log(`Updated Worker secret CLOUDFLARE_ANALYTICS_TOKEN on ${t.label}.`);
}

// 6. Push to GitHub Actions secret.
const ghSet = runCmd("gh", ["secret", "set", "CLOUDFLARE_ANALYTICS_TOKEN", "-R", REPO], value);
if (ghSet.status !== 0) {
  fail(`Failed to set GitHub Actions secret CLOUDFLARE_ANALYTICS_TOKEN: ${(ghSet.stderr || "").slice(0, 300)}`);
}
value = "";
console.log(`Updated GitHub Actions secret CLOUDFLARE_ANALYTICS_TOKEN on ${REPO}.`);
console.log("Rotation complete.");
