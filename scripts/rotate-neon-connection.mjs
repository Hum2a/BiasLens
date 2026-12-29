#!/usr/bin/env node
// Rotate the Neon database password used by BiasLens ingestion and update it everywhere it is used:
//   1. Hyperdrive config "biaslens-neon" (binding HYPERDRIVE in apps/api/wrangler.toml) - the only runtime copy
//   2. Worker secret NEON_DATABASE_URL on Worker "biaslens", only if that secret exists (optional fallback)
//   3. GitHub Actions secret NEON_DATABASE_URL on Hum2a/BiasLens, only if that secret exists (not used today)
//
// Usage:
//   NEON_API_KEY=<neon api key> CLOUDFLARE_API_TOKEN=<token with Hyperdrive edit + Workers Scripts edit> npm run rotate:neon-connection
//   npm run rotate:neon-connection -- --dry-run
//
// The connection string / password is never printed, logged or written to disk.

import { spawnSync } from "node:child_process";

const NEON_PROJECT_ID = "autumn-poetry-19145247";
const NEON_ROLE = "neondb_owner";
const NEON_DB = "neondb";
const ACCOUNT_ID = "e6d408ebc85e159e6e22ee963641d342";
const HYPERDRIVE_ID = "b5874ba5086d40bcbd363675dcc816df";
const WORKER = "biaslens";
const REPO = "Hum2a/BiasLens";
const dryRun = process.argv.includes("--dry-run");

function fail(msg) { console.error(`ERROR: ${msg}`); process.exit(1); }
const neonKey = process.env.NEON_API_KEY;
const cfToken = process.env.CLOUDFLARE_API_TOKEN;
if (!neonKey) fail("Set NEON_API_KEY (Neon API key with access to project " + NEON_PROJECT_ID + ").");
if (!cfToken) fail("Set CLOUDFLARE_API_TOKEN (Hyperdrive edit permission).");

async function neon(method, path, body) {
  const r = await fetch("https://console.neon.tech/api/v2" + path, { method, headers: { Authorization: `Bearer ${neonKey}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) fail(`Neon API ${method} ${path} failed with HTTP ${r.status}`);
  return j;
}
async function cf(method, path, body) {
  const r = await fetch("https://api.cloudflare.com/client/v4" + path, { method, headers: { Authorization: `Bearer ${cfToken}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && j.success !== false, status: r.status, body: j };
}

const branches = await neon("GET", `/projects/${NEON_PROJECT_ID}/branches`);
const branch = branches.branches.find((b) => b.default) ?? branches.branches[0];
const hd = await cf("GET", `/accounts/${ACCOUNT_ID}/hyperdrive/configs/${HYPERDRIVE_ID}`);
if (!hd.ok) fail(`Cannot read Hyperdrive config (HTTP ${hd.status}).`);
const origin = hd.body.result.origin;
console.log(`Hyperdrive ${hd.body.result.name} -> ${origin.host}/${origin.database} (user ${origin.user})`);

const secrets = await cf("GET", `/accounts/${ACCOUNT_ID}/workers/scripts/${WORKER}/secrets`);
const workerHasSecret = secrets.ok && (secrets.body.result ?? []).some((s) => s.name === "NEON_DATABASE_URL");
const ghList = spawnSync("gh", ["secret", "list", "-R", REPO], { encoding: "utf8" });
const ghHasSecret = ghList.status === 0 && /^NEON_DATABASE_URL\b/m.test(ghList.stdout);
console.log(`Worker secret NEON_DATABASE_URL present: ${workerHasSecret}; GitHub secret present: ${ghHasSecret}`);

if (dryRun) { console.log("Dry run: nothing changed."); process.exit(0); }

await neon("POST", `/projects/${NEON_PROJECT_ID}/branches/${branch.id}/roles/${NEON_ROLE}/reset_password`);
const uri = await neon("GET", `/projects/${NEON_PROJECT_ID}/connection_uri?branch_id=${branch.id}&database_name=${NEON_DB}&role_name=${NEON_ROLE}`);
const u = new URL(uri.uri);
const password = decodeURIComponent(u.password);

const upd = await cf("PUT", `/accounts/${ACCOUNT_ID}/hyperdrive/configs/${HYPERDRIVE_ID}`, {
  name: hd.body.result.name,
  origin: { scheme: "postgresql", host: origin.host, port: origin.port ?? 5432, database: origin.database, user: origin.user, password },
  caching: { disabled: true },
});
if (!upd.ok) fail(`Hyperdrive update failed (HTTP ${upd.status}). The Neon password was reset; rerun to update Hyperdrive.`);
console.log("Hyperdrive origin password updated.");

if (workerHasSecret) {
  const direct = `postgresql://${encodeURIComponent(u.username)}:${encodeURIComponent(password)}@${u.hostname.replace("-pooler", "")}/${NEON_DB}?sslmode=require`;
  const w = await cf("PUT", `/accounts/${ACCOUNT_ID}/workers/scripts/${WORKER}/secrets`, { name: "NEON_DATABASE_URL", text: direct, type: "secret_text" });
  if (!w.ok) fail(`Worker secret update failed (HTTP ${w.status}).`);
  console.log("Worker secret NEON_DATABASE_URL updated.");
}
if (ghHasSecret) {
  const g = spawnSync("gh", ["secret", "set", "NEON_DATABASE_URL", "-R", REPO], { input: uri.uri, encoding: "utf8" });
  if (g.status !== 0) fail("GitHub secret update failed.");
  console.log("GitHub secret NEON_DATABASE_URL updated.");
}
console.log("Rotation complete. Trigger an ingestion run (POST /api/v1/admin/ingest) to confirm Neon connectivity.");
