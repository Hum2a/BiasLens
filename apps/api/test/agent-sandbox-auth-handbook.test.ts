import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  MODERATION_HANDBOOK_VERSION,
  MODERATOR_CALIBRATION_PASS_THRESHOLD,
  WEEKLY_QA_SAMPLE_SIZE,
  WEEKLY_QA_CADENCE,
  scoreModeratorCalibration,
  selectWeeklyQaSample,
  type ModeratorCalibrationCase,
} from "@biaslens/shared";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";
import { buildSandboxPipeline, createSandbox, SANDBOX_DEMO_KEYS, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

async function createRealFixtureServer() {
  const pipeline = buildSandboxPipeline(new Date(SANDBOX_NOW_ISO));
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: SANDBOX_DEMO_KEYS.admin });
  const agent = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: SANDBOX_DEMO_KEYS.agent });
  const other = await makeApiKeyRecord({ agent: "other-agent", scopes: ["stories:read", "stories:claim", "handoff:write"], key: SANDBOX_DEMO_KEYS.other });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: SANDBOX_DEMO_KEYS.reader });
  const records = [admin.record, agent.record, other.record, reader.record];
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: records });
  const app = createApp({
    store,
    env: { RATE_LIMIT_DISABLED: "1", HANDOFF_LINK_SECRET: ["contract", "dev", "handoff", "link", "key"].join("-") },
    now: () => new Date(SANDBOX_NOW_ISO),
    apiKeys: records,
  });
  const req = async (method: string, p: string, o: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.key) headers.Authorization = `Bearer ${o.key}`;
    let body: string | undefined;
    if (o.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(o.body);
    }
    const res = await app.request(p, { method, headers, body });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  };
  return {
    req,
    pipeline,
    keys: { admin: SANDBOX_DEMO_KEYS.admin, agent: SANDBOX_DEMO_KEYS.agent, other: SANDBOX_DEMO_KEYS.other, reader: SANDBOX_DEMO_KEYS.reader },
  };
}

/** Shared contract suite run against both the real Worker app and the offline mock/sandbox app (PRJ-5934). */
async function runCoreContract(server: {
  req: (method: string, p: string, o?: { key?: string; body?: unknown; headers?: Record<string, string> }) => Promise<{ status: number; json: any; text: string }>;
  keys: { admin: string; agent: string; other?: string; reader: string };
}) {
  const { req, keys } = server;
  const out: Record<string, unknown> = {};
  const rpc = (method: string, params?: unknown) => ({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) });

  // Health + OpenAPI contract.
  const health = await req("GET", "/api/v1/health");
  expect(health.status).toBe(200);
  expect(health.json.status).toBe("ok");
  const openapi = await req("GET", "/api/v1/openapi.json");
  expect(openapi.status).toBe(200);
  expect(openapi.json.paths["/api/v1/pick"]?.post).toBeTruthy();
  expect(openapi.json.paths["/api/v1/handoff"]?.post).toBeTruthy();
  out.openapiOk = true;

  // MCP tools/list core names.
  const list = await req("POST", "/api/v1/mcp", { body: rpc("tools/list") });
  expect(list.status).toBe(200);
  const names = list.json.result.tools.map((t: any) => t.name);
  for (const n of ["pick_for_meme", "search_stories", "get_story", "get_stories", "claim_story", "reserve_story", "submit_feedback", "health_check"]) expect(names).toContain(n);
  out.toolNames = [...names].sort();

  // REST pick + MCP pick parity.
  const pick = await req("POST", "/api/v1/pick", { body: {} });
  expect(pick.status).toBe(200);
  const story = pick.json.story;
  expect(story.id).toMatch(/^st_/);
  expect(pick.json.brief.contractVersion).toBe("1.0");
  expect(pick.json.brief.captionDrafts.length).toBeGreaterThanOrEqual(2);
  const mcpPick = await req("POST", "/api/v1/mcp", { body: rpc("tools/call", { name: "pick_for_meme", arguments: {} }) });
  expect(mcpPick.status).toBe(200);
  expect(mcpPick.json.result.isError).toBe(false);
  expect(mcpPick.json.result.structuredContent.story.id).toBe(story.id);
  expect(mcpPick.json.result.structuredContent.brief.contractVersion).toBe("1.0");
  out.pick = { storyId: story.id, headline: story.title, contractVersion: pick.json.brief.contractVersion, captions: pick.json.brief.captionDrafts.length, topFormat: pick.json.brief.formatFit?.[0]?.formatId ?? null };

  // Search REST + MCP.
  const search = await req("GET", "/api/v1/stories?limit=3&mode=compact");
  expect(search.status).toBe(200);
  expect(search.json.items.length).toBeGreaterThan(0);
  const mcpSearch = await req("POST", "/api/v1/mcp", { body: rpc("tools/call", { name: "search_stories", arguments: { limit: 3 } }) });
  expect(mcpSearch.status).toBe(200);
  expect(mcpSearch.json.result.isError).toBe(false);
  expect(Array.isArray(mcpSearch.json.result.structuredContent.items)).toBe(true);
  out.searchHasItems = true;

  // Dossier REST + MCP get_story.
  const dossier = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
  expect(dossier.status).toBe(200);
  expect(dossier.json.story.id).toBe(story.id);
  const mcpGet = await req("POST", "/api/v1/mcp", { body: rpc("tools/call", { name: "get_story", arguments: { id: story.id, mode: "compact" } }) });
  expect(mcpGet.json.result.isError).toBe(false);
  expect(mcpGet.json.result.structuredContent.story.id).toBe(story.id);
  out.dossierOk = true;

  // Claim + conflict + MCP list_my_claims.
  const claim = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.agent, body: { intent: "meme" } });
  expect(claim.status).toBe(200);
  expect(claim.json.claimId).toMatch(/^clm_/);
  const conflict = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.other ?? keys.agent, body: {} });
  expect(conflict.status).toBe(409);
  expect(conflict.json.code).toBe("CLAIM_CONFLICT");
  const mine = await req("POST", "/api/v1/mcp", { key: keys.agent, body: rpc("tools/call", { name: "list_my_claims", arguments: {} }) });
  expect(mine.json.result.isError).toBe(false);
  expect((mine.json.result.structuredContent.items ?? []).some((c: any) => c.claimId === claim.json.claimId)).toBe(true);
  out.claimConflict = conflict.json.code;

  // Handoff + caption edit-back + signed link verify/tamper.
  const ho = await req("POST", "/api/v1/handoff", { key: keys.agent, body: { storyId: story.id, claimId: claim.json.claimId, format: "headline-remix" } });
  expect(ho.status).toBe(200);
  expect(ho.json.handoffId).toMatch(/^ho_/);
  expect(ho.json.captionVersion).toBe(1);
  expect(ho.json.handoffLink?.purpose).toBe("meme-editor");
  expect(ho.json.handoffLink?.url).toContain("/editor?handoff=");
  const sync = await req("PATCH", `/api/v1/handoffs/${ho.json.handoffId}/caption`, { key: keys.agent, body: { caption: "Contract final caption #news", note: "contract" } });
  expect(sync.status).toBe(200);
  expect(sync.json.captionVersion).toBe(2);
  expect(sync.json.syncedToClaim).toBe(true);
  expect(sync.json.captionHistory).toHaveLength(2);
  const link = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}/link?token=${encodeURIComponent(ho.json.handoffLink.token)}`);
  expect(link.status).toBe(200);
  expect(link.json.preload.caption).toBe("Contract final caption #news");
  expect(link.json.singlePurpose).toBe(true);
  // Not the last character: some of its bits are unused, so changing it can leave the signature the same.
  const token: string = ho.json.handoffLink.token;
  const tamperedToken = `${token.slice(0, -10)}${token.at(-10) === "a" ? "b" : "a"}${token.slice(-9)}`;
  const tampered = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}/link?token=${encodeURIComponent(tamperedToken)}`);
  expect(tampered.status).toBe(401);
  expect(tampered.json.code).toBe("INVALID_LINK");
  out.handoff = { captionVersion: sync.json.captionVersion, caption: sync.json.caption, syncedToClaim: sync.json.syncedToClaim, linkPurpose: link.json.purpose, tamperCode: tampered.json.code };

  // Feedback converts claim.
  const fb = await req("POST", "/api/v1/feedback", {
    key: keys.agent,
    body: { storyId: story.id, claimId: claim.json.claimId, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/contract-1", note: "contract feedback" },
  });
  expect(fb.status).toBe(200);
  expect(fb.json.recorded).toBe(true);
  expect(fb.json.claimStatus).toBe("converted");
  out.feedback = { recorded: fb.json.recorded, claimStatus: fb.json.claimStatus };

  // Caption lint contract.
  const risky = await req("POST", "/api/v1/captions/validate", { body: { text: "Chancellor is a clown and Donald Trump backs him" } });
  expect(risky.status).toBe(200);
  expect(risky.json.ok).toBe(false);
  out.riskyCodes = (risky.json.violations ?? []).map((v: any) => v.code).sort();
  const safe = await req("POST", "/api/v1/captions/validate", { body: { text: "Framing check: compare how outlets told this story. #news" } });
  expect(safe.json.ok).toBe(true);
  out.safeOk = safe.json.ok;

  // Auth boundary + admin audit fixture (ADR 0006).
  expect((await req("GET", "/api/v1/admin/review")).status).toBe(401);
  expect((await req("GET", "/api/v1/admin/review", { key: keys.reader })).status).toBe(403);
  const review = await req("GET", "/api/v1/admin/review", { key: keys.admin });
  expect(review.status).toBe(200);
  expect(review.json.flaggedClusters.length).toBeGreaterThan(0);
  const flagged = review.json.flaggedClusters[0];
  const decisionRes = await req("POST", `/api/v1/admin/review/${flagged.clusterId}`, { key: keys.admin, body: { action: "clear", reason: "contract admin audit fixture" } });
  expect(decisionRes.status).toBe(200);
  const audit = await req("GET", "/api/v1/admin/audit?action=moderation.decision", { key: keys.admin });
  expect(audit.status).toBe(200);
  expect((audit.json.items ?? []).some((e: any) => e.action === "moderation.decision" && e.targetId === flagged.clusterId && e.actor === "opencode")).toBe(true);
  out.authAudit = { anonAdmin: 401, readerAdmin: 403, moderationAuditOk: true };

  // Error contract.
  const missing = await req("GET", "/api/v1/stories/st_missing_contract");
  expect(missing.status).toBe(404);
  expect(missing.json.code).toBe("NOT_FOUND");
  const unauthorized = await req("POST", "/api/v1/handoff", { body: { storyId: story.id } });
  expect(unauthorized.status).toBe(401);
  const validation = await req("POST", "/api/v1/feedback", { key: keys.agent, body: { storyId: story.id, reasonCode: "not-a-reason" } });
  expect(validation.status).toBe(400);
  expect(validation.json.code).toBe("VALIDATION_ERROR");
  out.errors = { missing: missing.json.code, unauthorized: unauthorized.status, validation: validation.json.code };
  return out;
}

describe("Offline mock/sandbox server contract parity (PRJ-5934)", () => {
  it("passes the same core contract suite as the real Worker app and matches normalized outcomes", async () => {
    const realServer = await createRealFixtureServer();
    const sandbox = await createSandbox();
    const real = await runCoreContract(realServer);
    const mock = await runCoreContract({
      req: sandbox.req,
      keys: sandbox.keys,
    });
    expect(mock).toEqual(real);
    expect(mock.pick).toMatchObject({ contractVersion: "1.0" });
    expect((mock.pick as any).captions).toBeGreaterThanOrEqual(2);
    expect(mock.riskyCodes).toEqual(expect.arrayContaining(["PERSONAL_NAME", "LOADED_LANGUAGE"]));
    expect(mock.errors).toMatchObject({ missing: "NOT_FOUND", unauthorized: 401, validation: "VALIDATION_ERROR" });
    expect(sandbox.note).toContain("Offline sandbox");
    expect(sandbox.pipeline.stories.length).toBeGreaterThan(0);
    expect(Object.keys(sandbox.keys)).toEqual(expect.arrayContaining(["admin", "agent", "other", "reader"]));
  });
});

describe("Worked examples: three end-to-end agent personas (PRJ-5931)", () => {
  it("runs breaking picker, evergreen batch planner and cautious reviewer against sandbox seed data with risky lint caught", () => {
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/agent-examples.ts"), "--json"], {
      cwd: root,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.version).toBe("agent-examples-v1");
    expect(parsed.allPassed).toBe(true);
    expect(parsed.personas).toHaveLength(3);
    expect(parsed.personas.every((p: any) => p.ok === true)).toBe(true);
    const names = parsed.personas.map((p: any) => p.persona).sort();
    expect(names).toEqual(["breaking-news-picker", "cautious-reviewer", "evergreen-batch-planner"]);
    const picker = parsed.personas.find((p: any) => p.persona === "breaking-news-picker");
    expect(picker.lintOk).toBe(true);
    expect(picker.feedbackRecorded).toBe(true);
    expect(picker.claimStatus).toBe("converted");
    expect(picker.captionVariantId).toMatch(/^cv_/);
    const planner = parsed.personas.find((p: any) => p.persona === "evergreen-batch-planner");
    expect(planner.claimed).toBe(3);
    expect(planner.failed).toBe(0);
    expect(planner.planned).toHaveLength(3);
    expect(planner.planned.every((r: any) => r.lintOk && r.feedbackRecorded)).toBe(true);
    const reviewer = parsed.personas.find((p: any) => p.persona === "cautious-reviewer");
    expect(parsed.riskyExampleLintCaught).toBe(true);
    expect(reviewer.riskyExample.caught).toBe(true);
    expect(reviewer.riskyExample.violationCodes).toEqual(expect.arrayContaining(["PERSONAL_NAME", "LOADED_LANGUAGE"]));
    expect(reviewer.safeLintOk).toBe(true);
    expect(reviewer.reportedStoryId).toMatch(/^st_/);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["mock:server"]).toContain("scripts/mock-server.ts");
    expect(pkg.scripts["examples:agents"]).toContain("scripts/agent-examples.ts");
  });
});

describe("ADR 0006 human/admin auth architecture + docs (PRJ-6109)", () => {
  it("records the ADR and links it in the decision log", () => {
    const adr = readFileSync(path.join(root, "docs/adr/0006-human-admin-auth.md"), "utf8");
    for (const term of ["PRJ-6109", "ADR 0006", "Anonymous", "admin", "401 UNAUTHORIZED", "403 FORBIDDEN_SCOPE", "Cloudflare Access", "OIDC SSO", "MFA", "audit", "Staging"]) expect(adr).toContain(term);
    const log = readFileSync(path.join(root, "docs/adr/0000-decision-log.md"), "utf8");
    expect(log).toContain("ADR-0006");
    expect(log).toContain("PRJ-6109");
    const sandboxDoc = readFileSync(path.join(root, "docs/api/SANDBOX.md"), "utf8");
    for (const term of ["PRJ-5934", "npm run mock:server", "createSandbox", "bl_live_snd2_sandbox_agent_0002", "contract suite", "runCoreContract"]) expect(sandboxDoc).toContain(term);
    const examplesDoc = readFileSync(path.join(root, "docs/api/AGENT_EXAMPLES.md"), "utf8");
    for (const term of ["PRJ-5931", "breaking-news picker", "evergreen batch planner", "cautious reviewer", "PERSONAL_NAME", "LOADED_LANGUAGE", "npm run examples:agents"]) expect(examplesDoc).toContain(term);
  });
  it("blocks admin routes anonymously, allows public read and records admin audit fixtures", async () => {
    const sandbox = await createSandbox();
    expect((await sandbox.req("GET", "/api/v1/admin/review")).status).toBe(401);
    expect((await sandbox.req("GET", "/api/v1/admin/review", { key: sandbox.keys.reader })).status).toBe(403);
    const pub = await sandbox.req("GET", "/api/v1/stories?limit=1");
    expect(pub.status).toBe(200);
    const review = await sandbox.req("GET", "/api/v1/admin/review", { key: sandbox.keys.admin });
    expect(review.status).toBe(200);
    const clusterId = review.json.flaggedClusters[0].clusterId;
    const decision = await sandbox.req("POST", `/api/v1/admin/review/${clusterId}`, { key: sandbox.keys.admin, body: { action: "clear", reason: "ADR auth fixture" } });
    expect(decision.status).toBe(200);
    const audit = await sandbox.req("GET", "/api/v1/admin/audit?action=moderation.decision", { key: sandbox.keys.admin });
    expect(audit.json.items.some((e: any) => e.targetId === clusterId && e.actor === "opencode")).toBe(true);
  });
});

describe("Internal moderation & fairness handbook and calibration (PRJ-6226)", () => {
  it("scores moderator calibration with 85% pass threshold and selects a deterministic weekly QA sample", () => {
    const fixture = JSON.parse(readFileSync(path.join(root, "fixtures/evals/moderator-calibration.json"), "utf8")) as {
      version: string;
      handbookDocVersion: string;
      passThreshold: number;
      cases: ModeratorCalibrationCase[];
    };
    expect(MODERATION_HANDBOOK_VERSION).toBe("moderation-handbook-v1");
    expect(fixture.version).toBe(MODERATION_HANDBOOK_VERSION);
    expect(fixture.handbookDocVersion).toBe("1.0");
    expect(fixture.passThreshold).toBe(0.85);
    expect(MODERATOR_CALIBRATION_PASS_THRESHOLD).toBe(0.85);
    expect(fixture.cases.length).toBe(12);

    const allAnswers = Object.fromEntries(fixture.cases.map((c) => [c.id, c.answer]));
    const perfect = scoreModeratorCalibration(allAnswers, fixture);
    expect(perfect).toMatchObject({ total: 12, correct: 12, score: 1, passed: true, missed: [] });
    // 11/12 = 0.9167 passes; 10/12 = 0.8333 fails (review policy refs).
    const eleven = { ...allAnswers };
    delete (eleven as any)[fixture.cases[0].id];
    const passes = scoreModeratorCalibration(eleven, fixture);
    expect(passes.correct).toBe(11);
    expect(passes.score).toBeCloseTo(0.9167, 4);
    expect(passes.passed).toBe(true);
    expect(passes.missed).toEqual([fixture.cases[0].id]);
    const ten = { ...eleven };
    delete (ten as any)[fixture.cases[1].id];
    const fails = scoreModeratorCalibration(ten, fixture);
    expect(fails.correct).toBe(10);
    expect(fails.score).toBeCloseTo(0.8333, 4);
    expect(fails.passed).toBe(false);
    expect(fails.missed).toHaveLength(2);
    expect(fails.policyRefsToReview.length).toBeGreaterThan(0);

    // Deterministic weekly QA sample (5 per week, repeatable for audit).
    const decisions = Array.from({ length: 12 }, (_, i) => ({ id: `dec_${String(i + 1).padStart(2, "0")}` }));
    const week1 = selectWeeklyQaSample(decisions, { weekStart: "2026-12-28" });
    const week1Again = selectWeeklyQaSample(decisions, { weekStart: "2026-12-28" });
    const week2 = selectWeeklyQaSample(decisions, { weekStart: "2027-01-04" });
    expect(week1.version).toBe(MODERATION_HANDBOOK_VERSION);
    expect(week1.cadence).toBe(WEEKLY_QA_CADENCE);
    expect(week1.cadence).toBe("weekly");
    expect(week1.sampleSize).toBe(WEEKLY_QA_SAMPLE_SIZE);
    expect(week1.selected).toHaveLength(5);
    expect(week1Again.selected.map((d) => d.id)).toEqual(week1.selected.map((d) => d.id));
    expect(week2.selected.map((d) => d.id)).not.toEqual(week1.selected.map((d) => d.id));
    expect(week1.reviewStatus).toBe("pending_review");
    expect(week1.checklist.length).toBeGreaterThanOrEqual(4);
    expect(new Set(week1.selected.map((d) => d.id)).size).toBe(5);
    const small = selectWeeklyQaSample(decisions.slice(0, 2), { weekStart: "2026-12-28" });
    expect(small.selected).toHaveLength(2);
    expect(small.eligible).toBe(2);

    const doc = readFileSync(path.join(root, "docs/ops/MODERATION_AND_FAIRNESS_HANDBOOK.md"), "utf8");
    for (const term of ["PRJ-6226", "Handbook version", "v1.0", "moderation-handbook-v1", "85%", "MODERATOR_CALIBRATION_PASS_THRESHOLD", "fixtures/evals/moderator-calibration.json", "weekly", "Weekly QA sample", "WEEKLY_QA_SAMPLE_SIZE", "Revision log", "scoreModeratorCalibration", "selectWeeklyQaSample"]) {
      expect(doc).toContain(term);
    }
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const ticket of ["PRJ-5934", "PRJ-5931", "PRJ-6109", "PRJ-6226"]) expect(changelog).toContain(ticket);
  });
});
