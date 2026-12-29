import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  PROJECTS_CNT_VERSION,
  PROJECTS_CNT_AUTH_VERSION,
  PROJECTS_QUEUE_VIEW_VERSION,
  PROJECTS_CNT_BACKFILL_VERSION,
  PROJECTS_CNT_ALLOWED_SCOPES,
  validateProjectsCredentialScopes,
  canProjectsCredentialPerform,
  buildProjectsServiceCredential,
  rotateProjectsCredential,
  createCntDraft,
  syncCntStatus,
  syncCntCopy,
  detectCntCopyDrift,
  markCntManualEdit,
  buildCntLinkIndex,
  resolveCntTraceability,
  buildProjectsQueueView,
  planProjectsCntBackfill,
  createBackfillCntDrafts,
  type CntDraftInput,
  type CntRecord,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);
const load = (f: string) => JSON.parse(readFileSync(path.join(root, "fixtures/evals", f), "utf8"));

const draftInput = (over: Partial<CntDraftInput> = {}): CntDraftInput => ({
  handoffId: "ho_1",
  briefId: "br_1",
  storyId: "st_1",
  clusterId: "cl_1",
  claimId: "claim_1",
  agent: "meme-agent",
  caption: "No notes. Just the headline.",
  longDescription: "Hook\nLore\nReceipts\n#news",
  altText: "Neutral card with caption",
  targetSlot: "2026-12-28T13:00:00.000Z",
  rights: { sourceLicensed: true, imageRights: "owned", templateRights: "owned", attribution: "BBC News" },
  now: NOW,
  ...over,
});

describe("Projects CNT least-privilege auth policy (PRJ-5927)", () => {
  it("allows only CNT scopes, denies unrelated writes and rotates credentials with audit metadata", () => {
    expect(PROJECTS_CNT_AUTH_VERSION).toBe("projects-cnt-auth-v1");
    expect(PROJECTS_CNT_ALLOWED_SCOPES).toEqual(["cnt:create", "cnt:update", "cnt:read"]);
    expect(validateProjectsCredentialScopes(["cnt:create", "cnt:update", "cnt:read"])).toEqual({ ok: true, errors: [] });
    expect(validateProjectsCredentialScopes(["cnt:create", "projects:admin"]).ok).toBe(false);
    expect(validateProjectsCredentialScopes([]).ok).toBe(false);
    expect(validateProjectsCredentialScopes(["cnt:create", "projects:delete"]).errors.join(" ")).toContain("not allowed");
    const cred = buildProjectsServiceCredential({ agent: "biaslens-projects-sync", now: NOW });
    expect(cred).toMatchObject({ version: PROJECTS_CNT_AUTH_VERSION, agent: "biaslens-projects-sync", scopes: ["cnt:create", "cnt:read", "cnt:update"], vaultRef: "vault://biaslens/projects-cnt", active: true, rotatedAt: null, previousCredentialId: null });
    expect(cred.credentialId).toMatch(/^pcnt_[a-z0-9]{16}$/);
    expect(canProjectsCredentialPerform(cred.scopes, "cnt:create")).toBe(true);
    expect(canProjectsCredentialPerform(cred.scopes, "cnt:update")).toBe(true);
    expect(canProjectsCredentialPerform(cred.scopes, "cnt:read")).toBe(true);
    expect(canProjectsCredentialPerform(cred.scopes, "projects:delete")).toBe(false);
    expect(canProjectsCredentialPerform(cred.scopes, "projects:write")).toBe(false);
    expect(canProjectsCredentialPerform(["projects:admin"], "cnt:create")).toBe(false);
    const readOnly = buildProjectsServiceCredential({ agent: "reader", scopes: ["cnt:read"], now: NOW });
    expect(canProjectsCredentialPerform(readOnly.scopes, "cnt:create")).toBe(false);
    expect(canProjectsCredentialPerform(readOnly.scopes, "cnt:read")).toBe(true);
    expect(() => buildProjectsServiceCredential({ agent: "x", scopes: ["projects:admin"], now: NOW })).toThrow(/Invalid Projects credential scopes/);
    expect(() => buildProjectsServiceCredential({ agent: " ", now: NOW })).toThrow(/agent is required/);

    const rotated = rotateProjectsCredential(cred, { reason: "quarterly rotation", now: new Date(NOW.getTime() + 86_400_000) });
    expect(rotated.previous).toMatchObject({ credentialId: cred.credentialId, active: false, rotationNote: "rotated out: quarterly rotation" });
    expect(rotated.next).toMatchObject({ active: true, previousCredentialId: cred.credentialId, rotationNote: "quarterly rotation", vaultRef: cred.vaultRef, scopes: cred.scopes });
    expect(rotated.next.credentialId).not.toBe(cred.credentialId);
    expect(rotated.next.rotatedAt).toBe(new Date(NOW.getTime() + 86_400_000).toISOString());
    expect(rotated.audit).toMatchObject({ previousCredentialId: cred.credentialId, nextCredentialId: rotated.next.credentialId, reason: "quarterly rotation", vaultRef: cred.vaultRef, at: rotated.next.rotatedAt });
    expect(() => rotateProjectsCredential(cred, { reason: " ", now: NOW })).toThrow(/rotation reason is required/);
    expect(() => rotateProjectsCredential(cred, { reason: "x", scopes: ["projects:admin"], now: NOW })).toThrow(/Invalid Projects credential scopes/);
  });
});

describe("CNT draft, status/copy sync and traceability (PRJ-5922, PRJ-5923, PRJ-5924, PRJ-5925)", () => {
  it("creates idempotent CNT drafts with references and rights flags", () => {
    expect(PROJECTS_CNT_VERSION).toBe("projects-cnt-v1");
    const first = createCntDraft([], draftInput());
    expect(first.created).toBe(true);
    expect(first.duplicate).toBe(false);
    expect(first.record).toMatchObject({
      version: PROJECTS_CNT_VERSION,
      cntId: expect.stringMatching(/^cnt_[a-z0-9]{16}$/),
      idempotencyKey: "cnt:handoff:ho_1",
      handoffId: "ho_1",
      briefId: "br_1",
      storyId: "st_1",
      clusterId: "cl_1",
      claimId: "claim_1",
      agent: "meme-agent",
      caption: "No notes. Just the headline.",
      altText: "Neutral card with caption",
      captionVersion: 1,
      targetSlot: "2026-12-28T13:00:00.000Z",
      status: "draft",
      rights: { sourceLicensed: true, imageRights: "owned", templateRights: "owned", attribution: "BBC News" },
      failureReason: null,
      manualEditedAt: null,
      postedAt: null,
      links: { story: "/api/v1/stories/st_1", cluster: "/api/v1/clusters/cl_1/bundle", brief: "/api/v1/briefs/br_1", claim: "/api/v1/claims/claim_1" },
    });
    expect(first.record.links.self).toBe(`/api/v1/projects/cnt/${first.record.cntId}`);
    const dup = createCntDraft(first.cnts, draftInput({ caption: "Different caption must not duplicate" }));
    expect(dup).toMatchObject({ created: false, duplicate: true });
    expect(dup.record.cntId).toBe(first.record.cntId);
    expect(dup.record.caption).toBe("No notes. Just the headline.");
    expect(dup.cnts).toHaveLength(1);
    const second = createCntDraft(first.cnts, draftInput({ handoffId: "ho_2", claimId: null, captionVersion: 2 }));
    expect(second.created).toBe(true);
    expect(second.record.cntId).not.toBe(first.record.cntId);
    expect(second.record.claimId).toBeNull();
    expect(second.cnts).toHaveLength(2);
    expect(() => createCntDraft([], draftInput({ handoffId: " " }))).toThrow(/handoffId is required/);
    expect(() => createCntDraft([], draftInput({ caption: " " }))).toThrow(/caption is required/);
    expect(() => createCntDraft([], draftInput({ storyId: "" }))).toThrow(/briefId, storyId and clusterId are required/);
  });

  it("syncs draft->scheduled->posted/failed and protects manual edits", () => {
    const rec = createCntDraft([], draftInput()).record;
    const sched = syncCntStatus(rec, { to: "scheduled", at: NOW });
    expect(sched).toMatchObject({ applied: true, conflict: false, transition: { from: "draft", to: "scheduled", at: NOW.toISOString() } });
    expect(sched.record.status).toBe("scheduled");
    const same = syncCntStatus(sched.record, { to: "scheduled", at: NOW });
    expect(same).toMatchObject({ applied: false, conflict: false, reason: "already_in_status" });
    const posted = syncCntStatus(sched.record, { to: "posted", at: new Date(NOW.getTime() + 1000) });
    expect(posted).toMatchObject({ applied: true, record: { status: "posted", failureReason: null, postedAt: new Date(NOW.getTime() + 1000).toISOString() } });
    expect(syncCntStatus(posted.record, { to: "failed", at: NOW })).toMatchObject({ applied: false, conflict: true, reason: "invalid_transition:posted->failed" });
    const failed = syncCntStatus(sched.record, { to: "failed", reason: "upload timeout", at: NOW });
    expect(failed).toMatchObject({ applied: true, record: { status: "failed", failureReason: "upload timeout" } });
    expect(syncCntStatus(rec, { to: "posted" })).toMatchObject({ applied: false, conflict: true, reason: "invalid_transition:draft->posted" });
    const manual = markCntManualEdit(rec, NOW);
    expect(manual.manualEditedAt).toBe(NOW.toISOString());
    expect(syncCntStatus(manual, { to: "scheduled", at: NOW })).toMatchObject({ applied: false, conflict: true, reason: "manual_edit_conflict" });
    expect(syncCntStatus(manual, { to: "scheduled", at: NOW, force: true }).applied).toBe(true);
  });

  it("syncs caption/long-description/alt-text with versions and detects drift", () => {
    const rec = createCntDraft([], draftInput()).record;
    const synced = syncCntCopy(rec, { caption: "Final posted caption", longDescription: "Final long description", altText: "Final alt", version: 2, now: NOW });
    expect(synced).toMatchObject({ applied: true, conflict: false, reason: null, copy: { caption: "Final posted caption", longDescription: "Final long description", altText: "Final alt", version: 2, syncedAt: NOW.toISOString() }, record: { caption: "Final posted caption", captionVersion: 2, copySyncedAt: NOW.toISOString() } });
    expect(detectCntCopyDrift(synced.record, { caption: "Final posted caption", longDescription: "Final long description", altText: "Final alt", version: 2 })).toEqual({ matches: true, versionMismatch: false, mismatches: [] });
    expect(detectCntCopyDrift(synced.record, { caption: "Other caption", longDescription: "Final long description", altText: "Other alt", version: 1 })).toEqual({ matches: false, versionMismatch: true, mismatches: ["caption", "altText"] });
    const stale = syncCntCopy(synced.record, { caption: "Older", longDescription: "", version: 1, now: NOW });
    expect(stale).toMatchObject({ applied: false, conflict: true, reason: "version_mismatch" });
    expect(syncCntCopy(rec, { caption: " ", longDescription: "x", version: 2, now: NOW })).toMatchObject({ applied: false, conflict: true, reason: "caption_required" });
    const manual = markCntManualEdit(rec, NOW);
    expect(syncCntCopy(manual, { caption: "New", longDescription: "x", version: 2, now: NOW })).toMatchObject({ applied: false, conflict: true, reason: "manual_edit_conflict" });
    expect(syncCntCopy(manual, { caption: "New", longDescription: "x", version: 2, now: NOW, force: true }).applied).toBe(true);
  });

  it("resolves links bidirectionally from CNT to story/brief/agent and story to CNT", () => {
    const c1 = createCntDraft([], draftInput()).cnts;
    const c2 = createCntDraft(c1, draftInput({ handoffId: "ho_2", storyId: "st_1", clusterId: "cl_1", briefId: "br_2", claimId: "claim_2" })).cnts;
    const c3 = createCntDraft(c2, draftInput({ handoffId: "ho_3", storyId: "st_2", clusterId: "cl_2", briefId: "br_3", claimId: null })).cnts;
    const idx = buildCntLinkIndex(c3);
    expect(idx.byStory["st_1"]).toHaveLength(2);
    expect(idx.byStory["st_2"]).toHaveLength(1);
    expect(idx.byCluster["cl_1"]).toHaveLength(2);
    expect(idx.byBrief["br_2"]).toHaveLength(1);
    expect(idx.byClaim["claim_1"]).toHaveLength(1);
    const fromCnt = resolveCntTraceability(c3, { cntId: c1[0].cntId });
    expect(fromCnt.found).toBe(true);
    expect(fromCnt.matches[0]).toMatchObject({ storyId: "st_1", clusterId: "cl_1", briefId: "br_1", claimId: "claim_1", agent: "meme-agent", status: "draft" });
    const fromStory = resolveCntTraceability(c3, { storyId: "st_1" });
    expect(fromStory.matches.map((m) => m.briefId).sort()).toEqual(["br_1", "br_2"]);
    expect(fromStory.fromStory["st_1"]).toEqual(c3.filter((x) => x.storyId === "st_1").map((x) => x.cntId).sort());
    expect(resolveCntTraceability(c3, { claimId: "claim_2" }).matches.map((m) => m.cntId)).toEqual([c2.find((x) => x.claimId === "claim_2")!.cntId]);
    expect(resolveCntTraceability(c3, { clusterId: "cl_2" }).found).toBe(true);
    expect(resolveCntTraceability(c3, { storyId: "st_missing" }).found).toBe(false);
    expect(resolveCntTraceability(c3, {}).found).toBe(false);
  });
});

describe("Projects queue view and history backfill (PRJ-5926, PRJ-5928)", () => {
  it("builds queue/calendar data from claims/CNT/cooldowns with stale timestamping", () => {
    expect(PROJECTS_QUEUE_VIEW_VERSION).toBe("projects-queue-view-v1");
    const view = buildProjectsQueueView({
      now: NOW,
      claimsAsOf: "2026-12-28T12:29:00.000Z",
      maxStaleMinutes: 15,
      claims: [
        { claimId: "clm_1", storyId: "st_1", clusterId: "cl_1", agent: "a1", status: "active", targetSlot: "2026-12-28T13:00:00.000Z", expiresAt: "2026-12-28T13:00:00.000Z" },
        { claimId: "clm_2", storyId: "st_2", clusterId: "cl_2", agent: "a2", status: "active", targetSlot: "2026-12-28T13:00:00.000Z", expiresAt: "2026-12-28T13:30:00.000Z" },
        { claimId: "clm_expired", storyId: "st_3", clusterId: "cl_3", agent: "a3", status: "active", targetSlot: "2026-12-28T14:00:00.000Z", expiresAt: "2026-12-28T11:00:00.000Z" },
        { claimId: "clm_released", storyId: "st_4", clusterId: "cl_4", agent: "a4", status: "released", targetSlot: "2026-12-28T15:00:00.000Z" },
      ],
      cns: [
        { cntId: "cnt_1", storyId: "st_1", clusterId: "cl_1", status: "scheduled", targetSlot: "2026-12-28T13:00:00.000Z", captionVersion: 2 },
        { cntId: "cnt_2", storyId: "st_5", clusterId: "cl_5", status: "draft", targetSlot: "2026-12-28T16:00:00.000Z", captionVersion: 1 },
      ],
      cooldowns: [
        { kind: "entity", value: "Example Council", expiresAt: "2026-12-28T13:00:00.000Z" },
        { kind: "topic", value: "politics", expiresAt: "2026-12-28T12:00:00.000Z" },
      ],
    });
    expect(view).toMatchObject({ version: PROJECTS_QUEUE_VIEW_VERSION, generatedAt: NOW.toISOString(), asOf: "2026-12-28T12:29:00.000Z", stale: false, staleReason: null, maxStaleMinutes: 15 });
    expect(view.totals).toEqual({ activeClaims: 2, upcomingSlots: 2, scheduledCns: 1, activeCooldowns: 1, doubleBookedSlots: 1 });
    expect(view.upcomingSlots[0]).toMatchObject({ slot: "2026-12-28T13:00:00.000Z", claimIds: ["clm_1", "clm_2"], cntIds: ["cnt_1"], doubleBooked: true, cooldownConflicts: ["entity:Example Council"] });
    expect(view.upcomingSlots[1]).toMatchObject({ slot: "2026-12-28T16:00:00.000Z", cntIds: ["cnt_2"], doubleBooked: false });
    expect(view.cooldownState).toEqual([{ kind: "entity", value: "Example Council", expiresAt: "2026-12-28T13:00:00.000Z", active: true }, { kind: "topic", value: "politics", expiresAt: "2026-12-28T12:00:00.000Z", active: false }]);
    const stale = buildProjectsQueueView({ now: NOW, claimsAsOf: "2026-12-28T11:00:00.000Z", maxStaleMinutes: 15, claims: [], cns: [], cooldowns: [] });
    expect(stale).toMatchObject({ stale: true, staleReason: "claims_stale_older_than_15m", asOf: "2026-12-28T11:00:00.000Z" });
    const missing = buildProjectsQueueView({ now: NOW, claimsAsOf: null, claims: [], cns: [], cooldowns: [] });
    expect(missing).toMatchObject({ stale: true, staleReason: "claims_timestamp_missing", asOf: null });
    expect(missing.notes.join(" ")).toContain("stale data is timestamped");
  });

  it("plans confident-only backfill, reports unmatched and never creates CNT for unmatched without approval", () => {
    expect(PROJECTS_CNT_BACKFILL_VERSION).toBe("projects-cnt-backfill-v1");
    const fixture = load("projects-cnt-backfill.json") as { posts: any[]; stories: any[] };
    const report = planProjectsCntBackfill({ posts: fixture.posts, stories: fixture.stories, now: NOW });
    expect(report).toMatchObject({ version: PROJECTS_CNT_BACKFILL_VERSION, generatedAt: NOW.toISOString(), policy: { minConfidence: 0.6, ambiguityMargin: 0.05, unmatchedRequiresApproval: true, neverGuess: true }, totals: { posts: 3, stories: 2, matched: 2, unmatched: 1 } });
    expect(report.matched.find((m) => m.postId === "post_hint_1")).toMatchObject({ storyId: "st_hint_001", method: "story_id_hint", confidence: 1 });
    expect(report.matched.find((m) => m.postId === "post_match_2")).toMatchObject({ storyId: "st_plan_002", method: "token_overlap" });
    expect(report.unmatched).toEqual([{ postId: "post_unmatched_3", caption: "Completely unrelated meme about weekend weather", postedAt: "2026-11-15T09:00:00.000Z", reason: "no_confident_match", candidates: [] }]);
    const drafts = createBackfillCntDrafts(report, fixture.stories, { now: NOW });
    expect(drafts.created).toHaveLength(2);
    expect(drafts.created.map((c) => c.storyId).sort()).toEqual(["st_hint_001", "st_plan_002"]);
    expect(drafts.created.every((c) => c.status === "draft" && c.agent === "backfill-history")).toBe(true);
    expect(drafts.skippedUnmatched).toEqual(["post_unmatched_3"]);
    const rerun = createBackfillCntDrafts(report, fixture.stories, { now: NOW, existing: drafts.created });
    expect(rerun.created).toHaveLength(0);
    expect(rerun.skippedDuplicate).toBe(2);
    // Ambiguous identical headlines -> unmatched ambiguous_match, no draft without approval; approval requires candidate.
    const amb = planProjectsCntBackfill({ posts: [{ postId: "p_amb", caption: "Council approves river plan after vote", postedAt: "2026-12-01T00:00:00Z" }], stories: [{ storyId: "s1", clusterId: "c1", headline: "Council approves river plan after vote" }, { storyId: "s2", clusterId: "c2", headline: "Council approves river plan after vote" }], now: NOW });
    expect(amb.unmatched[0]).toMatchObject({ postId: "p_amb", reason: "ambiguous_match" });
    expect(amb.unmatched[0].candidates).toHaveLength(2);
    const noGuess = createBackfillCntDrafts(amb, [{ storyId: "s1", clusterId: "c1", headline: "Council approves river plan after vote" }], { now: NOW });
    expect(noGuess.created).toHaveLength(0);
    expect(noGuess.skippedUnmatched).toEqual(["p_amb"]);
    const badHint = planProjectsCntBackfill({ posts: [{ postId: "p_h", caption: "X", postedAt: "2026-12-01T00:00:00Z", storyIdHint: "missing" }], stories: [], now: NOW });
    expect(badHint.unmatched[0].reason).toBe("story_hint_not_found");
  });
});

describe("Projects CNT API/CLI/docs (PRJ-5922..5928)", () => {
  it("exposes admin policy/queue-view endpoints, backfill CLI report and documentation", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    expect((await sandbox.req("GET", "/api/v1/admin/projects/cnt/policy", { key: sandbox.keys.agent })).status).toBe(403);
    const policy = await sandbox.req("GET", "/api/v1/admin/projects/cnt/policy", { key: sandbox.keys.admin });
    expect(policy.status).toBe(200);
    expect(policy.json).toMatchObject({
      version: PROJECTS_CNT_VERSION,
      auth: { version: PROJECTS_CNT_AUTH_VERSION, allowedScopes: ["cnt:create", "cnt:update", "cnt:read"], leastPrivilege: true, canCreate: true, cannotDeleteProjects: true, rotationPolicy: { vaultRef: "vault://biaslens/projects-cnt", neverCommitSecrets: true } },
      cnt: { version: PROJECTS_CNT_VERSION, idempotency: "cnt:handoff:<handoffId>", copyFields: ["caption", "longDescription", "altText", "captionVersion"] },
      queueView: { version: PROJECTS_QUEUE_VIEW_VERSION },
      backfill: { version: PROJECTS_CNT_BACKFILL_VERSION, unmatchedRequiresApproval: true, neverGuess: true },
    });
    expect(policy.json.auth.rotationPolicy.vaultRef).toBeTruthy();
    expect((await sandbox.req("GET", "/api/v1/admin/projects/queue-view", { key: sandbox.keys.agent })).status).toBe(403);
    const view = await sandbox.req("GET", "/api/v1/admin/projects/queue-view", { key: sandbox.keys.admin });
    expect(view.status).toBe(200);
    expect(view.json).toMatchObject({ version: PROJECTS_QUEUE_VIEW_VERSION, generatedAt: NOW.toISOString(), stale: false, endpoint: "GET /api/v1/admin/projects/queue-view" });
    expect(view.json.totals).toBeDefined();

    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/projects-cnt-backfill.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed).toMatchObject({ version: PROJECTS_CNT_BACKFILL_VERSION, draftsCreated: 2, skippedUnmatched: ["post_unmatched_3"] });
    expect(parsed.report.totals).toMatchObject({ matched: 2, unmatched: 1 });
    const report = readFileSync(path.join(root, "docs/ops/PROJECTS_CNT_BACKFILL_REPORT.md"), "utf8");
    for (const term of ["PRJ-5928", "projects-cnt-backfill-v1", "matched **2**", "unmatched **1**", "post_unmatched_3", "no_confident_match", "neverGuess=true", "no CNT created without approval"]) expect(report).toContain(term);
    const doc = readFileSync(path.join(root, "docs/ops/PROJECTS_CNT_INTEGRATION.md"), "utf8");
    for (const term of ["PRJ-5922", "PRJ-5923", "PRJ-5924", "PRJ-5925", "PRJ-5926", "PRJ-5927", "PRJ-5928", "projects-cnt-v1", "projects-cnt-auth-v1", "projects-queue-view-v1", "projects-cnt-backfill-v1", "createCntDraft", "syncCntStatus", "syncCntCopy", "detectCntCopyDrift", "resolveCntTraceability", "buildProjectsQueueView", "PROJECTS_CNT_ALLOWED_SCOPES", "validateProjectsCredentialScopes", "rotateProjectsCredential", "planProjectsCntBackfill", "createBackfillCntDrafts", "GET /api/v1/admin/projects/cnt/policy", "GET /api/v1/admin/projects/queue-view", "npm run cnt:backfill", "Limitations"]) expect(doc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5922", "PRJ-5923", "PRJ-5924", "PRJ-5925", "PRJ-5926", "PRJ-5927", "PRJ-5928", "projects-cnt-v1", "projects-cnt-auth-v1", "projects-queue-view-v1", "projects-cnt-backfill-v1", "PROJECTS_CNT_INTEGRATION.md", "PROJECTS_CNT_BACKFILL_REPORT.md"]) expect(changelog).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["cnt:backfill"]).toContain("scripts/projects-cnt-backfill.ts");
  });
});
