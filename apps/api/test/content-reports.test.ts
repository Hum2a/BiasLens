import { describe, expect, it } from "vitest";
import { makeApiKeyRecord } from "../src/auth";
import { createSandbox, SANDBOX_DEMO_KEYS } from "../src/sandbox";
import { REPORT_DAILY_LIMIT } from "@biaslens/shared";

const SECOND = ["bl_live", "snd9", "sandbox", "second", "0009"].join("_");

async function setup() {
  let now = new Date("2026-12-28T12:30:00.000Z");
  const { app, store } = await createSandbox({ now: () => now });
  await store.saveApiKey((await makeApiKeyRecord({ agent: "second-reviewer", scopes: ["admin"], key: SECOND })).record);
  const call = async (method: string, path: string, body?: unknown, key?: string) => {
    const res = await app.request(path, { method, headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, headers: res.headers, body: (await res.json()) as any };
  };
  const storyId = (await call("GET", "/api/v1/feed")).body.items[0].storyId as string;
  return { store, call, storyId, later: (hours: number) => (now = new Date(now.getTime() + hours * 3_600_000)) };
}

describe("reader reports (PRJ-6183)", () => {
  it("runs from report to decision to an appeal decided by someone else", async () => {
    const { call, storyId, later } = await setup();
    const sent = await call("POST", "/api/v1/reports", { storyId, reason: "wrong_lean", note: "The outlet is quoted, not agreed with." });
    expect(sent.status).toBe(201);
    expect(sent.headers.get("cache-control")).toBe("no-store");
    const id = sent.body.report.reportId as string;
    expect(id).toMatch(/^rpt_[0-9a-f]{32}$/);

    later(5);
    const decide = `/api/v1/admin/reports/${id}/decide`;
    expect((await call("POST", decide, { outcome: "rejected" }, SANDBOX_DEMO_KEYS.admin)).status).toBe(400);
    expect((await call("POST", decide, { outcome: "rejected", reasonCode: "no_error_found" }, SANDBOX_DEMO_KEYS.admin)).status).toBe(200);
    const outcome = (await call("GET", `/api/v1/reports/${id}`)).body.report;
    expect(outcome).toMatchObject({ status: "decided", canAppeal: true, decision: { outcome: "rejected", reason: "We checked and found no error" } });
    expect(JSON.stringify(outcome)).not.toContain("opencode");

    expect((await call("POST", `/api/v1/reports/${id}/appeal`, { statement: "Please read the second paragraph again." })).body.report.status).toBe("appealed");
    const same = await call("POST", decide, { outcome: "upheld", reasonCode: "confirmed_error" }, SANDBOX_DEMO_KEYS.admin);
    expect([same.status, same.body.code]).toEqual([409, "SAME_REVIEWER"]);
    expect((await call("POST", decide, { outcome: "upheld", reasonCode: "confirmed_error" }, SECOND)).status).toBe(200);
    expect((await call("POST", `/api/v1/reports/${id}/appeal`, { statement: "One more time please, thank you." })).status).toBe(409);
    expect((await call("GET", "/api/v1/admin/reports", undefined, SECOND)).body.stats).toMatchObject({ received: 1, decided: 1, medianHoursToDecision: 5, meetsTarget: true, appeals: 1, appealsOverturned: 1, awaitingDecision: 0 });
  });

  it("puts the most urgent report first and marks late ones", async () => {
    const { call, storyId, later } = await setup();
    const first = (await call("POST", "/api/v1/reports", { storyId, reason: "harmful" })).body.report.reportId;
    later(25);
    await call("POST", "/api/v1/reports", { storyId, reason: "other" });
    const queue = (await call("GET", "/api/v1/admin/reports", undefined, SANDBOX_DEMO_KEYS.admin)).body;
    expect(queue.items.map((i: any) => i.overdue)).toEqual([true, false]);
    expect(queue.items[0].reportId).toBe(first);
    expect(queue.stats.overdue).toBe(1);
  });

  it("rejects bad input, unknown stories, outsiders and floods", async () => {
    const { call, storyId, store } = await setup();
    expect((await call("POST", "/api/v1/reports", { storyId, reason: "toString" })).status).toBe(400);
    expect((await call("POST", "/api/v1/reports", { storyId, reason: "other", note: "x".repeat(501) })).status).toBe(400);
    expect((await call("POST", "/api/v1/reports", { storyId: "st_missing", reason: "other" })).status).toBe(404);
    expect((await call("GET", "/api/v1/reports/rpt_guess")).status).toBe(404);
    expect((await call("GET", "/api/v1/admin/reports")).status).toBe(401);
    expect((await call("GET", "/api/v1/admin/reports", undefined, SANDBOX_DEMO_KEYS.agent)).status).toBe(403);
    const { reportId } = (await call("POST", "/api/v1/reports", { storyId, reason: "other" })).body.report;
    const rec = (await store.getContentReport(reportId))!;
    for (let i = 1; i < REPORT_DAILY_LIMIT; i++) await store.saveContentReport({ ...rec, reportId: `rpt_${i}` });
    expect((await call("POST", "/api/v1/reports", { storyId, reason: "other" })).status).toBe(429);
  });

  it("publishes totals without report text", async () => {
    const { call, storyId } = await setup();
    await call("POST", "/api/v1/reports", { storyId, reason: "other", note: "private words" });
    const path = "/api/v1/moderation/report";
    const res = await call("GET", path);
    expect(res.status).toBe(200);
    expect(res.body.readerReports.received).toBe(1);
    expect(JSON.stringify(res.body)).not.toContain("private words");
  });
});
