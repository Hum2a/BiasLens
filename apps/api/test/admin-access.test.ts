import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { matchTotp, totpCode, totpStep } from "../src/admin-mfa";
import { makeApiKeyRecord } from "../src/auth";
import { D1Store } from "../src/d1";
import { createSandbox } from "../src/sandbox";

/** RFC 6238's test secret, "12345678901234567890", in base32. */
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

async function setup(env: Record<string, string> = {}) {
  let at = new Date("2026-12-28T12:30:00Z");
  const box = await createSandbox({ now: () => at, env });
  const { record, plaintext } = await makeApiKeyRecord({ agent: "moderator", scopes: ["moderate"] });
  await box.store.saveApiKey(record);
  const wait = (minutes: number) => (at = new Date(at.getTime() + minutes * 60_000));
  const code = (secret: string) => totpCode(secret, totpStep(at));
  /** Sets up the authenticator app for a key and returns its secret and first session. */
  const enrol = async (key: string) => {
    const { secret } = (await box.req("POST", "/api/v1/admin/mfa/enrol", { key })).json;
    const { session } = (await box.req("POST", "/api/v1/admin/session", { key, body: { code: await code(secret) } })).json;
    return { secret, session };
  };
  return { ...box, moderator: plaintext!, moderatorId: record.id, wait, code, enrol };
}
const as = (session: string) => ({ "X-BiasLens-Session": session });

describe("admin access (PRJ-6201)", () => {
  it("makes the codes the standard says, and each works once", async () => {
    for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [20000000000, "353130"]] as const) expect(await totpCode(RFC_SECRET, Math.floor(seconds / 30))).toBe(code);
    const now = new Date(1234567890_000);
    const step = totpStep(now);
    expect(await matchTotp(RFC_SECRET, "005 924", now, 0)).toBe(step);
    expect(await matchTotp(RFC_SECRET, "005924", now, step)).toBeNull();
    expect(await matchTotp(RFC_SECRET, "005924", new Date(now.getTime() + 120_000), 0)).toBeNull();
    for (const bad of ["", "5924", "abcdef", "0059241"]) expect(await matchTotp(RFC_SECRET, bad, now, 0)).toBeNull();
  });

  it("lets a moderator review and nothing else", async () => {
    const { req, moderator, keys } = await setup();
    for (const path of ["/api/v1/admin/review/inbox", "/api/v1/admin/reports", "/api/v1/admin/outlet-appeals", "/api/v1/admin/overrides", "/api/v1/admin/clusters/doubtful"]) expect([path, (await req("GET", path, { key: moderator })).status]).toEqual([path, 200]);
    for (const [method, path] of [["GET", "/api/v1/admin/keys"], ["POST", "/api/v1/admin/keys"], ["POST", "/api/v1/admin/kill"], ["GET", "/api/v1/admin/dsar"], ["POST", "/api/v1/admin/sources/bbc/quarantine"], ["GET", "/api/v1/admin/access"], ["POST", "/api/v1/admin/ingest"], ["GET", "/api/v1/admin/audit"]] as const) expect([path, (await req(method, path, { key: moderator, body: method === "POST" ? {} : undefined })).status]).toEqual([path, 403]);
    expect((await req("GET", "/api/v1/admin/review/inbox", { key: keys.agent })).status).toBe(403);
  });

  it("asks for a session once a key is set up, everywhere", async () => {
    const { req, keys, enrol, wait } = await setup();
    expect((await req("GET", "/api/v1/admin/keys", { key: keys.admin })).status).toBe(200);
    const { session } = await enrol(keys.admin);
    const without = await req("GET", "/api/v1/admin/keys", { key: keys.admin });
    expect([without.status, without.json.code]).toEqual([401, "SECOND_STEP_REQUIRED"]);
    expect((await req("POST", "/api/v1/admin/ingest", { key: keys.admin, body: {} })).json.code).toBe("SECOND_STEP_REQUIRED");
    // Reading as an agent still works without it.
    expect((await req("GET", "/api/v1/me", { key: keys.admin })).json.scopes).toEqual(["stories:read"]);
    expect((await req("GET", "/api/v1/admin/keys", { key: keys.admin, headers: as(session) })).status).toBe(200);
    for (const bad of [`${session}0`, session.replace(/^\d/, "9"), "x", "."]) expect((await req("GET", "/api/v1/admin/keys", { key: keys.admin, headers: as(bad) })).status).toBe(401);
    wait(61);
    expect((await req("GET", "/api/v1/admin/keys", { key: keys.admin, headers: as(session) })).status).toBe(401);
  });

  it("does not accept a used code, another key's session, or a second setup", async () => {
    const { req, keys, moderator, enrol, code } = await setup();
    const { secret, session } = await enrol(keys.admin);
    expect((await req("POST", "/api/v1/admin/session", { key: keys.admin, body: { code: await code(secret) } })).json.code).toBe("WRONG_CODE");
    await enrol(moderator);
    expect((await req("GET", "/api/v1/admin/reports", { key: moderator, headers: as(session) })).status).toBe(401);
    expect((await req("POST", "/api/v1/admin/mfa/enrol", { key: keys.admin })).status).toBe(409);
    expect((await req("POST", "/api/v1/admin/mfa/enrol", { key: keys.agent })).status).toBe(403);
  });

  it("holds back every privileged key when it is required", async () => {
    const { req, keys, enrol } = await setup({ ADMIN_MFA: "required" });
    const r = await req("GET", "/api/v1/admin/keys", { key: keys.admin });
    expect([r.status, r.json.code]).toEqual([401, "SECOND_STEP_REQUIRED"]);
    const { session } = await enrol(keys.admin);
    expect((await req("GET", "/api/v1/admin/keys", { key: keys.admin, headers: as(session) })).status).toBe(200);
    expect((await req("GET", "/api/v1/claims/mine", { key: keys.agent })).status).toBe(200);
  });

  it("lets another admin reset a lost phone, but nobody their own", async () => {
    const { req, keys, moderator, moderatorId, enrol } = await setup();
    const { session } = await enrol(keys.admin);
    const old = await enrol(moderator);
    const adminId = (await req("GET", "/api/v1/me", { key: keys.admin })).json.keyId;
    expect((await req("DELETE", `/api/v1/admin/mfa/${adminId}`, { key: keys.admin, headers: as(session) })).json.code).toBe("NEEDS_ANOTHER_ADMIN");
    expect((await req("DELETE", `/api/v1/admin/mfa/${moderatorId}`, { key: keys.admin, headers: as(session) })).status).toBe(200);
    const fresh = await enrol(moderator);
    expect((await req("GET", "/api/v1/admin/reports", { key: moderator, headers: as(old.session) })).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/reports", { key: moderator, headers: as(fresh.session) })).status).toBe(200);
  });

  it("lists who has access, what to question, and when it was last reviewed", async () => {
    const { req, keys, enrol, wait, store } = await setup();
    const { session } = await enrol(keys.admin);
    const get = async () => (await req("GET", "/api/v1/admin/access", { key: keys.admin, headers: as(session) })).json;
    const before = await get();
    expect(before).toMatchObject({ overdue: true, lastReview: null });
    expect(before.keys.map((k: { agent: string }) => k.agent).sort()).toEqual(["moderator", "opencode"]);
    expect(before.keys.find((k: { agent: string }) => k.agent === "moderator").questions).toEqual(["No second step", "Never expires", "Not used in the last 30 days"]);
    expect(before.keys.find((k: { agent: string }) => k.agent === "opencode").secondStep).toBe(true);
    expect(JSON.stringify(before)).not.toMatch(/"hash"|"secret":/);
    expect((await req("POST", "/api/v1/admin/access/reviewed", { key: keys.admin, headers: as(session), body: { note: "ok" } })).status).toBe(201);
    expect(await get()).toMatchObject({ overdue: false, lastReview: { by: "opencode" } });
    wait(1);
    const actions = (await store.listAuditEvents(500)).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["mfa.enrol", "mfa.confirmed", "access.reviewed"]));
    expect(JSON.stringify(await store.listAuditEvents(500))).not.toContain((await store.listAdminMfa())[0]!.secret);
  });

  it("stores the setup and refuses to rewrite audit records in the real database", async () => {
    const db = new DatabaseSync(":memory:");
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
    const d1 = {
      prepare: (sql: string) => {
        const st = (args: unknown[]): any => ({
          bind: (...a: unknown[]) => st(a),
          first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
          all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
          run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
        });
        return st([]);
      },
    };
    const store = new D1Store(d1 as never);
    await store.saveAdminMfa({ keyId: "k", secret: RFC_SECRET, createdAt: "2026-12-28T12:00:00.000Z", confirmedAt: null, lastStep: 0 });
    expect(await store.useAdminMfaStep("k", 5, "2026-12-28T12:01:00.000Z")).toBe(true);
    expect(await store.useAdminMfaStep("k", 5, "2026-12-28T12:02:00.000Z")).toBe(false);
    expect(await store.getAdminMfa("k")).toEqual({ keyId: "k", secret: RFC_SECRET, createdAt: "2026-12-28T12:00:00.000Z", confirmedAt: "2026-12-28T12:01:00.000Z", lastStep: 5 });
    expect(await store.deleteAdminMfa("k")).toBe(true);
    expect(await store.listAdminMfa()).toEqual([]);

    await store.addAuditEvent({ ts: "2026-12-28T12:00:00.000Z", actor: "someone", actorProfile: null, action: "label.override", targetType: "story", targetId: "st_1", meta: { reason: "x" } });
    for (const change of ["actor = 'other'", "action = 'x'", "meta_json = '{}'", "ts = '2020-01-01'", "target_id = 'st_2'"]) expect(() => db.exec(`UPDATE audit_events SET ${change}`)).toThrow(/cannot be changed/);
    db.exec("UPDATE audit_events SET actor = 'erased_subject', actor_profile_json = NULL WHERE actor = 'someone'");
    expect((db.prepare("SELECT actor FROM audit_events").get() as { actor: string }).actor).toBe("erased_subject");
  });
});
