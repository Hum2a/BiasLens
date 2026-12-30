#!/usr/bin/env node
/**
 * Checks today's account-wide Cloudflare D1 usage before running remote migrations,
 * seeds, or maintenance scripts that write to D1.
 *
 * Fails closed if analytics cannot be queried (unless --allow-missing-token is passed
 * for local-only dry runs).
 *
 * Usage:
 *   node scripts/check-d1-budget.mjs [--env production|staging|preview]
 *     [--budget-writes 50000] [--account-budget-writes 50000] [--budget-reads 2500000]
 *     [--estimated-writes 0] [--db-id <uuid>] [--force-allow-burst]
 */
const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "e6d408ebc85e159e6e22ee963641d342";
const TOKEN = process.env.CLOUDFLARE_ANALYTICS_TOKEN || process.env.CLOUDFLARE_API_TOKEN;

const DB_IDS = {
  production: "27d52a71-621c-4486-87db-963229329ecd",
  staging: "54e46e7a-91f9-4517-8ecf-964b4e57118e",
  preview: "f42e5e10-c553-47d6-b94e-6eba05487fd9",
};

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const envName = arg("--env", "production");
const dbId = arg("--db-id", DB_IDS[envName] || "");
const defaultEnvWrites = envName === "production" ? 50_000 : 5_000;
const envBudgetWrites = Number(arg("--budget-writes", String(defaultEnvWrites)));
const accountBudgetWrites = Number(arg("--account-budget-writes", "50000"));
const accountBudgetReads = Number(arg("--budget-reads", "2500000"));
const estimatedWrites = Number(arg("--estimated-writes", "0"));
const forceAllow = process.argv.includes("--force-allow-burst");

if (!TOKEN) {
  console.error("ERROR: CLOUDFLARE_ANALYTICS_TOKEN or CLOUDFLARE_API_TOKEN is required to check D1 budget (fail-safe).");
  process.exit(1);
}

const day = new Date().toISOString().slice(0, 10);
const nextDay = new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);

const query = `query($accountTag: string!, $start: Time!, $end: Time!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      d1AnalyticsAdaptiveGroups(limit: 500, filter: { datetimeHour_geq: $start, datetimeHour_lt: $end }) {
        dimensions { databaseId }
        sum { rowsRead rowsWritten }
      }
    }
  }
}`;

const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
  method: "POST",
  headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
  body: JSON.stringify({ query, variables: { accountTag: ACCOUNT_ID, start: `${day}T00:00:00Z`, end: `${nextDay}T00:00:00Z` } }),
});

if (!res.ok) {
  console.error(`ERROR: Cloudflare GraphQL returned HTTP ${res.status} (fail-safe).`);
  process.exit(1);
}
const body = await res.json();
if (body.errors?.length) {
  console.error(`ERROR: Cloudflare GraphQL error (fail-safe): ${body.errors.map((e) => e.message).join("; ")}`);
  process.exit(1);
}

const groups = body.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups ?? [];
let accountWrites = 0;
let accountReads = 0;
let envWrites = 0;
for (const g of groups) {
  const rw = Number(g.sum?.rowsWritten ?? 0);
  const rr = Number(g.sum?.rowsRead ?? 0);
  accountWrites += rw;
  accountReads += rr;
  if (dbId && g.dimensions?.databaseId === dbId) envWrites += rw;
}

const reasons = [];
if (accountWrites + estimatedWrites >= accountBudgetWrites) {
  reasons.push(`account-wide D1 writes ${accountWrites} (+est ${estimatedWrites}) >= budget ${accountBudgetWrites}`);
}
if (accountReads >= accountBudgetReads) {
  reasons.push(`account-wide D1 reads ${accountReads} >= budget ${accountBudgetReads}`);
}
if (envName !== "production" && envWrites + estimatedWrites >= envBudgetWrites) {
  reasons.push(`${envName} D1 writes ${envWrites} (+est ${estimatedWrites}) >= env cap ${envBudgetWrites}`);
}

console.log(JSON.stringify({
  day,
  env: envName,
  accountWrites,
  accountReads,
  envWrites,
  estimatedWrites,
  budgets: { accountBudgetWrites, accountBudgetReads, envBudgetWrites },
  ok: reasons.length === 0,
  reasons,
}));

if (reasons.length > 0) {
  if (forceAllow) {
    console.warn(`WARN: D1 budget exceeded (${reasons.join("; ")}), proceeding due to --force-allow-burst.`);
    process.exit(0);
  }
  console.error(`BLOCKED: D1 budget exceeded: ${reasons.join("; ")}`);
  process.exit(1);
}
