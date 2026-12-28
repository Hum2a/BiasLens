#!/usr/bin/env node
// Rotate the scoped Cloudflare deploy token used by .github/workflows/deploy.yml
// and update it everywhere it is used (GitHub Actions secret CLOUDFLARE_API_TOKEN on Hum2a/BiasLens).
//
// Usage:
//   CLOUDFLARE_ADMIN_API_TOKEN=<account token with "Account API Tokens Write"> npm run rotate:cloudflare-deploy-token
//   npm run rotate:cloudflare-deploy-token -- --dry-run   (checks access only, changes nothing)
//
// The token value is never printed, logged, or written to disk. It is piped straight into `gh secret set`.
// Requires: Node 20+, GitHub CLI (`gh`) authenticated with admin access to Hum2a/BiasLens (or GH_TOKEN set).

import { spawnSync } from "node:child_process";

const ACCOUNT_ID = "e6d408ebc85e159e6e22ee963641d342";
const TOKEN_NAME = "biaslens-github-deploy"; // scoped: Workers Scripts Write, D1 Write, Workers R2 Storage Write
const REPO = "Hum2a/BiasLens";
const SECRET_NAME = "CLOUDFLARE_API_TOKEN";
const API = "https://api.cloudflare.com/client/v4";

const dryRun = process.argv.includes("--dry-run");
const admin = process.env.CLOUDFLARE_ADMIN_API_TOKEN;

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

if (!admin) {
  fail("Set CLOUDFLARE_ADMIN_API_TOKEN to a Cloudflare account token with Account API Tokens Write on this account.");
}

async function cf(method, path) {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${admin}` } });
  let body = null;
  try { body = await r.json(); } catch { /* ignore */ }
  return { status: r.status, body };
}

function gh(args, input) {
  return spawnSync("gh", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
}

// 1. Locate the deploy token by name (metadata only).
const list = await cf("GET", `/accounts/${ACCOUNT_ID}/tokens?per_page=100`);
if (!list.body?.success) {
  fail(`Could not list account tokens (HTTP ${list.status}): ${JSON.stringify(list.body?.errors ?? [])}`);
}
const matches = (list.body.result ?? []).filter((t) => t.name === TOKEN_NAME);
if (matches.length !== 1) fail(`Expected exactly one account token named "${TOKEN_NAME}", found ${matches.length}.`);
const tokenId = matches[0].id;
console.log(`Found Cloudflare token "${TOKEN_NAME}" (id ${tokenId}, status ${matches[0].status}).`);

// 2. Check gh can manage this repo's secrets.
const probe = gh(["secret", "list", "-R", REPO]);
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

// 4. Push the new value to the GitHub secret via stdin, with retries.
let ok = false;
for (let attempt = 1; attempt <= 5 && !ok; attempt++) {
  const set = gh(["secret", "set", SECRET_NAME, "-R", REPO], value);
  ok = set.status === 0;
  if (!ok) {
    console.error(`Attempt ${attempt}: gh secret set failed: ${(set.stderr || "").trim()}`);
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
}
value = null;
rolled.body.result = null;

if (!ok) {
  fail(`The token was rolled but ${SECRET_NAME} on ${REPO} was NOT updated. Deploys will fail until it is. Re-run this command.`);
}
console.log(`Updated GitHub Actions secret ${SECRET_NAME} on ${REPO}.`);

// 5. Keep the account id secret in sync too (not sensitive, but the workflow needs it).
const acct = gh(["secret", "set", "CLOUDFLARE_ACCOUNT_ID", "-R", REPO], ACCOUNT_ID);
if (acct.status !== 0) fail(`Could not refresh CLOUDFLARE_ACCOUNT_ID: ${(acct.stderr || "").trim()}`);
console.log(`Refreshed GitHub Actions secret CLOUDFLARE_ACCOUNT_ID on ${REPO}.`);
console.log("Done. Trigger \"Deploy to Cloudflare\" on master to confirm the new token works.");
