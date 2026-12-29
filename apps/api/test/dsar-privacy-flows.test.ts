import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  PRIVACY_DSAR_VERSION,
  DSAR_TARGET_DAYS,
  DSAR_STATUTORY_DAYS,
  BACKUP_RESIDUAL_DAYS,
  computeDsarDates,
  buildBackupsTimetable,
  computeHandlingDays,
  hashExportBundle,
  summarizeDsarDrill,
} from "@biaslens/shared";
import { createSandbox } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date("2026-12-29T09:00:00.000Z");

describe("Privacy DSAR pure helpers, deadlines and backups timetable (PRJ-6173)", () => {
  it("computes 7-day target/30-day statutory deadlines, handling days, export hash, backups timetable and drill stats", () => {
    expect(PRIVACY_DSAR_VERSION).toBe("dsar-v1");
    const dates = computeDsarDates(NOW.toISOString(), NOW);
    expect(dates.targetDueAt).toBe(new Date(NOW.getTime() + DSAR_TARGET_DAYS * 86_400_000).toISOString());
    expect(dates.statutoryDueAt).toBe(new Date(NOW.getTime() + DSAR_STATUTORY_DAYS * 86_400_000).toISOString());
    expect(dates.overdueTarget).toBe(false);
    expect(computeDsarDates(NOW.toISOString(), new Date(NOW.getTime() + 8 * 86_400_000)).overdueTarget).toBe(true);
    expect(computeHandlingDays(NOW.toISOString(), new Date(NOW.getTime() + 3 * 86_400_000).toISOString())).toBe(3);
    const timetable = buildBackupsTimetable(NOW);
    expect(timetable.version).toBe(PRIVACY_DSAR_VERSION);
    expect(timetable.maxResidualDays).toBe(BACKUP_RESIDUAL_DAYS);
    expect(timetable.maxResidualDays).toBe(30);
    expect(timetable.copies.length).toBeGreaterThanOrEqual(4);
    expect(timetable.copies[0].store).toContain("D1 primary");
    expect(timetable.copies[0].maxResidualDays).toBe(0);
    expect(timetable.restorationRule).toMatch(/erasure/i);
    expect(timetable.policyDoc).toBe("docs/legal/RETENTION_POLICY.md");
    expect(hashExportBundle({ a: 1 })).toBe(hashExportBundle({ a: 1 }));
    expect(hashExportBundle({ a: 1 })).not.toBe(hashExportBundle({ a: 2 }));
    const drill = summarizeDsarDrill([2, 5, 6]);
    expect(drill).toMatchObject({ count: 3, medianDays: 5, maxDays: 6, targetDays: 7, within7DayTarget: true, backupResidualDays: 30, passed: true });
    expect(summarizeDsarDrill([8, 9]).passed).toBe(false);
    expect(summarizeDsarDrill([1, 2, 3, 4]).medianDays).toBe(2.5);
  });
});

describe("DSAR export/erasure admin API through sandbox (PRJ-6173)", () => {
  it("creates DSAR, exports subject data without key secrets, requires backups ack, erases data and audits pseudonymisation", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const adminKey = sandbox.keys.admin;
    const agentKey = sandbox.keys.agent;
    const story = sandbox.pipeline.stories.find((s) => /cat|budget|anime/i.test(s.title))!;
    const claim = await sandbox.req("POST", `/api/v1/stories/${story.id}/claim`, { key: agentKey, body: { intent: "meme" } });
    expect(claim.status).toBe(200);
    const ho = await sandbox.req("POST", "/api/v1/handoff", { key: agentKey, body: { storyId: story.id, claimId: claim.json.claimId, format: "headline-remix", caption: "DSAR handoff caption" } });
    expect(ho.status).toBe(200);
    const fb = await sandbox.req("POST", "/api/v1/feedback", { key: agentKey, body: { storyId: story.id, claimId: claim.json.claimId, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/dsar-1", note: "dsar test feedback" } });
    expect(fb.status).toBe(200);

    expect((await sandbox.req("POST", "/api/v1/admin/dsar", { body: { subjectId: "meme-agent", requestType: "export_and_erasure" } })).status).toBe(401);
    expect((await sandbox.req("POST", "/api/v1/admin/dsar", { key: sandbox.keys.reader, body: { subjectId: "meme-agent", requestType: "export_and_erasure" } })).status).toBe(403);
    expect((await sandbox.req("POST", "/api/v1/admin/dsar", { key: adminKey, body: { subjectId: "meme-agent", requestType: "bad-type" } })).status).toBe(400);
    expect((await sandbox.req("POST", "/api/v1/admin/dsar", { key: adminKey, body: { requestType: "export" } })).status).toBe(400);

    const created = await sandbox.req("POST", "/api/v1/admin/dsar", { key: adminKey, body: { subjectId: "meme-agent", requestType: "export_and_erasure", contact: "owner@example.test" } });
    expect(created.status).toBe(201);
    expect(created.json.version).toBe(PRIVACY_DSAR_VERSION);
    const req = created.json.request;
    expect(req.dsarId).toMatch(/^dsar_/);
    expect(req.status).toBe("received");
    expect(req.requestType).toBe("export_and_erasure");
    expect(req.backupsTimetable.maxResidualDays).toBe(30);
    expect(created.json.deadlines).toMatchObject({ targetDays: 7, statutoryDays: 30, overdueTarget: false });
    const duplicate = await sandbox.req("POST", "/api/v1/admin/dsar", { key: adminKey, body: { subjectId: "meme-agent", requestType: "export_and_erasure" } });
    expect(duplicate.status).toBe(409);

    const list = await sandbox.req("GET", "/api/v1/admin/dsar?subjectId=meme-agent", { key: adminKey });
    expect(list.status).toBe(200);
    expect(list.json.items.some((r: any) => r.dsarId === req.dsarId)).toBe(true);
    expect((await sandbox.req("GET", `/api/v1/admin/dsar/${req.dsarId}`, { key: adminKey })).status).toBe(200);
    expect((await sandbox.req("GET", "/api/v1/admin/dsar/dsar_missing", { key: adminKey })).status).toBe(404);

    const exported = await sandbox.req("GET", `/api/v1/admin/dsar/${req.dsarId}/export`, { key: adminKey });
    expect(exported.status).toBe(200);
    expect(exported.json.version).toBe(PRIVACY_DSAR_VERSION);
    expect(exported.json.exportHash).toBeTruthy();
    expect(exported.json.export.version).toBe("dsar-export-v1");
    expect(exported.json.export.subjectId).toBe("meme-agent");
    const data = exported.json.export.data;
    expect(data.claims.length).toBeGreaterThanOrEqual(1);
    expect(data.feedback.length).toBeGreaterThanOrEqual(1);
    expect(data.apiKeys.length).toBeGreaterThanOrEqual(1);
    expect(data.handoffs.length).toBeGreaterThanOrEqual(1);
    expect(data.apiKeys[0]).toHaveProperty("prefix");
    expect(data.apiKeys[0]).not.toHaveProperty("hash");
    const exportedText = JSON.stringify(exported.json.export);
    expect(exportedText).not.toContain(agentKey);
    expect(exportedText).not.toContain("bl_live_snd2_sandbox_agent_0002");

    // Erasure requires backups acknowledgement; missing -> 400 with timetable.
    const noAck = await sandbox.req("POST", `/api/v1/admin/dsar/${req.dsarId}/complete`, { key: adminKey, body: {} });
    expect(noAck.status).toBe(400);
    expect(noAck.json.code).toBe("BACKUP_ACK_REQUIRED");
    expect(noAck.json.backupsTimetable.maxResidualDays).toBe(30);

    const complete = await sandbox.req("POST", `/api/v1/admin/dsar/${req.dsarId}/complete`, { key: adminKey, body: { acknowledgeBackups: true, note: "erased after export" } });
    expect(complete.status).toBe(200);
    expect(complete.json.request.status).toBe("completed");
    expect(complete.json.request.completedAt).toBe(NOW.toISOString());
    expect(complete.json.handlingDays).toBe(0);
    expect(complete.json.withinTarget).toBe(true);
    expect(complete.json.backupsTimetable.maxResidualDays).toBe(30);
    const summary = complete.json.deletionSummary;
    expect(summary.claims).toBeGreaterThanOrEqual(1);
    expect(summary.feedback).toBeGreaterThanOrEqual(1);
    expect(summary.handoffs).toBeGreaterThanOrEqual(1);
    expect(summary.apiKeys).toBeGreaterThanOrEqual(1);
    expect(summary.auditPseudonymised).toBeGreaterThanOrEqual(1);

    // Data actually deleted / pseudonymised.
    expect(await sandbox.store.getClaim(claim.json.claimId)).toBeUndefined();
    expect((await sandbox.store.listFeedback()).some((f) => f.agent === "meme-agent")).toBe(false);
    expect((await sandbox.store.listApiKeys()).some((k) => k.agent === "meme-agent")).toBe(false);
    expect(await sandbox.store.getHandoff(ho.json.handoffId)).toBeUndefined();
    const audits = await sandbox.store.listAuditEvents(500);
    expect(audits.some((e) => e.actor === "meme-agent")).toBe(false);
    expect(audits.some((e) => e.actor === "erased_subject")).toBe(true);
    // Subject API key removed from durable store (sandbox also injects test keys at app construction).
    expect((await sandbox.store.findApiKeyByPrefix(agentKey.slice(0, 12)))).toBeUndefined();
    // Completing again conflicts.
    expect((await sandbox.req("POST", `/api/v1/admin/dsar/${req.dsarId}/complete`, { key: adminKey, body: { acknowledgeBackups: true } })).status).toBe(409);

    // Export-only request completes without ack/deletion.
    const exportOnly = await sandbox.req("POST", "/api/v1/admin/dsar", { key: adminKey, body: { subjectId: "reader", requestType: "export" } });
    expect(exportOnly.status).toBe(201);
    const comp = await sandbox.req("POST", `/api/v1/admin/dsar/${exportOnly.json.request.dsarId}/complete`, { key: adminKey, body: {} });
    expect(comp.status).toBe(200);
    expect(comp.json.request.status).toBe("completed");
    expect(comp.json.deletionSummary).toBeNull();
    expect((await sandbox.store.listApiKeys()).some((k) => k.agent === "reader")).toBe(true);
  });

  it("runs the DSAR drill CLI/report with median handling <7 days and documents the flow", () => {
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/dsar-drill.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.passed).toBe(true);
    expect(parsed.summary.medianDays).toBeLessThan(7);
    expect(parsed.results).toHaveLength(3);
    expect(parsed.results.every((r: any) => r.withinTarget && r.backupsResidualDays === 30 && r.exportHash)).toBe(true);
    expect(parsed.backupsTimetable.maxResidualDays).toBe(30);
    const report = readFileSync(path.join(root, "docs/ops/DSAR_DRILL_REPORT.md"), "utf8");
    for (const term of ["PRJ-6173", "PASS", "median handling", "Backups timetable", "30 days", "export_and_erasure"]) expect(report).toContain(term);
    const doc = readFileSync(path.join(root, "docs/legal/DSAR_FLOW.md"), "utf8");
    for (const term of ["PRJ-6173", "dsar-v1", "POST /api/v1/admin/dsar", "GET /api/v1/admin/dsar/:dsarId/export", "POST /api/v1/admin/dsar/:dsarId/complete", "BACKUP_ACK_REQUIRED", "eraseAgentData", "erased_subject", "Backups timetable", "30 days", "median handling days < 7", "dsar:drill"]) expect(doc).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0027_dsar_requests");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    expect(changelog).toContain("PRJ-6173");
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["dsar:drill"]).toContain("scripts/dsar-drill.ts");
  });
});
