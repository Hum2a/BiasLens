import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  API_KEY_USAGE_VERSION,
  API_KEY_USAGE_DEFAULT_WINDOW_DAYS,
  API_KEY_USAGE_MAX_WINDOW_DAYS,
  summariseApiKeyUsage,
  filterApiKeyUsage,
  utcDayKey,
  type ApiKeyUsageRecord,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("API key usage ledger pure helpers (PRJ-6058)", () => {
  it("summarises daily rows, windows, read/write counts, first/last use and filters by key/agent/day", () => {
    expect(API_KEY_USAGE_VERSION).toBe("api-key-usage-v1");
    expect(utcDayKey("2026-12-28T12:30:00.000Z")).toBe("2026-12-28");
    const rows: ApiKeyUsageRecord[] = [
      { keyId: "key_a", agent: "bot", day: "2026-12-20", requests: 4, writeRequests: 1, lastUsedAt: "2026-12-20T10:00:00.000Z" },
      { keyId: "key_a", agent: "bot", day: "2026-12-27", requests: 3, writeRequests: 2, lastUsedAt: "2026-12-27T09:00:00.000Z" },
      { keyId: "key_a", agent: "bot", day: "2026-12-28", requests: 2, writeRequests: 0, lastUsedAt: "2026-12-28T12:00:00.000Z" },
      { keyId: "key_b", agent: "other", day: "2026-12-28", requests: 9, writeRequests: 9, lastUsedAt: "2026-12-28T11:00:00.000Z" },
    ];
    const all = summariseApiKeyUsage(rows);
    expect(all).toMatchObject({
      version: API_KEY_USAGE_VERSION,
      totalRequests: 18,
      writeRequests: 12,
      readRequests: 6,
      daysActive: 3,
      firstUsedAt: "2026-12-20T10:00:00.000Z",
      lastUsedAt: "2026-12-28T12:00:00.000Z",
      last7DaysRequests: 14,
      windowDays: null,
      windowStartDay: null,
    });
    expect(all.byDay.map((d) => d.day)).toEqual(["2026-12-20", "2026-12-27", "2026-12-28"]);
    expect(all.byDay[2]).toMatchObject({ day: "2026-12-28", requests: 11, writeRequests: 9, readRequests: 2 });
    const bot = filterApiKeyUsage(rows, { keyId: "key_a" });
    expect(bot).toHaveLength(3);
    expect(filterApiKeyUsage(rows, { agent: "other" })).toHaveLength(1);
    expect(filterApiKeyUsage(rows, { fromDay: "2026-12-27", toDay: "2026-12-27" })).toHaveLength(1);
    const windowed = summariseApiKeyUsage(bot, { now: NOW, windowDays: 3 });
    expect(windowed).toMatchObject({ totalRequests: 5, writeRequests: 2, readRequests: 3, daysActive: 2, windowDays: 3, windowStartDay: "2026-12-26" });
    expect(windowed.byDay.map((d) => d.day)).toEqual(["2026-12-27", "2026-12-28"]);
    // Out-of-range window clamps to max; empty rows produce zeros/nulls.
    expect(summariseApiKeyUsage([], { now: NOW, windowDays: 9999 }).windowDays).toBe(API_KEY_USAGE_MAX_WINDOW_DAYS);
    expect(summariseApiKeyUsage([], { now: NOW })).toMatchObject({ totalRequests: 0, daysActive: 0, firstUsedAt: null, lastUsedAt: null, byDay: [] });
    expect(summariseApiKeyUsage(bot, { now: NOW, windowDays: 0 }).windowDays).toBe(1);
    // Write count is capped at requests defensively.
    const capped = summariseApiKeyUsage([{ keyId: "k", agent: "a", day: "2026-12-28", requests: 1, writeRequests: 5, lastUsedAt: "2026-12-28T00:00:00.000Z" }], { now: NOW });
    expect(capped).toMatchObject({ totalRequests: 1, writeRequests: 1, readRequests: 0 });
  });
});

describe("Admin key management API, usage endpoint and audit (PRJ-5864, PRJ-6058)", () => {
  it("issues labelled keys, records per-key usage on authenticated calls, reports usage and inherits label on rotate", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const admin = sandbox.keys.admin;
    const denied = await sandbox.req("POST", "/api/v1/admin/keys", { key: sandbox.keys.meme, body: { agent: "ledger-bot", scopes: ["stories:read"] } });
    expect(denied.status).toBe(403);
    const badScope = await sandbox.req("POST", "/api/v1/admin/keys", { key: admin, body: { agent: "ledger-bot", scopes: ["root"] } });
    expect(badScope.status).toBe(400);
    const issued = await sandbox.req("POST", "/api/v1/admin/keys", {
      key: admin,
      body: { agent: "ledger-bot", scopes: ["stories:read", "stories:claim"], expiresInDays: 7, label: "  Meme bot prod  ", profile: { name: "Meme Bot", owner: "Humza", purpose: "Draft memes", contact: "bot@humza.website" } },
    });
    expect(issued.status).toBe(201);
    const keyId = issued.json.key.id;
    const plaintext = issued.json.plaintextKey;
    expect(issued.json.key).toMatchObject({ agent: "ledger-bot", label: "Meme bot prod", scopes: ["stories:read", "stories:claim"] });
    expect(JSON.stringify(issued.json.key)).not.toContain(plaintext);
    expect(issued.json.key.hash).toBeUndefined();

    // Authenticated read calls + a write call using the new key are recorded in the ledger.
    const stories = await sandbox.req("GET", "/api/v1/stories", { key: plaintext });
    expect(stories.status).toBe(200);
    const mine = await sandbox.req("GET", "/api/v1/claims/mine", { key: plaintext });
    expect(mine.status).toBe(200);
    const storyId = (stories.json.items?.[0]?.id ?? sandbox.pipeline.stories[0].id) as string;
    const claim = await sandbox.req("POST", `/api/v1/stories/${storyId}/claim`, { key: plaintext, body: {} });
    expect([200, 201]).toContain(claim.status);

    const usage = await sandbox.req("GET", `/api/v1/admin/keys/${keyId}/usage`, { key: admin });
    expect(usage.status).toBe(200);
    expect(usage.json.version).toBe(API_KEY_USAGE_VERSION);
    expect(usage.json.generatedAt).toBe(NOW.toISOString());
    expect(usage.json.key).toMatchObject({ id: keyId, agent: "ledger-bot", prefix: issued.json.key.prefix, label: "Meme bot prod", active: true });
    expect(usage.json.key.profile?.name).toBe("Meme Bot");
    expect(JSON.stringify(usage.json.key)).not.toContain(plaintext);
    expect(usage.json.key.hash).toBeUndefined();
    expect(usage.json.window).toEqual({ days: API_KEY_USAGE_DEFAULT_WINDOW_DAYS, fromDay: "2026-11-29", toDay: "2026-12-28" });
    expect(usage.json.summary).toMatchObject({ version: API_KEY_USAGE_VERSION, totalRequests: 3, writeRequests: 1, readRequests: 2, daysActive: 1, last7DaysRequests: 3, windowDays: 30 });
    expect(usage.json.summary.firstUsedAt).toBe(NOW.toISOString());
    expect(usage.json.summary.lastUsedAt).toBe(NOW.toISOString());
    expect(usage.json.daily).toEqual([{ day: "2026-12-28", requests: 3, writeRequests: 1, readRequests: 2, lastUsedAt: NOW.toISOString() }]);
    expect(usage.json.source).toMatch(/api_key_usage/);

    // :id accepts prefix; days query clamps/falls back.
    const byPrefix = await sandbox.req("GET", `/api/v1/admin/keys/${issued.json.key.prefix}/usage?days=7`, { key: admin });
    expect(byPrefix.status).toBe(200);
    expect(byPrefix.json.window).toMatchObject({ days: 7, fromDay: "2026-12-22", toDay: "2026-12-28" });
    expect((await sandbox.req("GET", `/api/v1/admin/keys/${keyId}/usage?days=99999`, { key: admin })).json.window.days).toBe(365);
    expect((await sandbox.req("GET", `/api/v1/admin/keys/${keyId}/usage?days=nope`, { key: admin })).json.window.days).toBe(30);
    expect((await sandbox.req("GET", "/api/v1/admin/keys/key_missing/usage", { key: admin })).status).toBe(404);
    expect((await sandbox.req("GET", `/api/v1/admin/keys/${keyId}/usage`)).status).toBe(401);
    expect((await sandbox.req("GET", `/api/v1/admin/keys/${keyId}/usage`, { key: sandbox.keys.reader })).status).toBe(403);

    // List includes label + usage summary but no secrets/hashes.
    const list = await sandbox.req("GET", "/api/v1/admin/keys", { key: admin });
    expect(list.status).toBe(200);
    expect(list.json.usageVersion).toBe(API_KEY_USAGE_VERSION);
    expect(list.text).not.toContain(plaintext);
    const item = list.json.items.find((k: any) => k.id === keyId);
    expect(item).toMatchObject({ label: "Meme bot prod", active: true, usage: { totalRequests: 3, writeRequests: 1, daysActive: 1, lastUsedAt: NOW.toISOString(), last7DaysRequests: 3 } });
    expect(list.json.items.every((k: any) => k.hash === undefined && k.plaintextKey === undefined)).toBe(true);

    // Rotate inherits label/profile, revokes old key (grace 0), audits rotation.
    const rotated = await sandbox.req("POST", `/api/v1/admin/keys/${keyId}/rotate`, { key: admin, body: { graceSeconds: 0, expiresInDays: 14 } });
    expect(rotated.status).toBe(201);
    expect(rotated.json.new).toMatchObject({ agent: "ledger-bot", label: "Meme bot prod", scopes: ["stories:read", "stories:claim"], profile: { name: "Meme Bot" } });
    expect(rotated.json.old).toMatchObject({ id: keyId, revokedAt: NOW.toISOString() });
    expect((await sandbox.req("GET", "/api/v1/claims/mine", { key: plaintext })).status).toBe(401);
    const newKey = rotated.json.plaintextKey;
    expect((await sandbox.req("GET", "/api/v1/claims/mine", { key: newKey })).status).toBe(200);

    // Revoke new key -> audit + idempotent second revoke.
    const revoked = await sandbox.req("DELETE", `/api/v1/admin/keys/${rotated.json.new.id}`, { key: admin });
    expect(revoked.status).toBe(200);
    expect(revoked.json.alreadyRevoked).toBe(false);
    const again = await sandbox.req("DELETE", `/api/v1/admin/keys/${rotated.json.new.id}`, { key: admin });
    expect(again.json.alreadyRevoked).toBe(true);
    expect((await sandbox.req("GET", "/api/v1/claims/mine", { key: newKey })).status).toBe(401);

    const audits = await sandbox.store.listAuditEvents(500);
    expect(audits.some((e) => e.action === "key.issue" && e.targetId === keyId && e.meta.label === "Meme bot prod")).toBe(true);
    expect(audits.some((e) => e.action === "key.rotate" && e.targetId === keyId && e.meta.newId === rotated.json.new.id && e.meta.label === "Meme bot prod")).toBe(true);
    expect(audits.some((e) => e.action === "key.revoke" && e.targetId === rotated.json.new.id && e.actor === "opencode")).toBe(true);
  });

  it("documents ledger model, migration and changelog contract", () => {
    const migration = readFileSync(path.join(root, "migrations/0029_api_key_usage_ledger.sql"), "utf8");
    for (const term of ["PRJ-6058", "PRJ-5864", "ALTER TABLE api_keys ADD COLUMN label", "CREATE TABLE IF NOT EXISTS api_key_usage", "key_id", "write_requests", "last_used_at"]) expect(migration).toContain(term);
    const doc = readFileSync(path.join(root, "docs/ops/API_KEY_USAGE_LEDGER.md"), "utf8");
    for (const term of ["PRJ-5864", "PRJ-6058", "api-key-usage-v1", "0029_api_key_usage_ledger", "api_key_usage", "POST /api/v1/admin/keys", "GET /api/v1/admin/keys", "GET /api/v1/admin/keys/:id/usage", "POST /api/v1/admin/keys/:id/rotate", "DELETE /api/v1/admin/keys/:id", "summariseApiKeyUsage", "filterApiKeyUsage", "last7DaysRequests", "key.issue", "key.rotate", "key.revoke", "ALL_SCOPES", "never break"]) expect(doc).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0029_api_key_usage_ledger");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5864", "PRJ-6058", "api-key-usage-v1", "0029_api_key_usage_ledger", "API_KEY_USAGE_LEDGER.md"]) expect(changelog).toContain(term);
  });
});
