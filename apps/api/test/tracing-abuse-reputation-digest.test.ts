import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  ABUSE_GUARDRAILS_VERSION,
  assessAgentAbuse,
  resolveAbusePolicy,
  REPUTATION_VERSION,
  computeAgentReputation,
  detectFeedbackGaming,
  resolveReputationPolicy,
  WEEKLY_DIGEST_VERSION,
  buildWeeklyAgentDigest,
  mondayUtc,
  SOURCE_REGISTRY_SEED,
  type Claim,
  type Feedback,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type WebhookSubscription,
} from "@biaslens/shared";
import { runPipeline } from "@biaslens/core";
import { parseFeedXml } from "@biaslens/ingestion";
import { createApp, type CreateAppOptions } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";
import { runWeeklyDigest } from "../src/digest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;

function fixturePipeline() {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

async function setup(opts: { env?: Record<string, string>; fetchImpl?: CreateAppOptions["fetchImpl"]; now?: () => Date } = {}) {
  const pipeline = fixturePipeline();
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
  const mk = async (agent: string, scopes: string[], key: string) => makeApiKeyRecord({ agent, scopes, key });
  const records = await Promise.all([
    mk("opencode", ["admin", "stories:read"], "bl_live_adm1_tracing_secret_01"),
    mk("meme-agent", ["stories:read", "stories:claim", "feedback:write", "handoff:write"], "bl_live_mem1_tracing_secret_02"),
    mk("agent-b", ["stories:read", "stories:claim", "feedback:write"], "bl_live_agb1_tracing_secret_03"),
    mk("agent-c", ["stories:read", "feedback:write"], "bl_live_agc1_tracing_secret_04"),
    mk("batch-agent", ["stories:read", "stories:claim", "feedback:write"], "bl_live_bat1_tracing_secret_05"),
    mk("spam-agent", ["stories:read", "feedback:write"], "bl_live_spm1_tracing_secret_06"),
    mk("reader", ["stories:read"], "bl_live_rdr1_tracing_secret_07"),
  ]);
  for (const r of records) await store.saveApiKey(r.record);
  const keys: Record<string, string> = {
    admin: records[0].plaintext!,
    meme: records[1].plaintext!,
    agentB: records[2].plaintext!,
    agentC: records[3].plaintext!,
    batch: records[4].plaintext!,
    spam: records[5].plaintext!,
    reader: records[6].plaintext!,
  };
  const app = createApp({
    store,
    env: { RATE_LIMIT_DISABLED: "1", ...(opts.env ?? {}) },
    now: opts.now ?? (() => NOW),
    apiKeys: records.map((r) => r.record),
    fetchImpl: opts.fetchImpl,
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
    return { status: res.status, json, text, headers: res.headers };
  };
  const stories = pipeline.stories.filter((s) => s.lifecycle === "active" && (s.scores?.risk.score ?? 0) < 85);
  return { store, pipeline, req, keys, stories, app };
}

function makeSubscription(agent = "operator", overrides: Partial<WebhookSubscription> = {}): WebhookSubscription {
  return {
    subId: "sub_weekly_digest_test",
    agent,
    name: "Weekly agent digest",
    url: "https://hooks.example.test/digest",
    secret: ["whsec", "weekly", "digest", "test", "0123456789"].join("_"),
    filters: {},
    mode: "daily",
    digestLimit: 5,
    kind: "watch",
    breaking: { minMeme: 70, minVelocity: 65, cooldownMinutes: 60 },
    enabled: true,
    verified: true,
    verificationToken: null,
    digestBuffer: [],
    lastDigestAt: null,
    lastDeliveryAt: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

describe("Request IDs, tracing headers and structured audit log (PRJ-5856)", () => {
  it("echoes inbound X-Request-Id, traces claim/handoff/feedback end-to-end, redacts logs and applies audit retention", async () => {
    const { store, req, keys, stories } = await setup();
    const story = stories[0];
    const traceId = "trace-end-to-end-0001";
    // Structured API log capture (mutating calls log JSON with request id, path only).
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    try {
      const claim = await req("POST", `/api/v1/stories/${story.id}/claim?api-key=SECRET_QUERY_VALUE&token=SECRET_QUERY_TOKEN`, {
        key: keys.meme,
        headers: { "X-Request-Id": traceId },
        body: { intent: "meme" },
      });
      expect(claim.status).toBe(200);
      expect(claim.headers.get("x-request-id")).toBe(traceId);
      expect(claim.json.requestId).toBe(traceId);
      expect(claim.json.claimId).toMatch(/^clm_/);
      const claimRecord = await store.getClaim(claim.json.claimId);
      expect(claimRecord?.requestId).toBe(traceId);

      const handoff = await req("POST", "/api/v1/handoff", {
        key: keys.meme,
        headers: { "X-Request-Id": traceId, "Idempotency-Key": "trace-handoff-1" },
        body: { storyId: story.id, claimId: claim.json.claimId, preset: "meme-hunt" },
      });
      expect(handoff.status).toBe(200);
      expect(handoff.headers.get("x-request-id")).toBe(traceId);
      expect(handoff.json.handoffId).toMatch(/^ho_/);
      expect(handoff.json.requestId).toBe(traceId);
      const handoffRecord = await store.getHandoff(handoff.json.handoffId);
      expect(handoffRecord?.requestId).toBe(traceId);

      const fb = await req("POST", "/api/v1/feedback?api-key=SECRET_QUERY_VALUE", {
        key: keys.meme,
        headers: { "X-Request-Id": traceId },
        body: { storyId: story.id, claimId: claim.json.claimId, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/trace-1" },
      });
      expect(fb.status).toBe(200);
      expect(fb.json.recorded).toBe(true);
      expect(fb.headers.get("x-request-id")).toBe(traceId);

      // Structured log line has requestId, method, path and status — never the query string or key/secret.
      const apiLogs = logged.filter((l) => l.includes('"event":"api_call"'));
      expect(apiLogs.length).toBeGreaterThanOrEqual(3);
      for (const line of apiLogs) {
        const parsed = JSON.parse(line);
        expect(parsed.requestId).toBe(traceId);
        expect(parsed.path).not.toContain("?");
        expect(line).not.toContain("SECRET_QUERY");
        expect(line).not.toContain(keys.meme);
      }
      // Invalid/unsafe inbound X-Request-Id is replaced with a generated req_ id.
      const odd = await req("POST", "/api/v1/stories/:id/claim".replace(":id", stories[1].id), { key: keys.batch, headers: { "X-Request-Id": "bad id with spaces!" }, body: {} });
      expect(odd.headers.get("x-request-id")).toMatch(/^req_/);
      expect(odd.headers.get("x-request-id")).not.toContain(" ");

      // End-to-end trace by request id: api.call + claim.create + handoff.create + feedback.submit.
      const trace = await req("GET", `/api/v1/admin/audit/trace/${traceId}`, { key: keys.admin });
      expect(trace.status).toBe(200);
      expect(trace.json.trace).toMatchObject({ requestId: traceId, events: trace.json.count });
      const actions = trace.json.items.map((e: any) => e.action);
      expect(actions).toEqual(expect.arrayContaining(["api.call", "claim.create", "handoff.create", "feedback.submit"]));
      for (const e of trace.json.items) {
        expect(e.requestId === traceId || e.meta?.requestId === traceId).toBe(true);
        expect(e.targetType).not.toBe("api_key");
      }
      expect(JSON.stringify(trace.json.items)).not.toContain("SECRET_QUERY");
      expect(JSON.stringify(trace.json.items)).not.toContain(keys.meme);
      // Query filtering equivalent on /api/v1/admin/audit + retention metadata.
      const audit = await req("GET", `/api/v1/admin/audit?requestId=${traceId}&limit=50`, { key: keys.admin });
      expect(audit.json.items.length).toBeGreaterThanOrEqual(4);
      expect(audit.json.retention.days).toBe(90);
      expect(audit.json.retention.cutoff).toBeTruthy();
      // Non-admin cannot read audit or trace.
      expect((await req("GET", `/api/v1/admin/audit/trace/${traceId}`, { key: keys.reader })).status).toBe(403);
      expect((await req("GET", `/api/v1/admin/audit?requestId=${traceId}`)).status).toBe(401);

      // Audit retention sweep: events older than AUDIT_RETENTION_DAYS are pruned on audit read.
      await store.addAuditEvent({ ts: "2026-01-01T00:00:00.000Z", actor: "old-agent", action: "old.event", targetType: "story", targetId: "st_old", meta: { requestId: "old-req-1" }, requestId: "old-req-1" });
      const pruned = await req("GET", "/api/v1/admin/audit?limit=500", { key: keys.admin });
      expect(pruned.json.retention.pruned).toBeGreaterThanOrEqual(1);
      expect(pruned.json.items.some((e: any) => e.action === "old.event")).toBe(false);
      expect(pruned.json.items.some((e: any) => e.action === "claim.create")).toBe(true);

      // MCP claims also carry the request id through to claim.create.
      const mcpTrace = "trace-mcp-claim-0002";
      const mcp = await req("POST", "/api/v1/mcp", {
        key: keys.meme,
        headers: { "X-Request-Id": mcpTrace },
        body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "claim_story", arguments: { id: stories[2].id, intent: "meme" } } },
      });
      expect(mcp.status).toBe(200);
      expect(mcp.headers.get("x-request-id")).toBe(mcpTrace);
      const mcpTraceRes = await req("GET", `/api/v1/admin/audit/trace/${mcpTrace}`, { key: keys.admin });
      const mcpActions = mcpTraceRes.json.items.map((e: any) => e.action);
      expect(mcpActions).toEqual(expect.arrayContaining(["api.call", "claim.create"]));
      expect(mcpTraceRes.json.items.every((e: any) => e.requestId === mcpTrace || e.meta?.requestId === mcpTrace)).toBe(true);
      // Docs cover tracing, abuse guardrails, reputation/anti-gaming and weekly digest.
      const doc = readFileSync(path.join(root, "docs/ops/AGENT_TRUST_AND_FEEDBACK.md"), "utf8");
      for (const term of ["PRJ-5856", "PRJ-5863", "PRJ-5901", "PRJ-5904", "PRJ-5905", "X-Request-Id", "ABUSE_SOFT_THROTTLE", "reputation-v1", "weekly-agent-digest-v1", "AUDIT_RETENTION_DAYS"]) expect(doc, term).toContain(term);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Abuse guardrails: claim hoarding and feedback spam soft-throttle (PRJ-5863)", () => {
  it("assesses hoarding and feedback velocity purely; new/legit agents are unaffected", () => {
    const policy = resolveAbusePolicy();
    const now = new Date("2026-12-28T12:30:00Z");
    const agoMin = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
    const hoarder = assessAgentAbuse({
      agent: "hoarder",
      claims: Array.from({ length: 6 }, (_, i) => ({ claimId: `clm_h${i}`, agent: "hoarder", status: i === 5 ? "active" : "released", createdAt: agoMin(60 + i) })),
      feedback: [],
      now,
      policy,
    });
    expect(hoarder.version).toBe(ABUSE_GUARDRAILS_VERSION);
    expect(hoarder.flags.map((f) => f.type)).toEqual(["claim_hoarding"]);
    expect(hoarder.throttle).toMatchObject({ active: true, maxActiveClaims: 2, maxTtlSeconds: 300, cooldownSeconds: null });
    expect(hoarder.flags[0].reasons.join(" ")).toContain("claims created in the last 24h");
    const spammer = assessAgentAbuse({
      agent: "spammer",
      claims: [],
      feedback: Array.from({ length: 8 }, (_, i) => ({ agent: "spammer", createdAt: agoMin(i) })),
      now,
      policy,
    });
    expect(spammer.flags.map((f) => f.type)).toEqual(["feedback_spam"]);
    expect(spammer.throttle).toMatchObject({ active: true, maxActiveClaims: null, maxTtlSeconds: null, cooldownSeconds: 60 });
    const legit = assessAgentAbuse({
      agent: "batch",
      claims: Array.from({ length: 5 }, (_, i) => ({ claimId: `clm_b${i}`, agent: "batch", status: "converted", createdAt: agoMin(30 + i) })),
      feedback: [{ agent: "batch", createdAt: agoMin(5) }],
      now,
      policy,
    });
    expect(legit.flags).toEqual([]);
    expect(legit.throttle.active).toBe(false);
  });

  it("soft-throttles a simulated hoarder, leaves a legitimate batch agent unaffected, and exposes flags to admin", async () => {
    const { store, req, keys, stories: all } = await setup();
    // One story per event: a claim covers every report of its event (PRJ-5871).
    const stories = all.filter((s, i) => all.findIndex((x) => x.clusterId === s.clusterId) === i);
    expect(stories.length).toBeGreaterThanOrEqual(8);
    // Hoarder: claims 6 stories then releases them all without posting -> 0% conversion.
    for (let i = 0; i < 6; i++) {
      const c = await req("POST", `/api/v1/stories/${stories[i].id}/claim`, { key: keys.meme, body: { intent: "meme" } });
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      expect(c.json.requestId).toBeTruthy();
      const rel = await req("POST", `/api/v1/claims/${c.json.claimId}/release`, { key: keys.meme });
      expect(rel.status).toBe(200);
      expect(rel.json.status).toBe("released");
    }
    // Flag visible to admin (admin-only; 401/403 for others).
    expect((await req("GET", "/api/v1/admin/abuse")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/abuse", { key: keys.reader })).status).toBe(403);
    const report = await req("GET", "/api/v1/admin/abuse", { key: keys.admin });
    expect(report.status).toBe(200);
    expect(report.json.version).toBe(ABUSE_GUARDRAILS_VERSION);
    const hoardFlag = report.json.agents.find((a: any) => a.agent === "meme-agent")?.flags.find((f: any) => f.type === "claim_hoarding");
    expect(hoardFlag).toBeTruthy();
    expect(hoardFlag.metrics).toMatchObject({ claims24h: 6, converted24h: 0, conversionRatio: 0 });
    expect(hoardFlag.softThrottle).toMatchObject({ active: true, action: "cap_active_claims_and_ttl", maxActiveClaims: 2, maxTtlSeconds: 300 });

    // Next claims are soft-throttled: TTL capped at 300s, max 2 active, third blocked with ABUSE_SOFT_THROTTLE.
    const c7 = await req("POST", `/api/v1/stories/${stories[6].id}/claim`, { key: keys.meme, body: { intent: "meme", ttlSeconds: 1800 } });
    expect(c7.status).toBe(200);
    expect(c7.json.abuse).toMatchObject({ softThrottled: true, flags: ["claim_hoarding"], ttlSeconds: 300 });
    expect(Date.parse(c7.json.expiresAt) - Date.parse(c7.json.createdAt)).toBe(300_000);
    const c8 = await req("POST", `/api/v1/stories/${stories[7].id}/claim`, { key: keys.meme, body: { intent: "meme", ttlSeconds: 1800 } });
    expect(c8.status).toBe(200);
    expect(Date.parse(c8.json.expiresAt) - Date.parse(c8.json.createdAt)).toBe(300_000);
    const c9 = await req("POST", `/api/v1/stories/${stories[0].id}/claim`, { key: keys.meme, body: { intent: "meme" } });
    // stories[0] was released so claimable, but active cap 2 for hoarder blocks it.
    expect(c9.status).toBe(429);
    expect(c9.json.code).toBe("ABUSE_SOFT_THROTTLE");
    expect(c9.json.retryAfterSeconds).toBe(300);
    expect(c9.json.flags).toEqual(["claim_hoarding"]);
    expect(c9.headers.get("retry-after")).toBe("300");
    const audit = await req("GET", "/api/v1/admin/audit?action=abuse.soft_throttled&limit=50", { key: keys.admin });
    expect(audit.json.items.some((e: any) => e.actor === "meme-agent" && e.meta?.reason === "claim_hoarding")).toBe(true);

    // Legitimate batch agent: 4 claims converted via posted feedback -> not flagged; 5th claim allowed with normal TTL.
    for (let i = 0; i < 4; i++) {
      const c = await req("POST", `/api/v1/stories/${stories[i].id}/claim`, { key: keys.batch, body: { intent: "meme", ttlSeconds: 1800 } });
      expect(c.status, `batch claim ${i}: ${JSON.stringify(c.json)}`).toBe(200);
      expect(c.json.abuse).toBeUndefined();
      const f = await req("POST", "/api/v1/feedback", {
        key: keys.batch,
        body: { storyId: stories[i].id, claimId: c.json.claimId, reasonCode: "great", outcome: "posted", postedUrl: `https://meme.humza.website/p/batch-${i}`, note: `posted batch item ${i}` },
      });
      expect(f.status, `batch feedback ${i}: ${JSON.stringify(f.json)}`).toBe(200);
      expect(f.json.claimStatus).toBe("converted");
    }
    const b5 = await req("POST", `/api/v1/stories/${stories[4].id}/claim`, { key: keys.batch, body: { intent: "meme", ttlSeconds: 1800 } });
    expect(b5.status).toBe(200);
    expect(b5.json.abuse).toBeUndefined();
    expect(Date.parse(b5.json.expiresAt) - Date.parse(b5.json.createdAt)).toBe(1_800_000);
    const report2 = await req("GET", "/api/v1/admin/abuse", { key: keys.admin });
    expect(report2.json.agents.some((a: any) => a.agent === "batch-agent")).toBe(false);

    // Feedback spammer: 8 feedback within 10 minutes then soft-throttled on the 9th.
    const reasons = ["dud", "stale", "risky", "duplicate", "unsafe", "wrong_facts", "other", "great"];
    for (let i = 0; i < 8; i++) {
      const f = await req("POST", "/api/v1/feedback", {
        key: keys.spam,
        body: { storyId: stories[i % stories.length].id, reasonCode: reasons[i], outcome: "draft", note: `distinct note ${String.fromCharCode(97 + i)}${i}${i * 7}` },
      });
      expect(f.status, `spam feedback ${i}: ${JSON.stringify(f.json)}`).toBe(200);
    }
    const blocked = await req("POST", "/api/v1/feedback", {
      key: keys.spam,
      body: { storyId: stories[0].id, reasonCode: "other", outcome: "draft", note: "completely different note zzz 999" },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.json.code).toBe("ABUSE_SOFT_THROTTLE");
    expect(blocked.json.retryAfterSeconds).toBe(60);
    expect(blocked.headers.get("retry-after")).toBe("60");
    expect(blocked.json.flags).toEqual(["feedback_spam"]);
    expect(store ? (await store.listFeedback()).filter((f) => f.agent === "spam-agent").length : 0).toBe(8);
    const report3 = await req("GET", "/api/v1/admin/abuse", { key: keys.admin });
    const spamAgent = report3.json.agents.find((a: any) => a.agent === "spam-agent");
    expect(spamAgent?.flags[0]).toMatchObject({ type: "feedback_spam", agent: "spam-agent" });
    expect(spamAgent?.flags[0].softThrottle).toMatchObject({ active: true, action: "feedback_cooldown", cooldownSeconds: 60 });
    expect(report3.json.counts.flaggedAgents).toBeGreaterThanOrEqual(2);
  });
});

describe("Agent reputation, self-feedback exclusion, collusion/velocity anti-gaming and admin reset (PRJ-5901, PRJ-5904)", () => {
  it("computes explainable neutral/default/anti-gaming scores purely", () => {
    const now = new Date("2026-12-28T12:30:00Z");
    const policy = resolveReputationPolicy();
    const fresh = computeAgentReputation({ agent: "newbie", claims: [], feedback: [], now, policy });
    expect(fresh.version).toBe(REPUTATION_VERSION);
    expect(fresh.score).toBe(50);
    expect(fresh.status).toBe("neutral");
    expect(fresh.confidence).toBe(0);
    expect(fresh.fairnessWeight).toBe(1);
    expect(fresh.components.map((c) => c.component)).toEqual(["conversion", "independent_feedback", "post_performance", "claim_waste"]);
    expect(fresh.components[0].explanation).toContain("neutral 50");
    const claims: Claim[] = [
      { claimId: "clm_a1", storyId: "st_1", clusterId: "cl_1", agent: "alice", intent: "meme", status: "converted", createdAt: "2026-12-28T10:00:00Z", expiresAt: "2026-12-28T10:30:00Z" },
      { claimId: "clm_a2", storyId: "st_2", clusterId: "cl_1", agent: "alice", intent: "meme", status: "expired", createdAt: "2026-12-28T10:05:00Z", expiresAt: "2026-12-28T10:35:00Z" },
    ];
    const feedback: Feedback[] = [
      // self-feedback: same agent on own claimed story (even without claimId) -> excluded
      { feedbackId: "fb_self1", storyId: "st_1", agent: "alice", reasonCode: "great", outcome: "posted", createdAt: "2026-12-28T10:10:00Z" },
      // independent feedback from another agent about alice's pick -> counts
      { feedbackId: "fb_ext1", storyId: "st_1", agent: "bob", reasonCode: "great", outcome: "posted", createdAt: "2026-12-28T10:20:00Z", postedUrl: "https://meme.example.test/1" },
    ];
    const rep = computeAgentReputation({ agent: "alice", claims, feedback, now, policy });
    expect(rep.feedback).toMatchObject({ selfExcluded: 1, independent: 1, positive: 1, negative: 0 });
    expect(rep.claims).toMatchObject({ total: 2, converted: 1, wasted: 1 });
    // conversion 50, feedback 100, perf 50, waste penalty 12.5 => 0.5*50 + 0.3*100 + 0.2*50 - 12.5 = 52.5 -> 53
    expect(rep.components.find((c) => c.component === "conversion")?.value).toBe(50);
    expect(rep.components.find((c) => c.component === "independent_feedback")?.value).toBe(100);
    expect(rep.components.find((c) => c.component === "claim_waste")?.contribution).toBe(-12.5);
    expect(rep.score).toBe(53);
    expect(rep.status).toBe("developing");
    expect(rep.feedback.selfExcluded).toBe(1);
    // Gaming detection: velocity + shared posted url + coordinated external praise.
    const burst: Feedback[] = Array.from({ length: 8 }, (_, i) => ({ feedbackId: `fb_v${i}`, storyId: `st_${i}`, agent: "carol", reasonCode: "dud", outcome: "rejected", createdAt: `2026-12-28T10:0${i}:00Z` }));
    const vFlags = detectFeedbackGaming({ feedback: burst, claims: [], now, policy });
    expect(vFlags.some((f) => f.code === "velocity_anomaly" && f.agent === "carol")).toBe(true);
    const collude: Feedback[] = [
      { feedbackId: "fb_c1", storyId: "st_9", agent: "bob", reasonCode: "great", outcome: "posted", postedUrl: "https://meme.example.test/shared", createdAt: "2026-12-28T10:00:00Z" },
      { feedbackId: "fb_c2", storyId: "st_9", agent: "carol", reasonCode: "great", outcome: "posted", postedUrl: "https://meme.example.test/shared", createdAt: "2026-12-28T10:01:00Z" },
    ];
    const cFlags = detectFeedbackGaming({ feedback: collude, claims: [], now, policy });
    const urlFlag = cFlags.find((f) => f.code === "collusion_suspected" && f.evidence.kind === "shared_posted_url");
    expect(urlFlag?.evidence.agents).toEqual(["bob", "carol"]);
    const praise: Feedback[] = ["bob", "carol", "dave"].map((agent, i) => ({ feedbackId: `fb_p${i}`, storyId: "st_10", agent, reasonCode: "great", outcome: "posted", createdAt: `2026-12-28T11:0${i}:00Z` }));
    expect(detectFeedbackGaming({ feedback: praise, claims: [], now, policy }).some((f) => f.evidence.kind === "coordinated_praise")).toBe(true);
    // Reset ignores events before resetAt -> back to neutral.
    const resetRep = computeAgentReputation({ agent: "alice", claims, feedback, reset: { agent: "alice", resetAt: "2026-12-28T12:00:00Z", resetBy: "opencode", reason: "test" }, now, policy });
    expect(resetRep.score).toBe(50);
    expect(resetRep.status).toBe("neutral");
    expect(resetRep.resetAt).toBe("2026-12-28T12:00:00Z");
    // Optional fairness weighting helper: trusted agents weigh more, weak less, neutral 1.0.
    const strongClaim: Claim = { ...claims[0], claimId: "clm_str1", storyId: "st_s1", agent: "strong" };
    const strongFeedback: Feedback = { ...feedback[1], feedbackId: "fb_str1", storyId: "st_s1" };
    const strong = computeAgentReputation({ agent: "strong", claims: [strongClaim], feedback: [strongFeedback], now, policy });
    expect(strong.score).toBeGreaterThan(fresh.score);
    expect(strong.fairnessWeight).toBeGreaterThan(fresh.fairnessWeight);
    expect(strong.fairnessWeight).toBeLessThanOrEqual(1.25);
  });

  it("excludes self-feedback from score while storing it, flags collusion/velocity to admin, and lets admin reset", async () => {
    const { store, req, keys, stories, pipeline } = await setup();
    const story = stories[0];
    const story2 = stories[1];
    const story3 = stories[2];
    // meme-agent claims story and submits self-feedback (stored, converts claim, excluded from reputation score).
    const claim = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.meme, body: { intent: "meme" } });
    expect(claim.status).toBe(200);
    const selfFb = await req("POST", "/api/v1/feedback", {
      key: keys.meme,
      body: { storyId: story.id, claimId: claim.json.claimId, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/self-1", note: "self reported success" },
    });
    expect(selfFb.status).toBe(200);
    expect(selfFb.json.recorded).toBe(true);
    // Stored but excluded: before independent feedback, reputation shows selfExcluded=1, independent=0 and neutral score.
    const beforeIndependent = await req("GET", "/api/v1/agents/meme-agent/reputation");
    expect(beforeIndependent.status).toBe(200);
    expect(beforeIndependent.json.feedback).toMatchObject({ selfExcluded: 1, independent: 0, positive: 0 });
    expect(beforeIndependent.json.score).toBe(75); // conversion 100, feedback neutral 50, perf 50 => 50+15+10 = 75
    expect(beforeIndependent.json.components.find((c: any) => c.component === "independent_feedback").explanation).toContain("1 self-feedback excluded");
    expect((await store.listFeedback()).some((f) => f.feedbackId === selfFb.json.feedbackId)).toBe(true);
    // Independent feedback from another agent about the claimed story counts toward the score.
    const extFb = await req("POST", "/api/v1/feedback", {
      key: keys.agentB,
      body: { storyId: story.id, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/independent-1", note: "independent positive signal" },
    });
    expect(extFb.status).toBe(200);
    const rep = await req("GET", "/api/v1/agents/meme-agent/reputation");
    expect(rep.json.feedback).toMatchObject({ selfExcluded: 1, independent: 1, positive: 1 });
    expect(rep.json.score).toBe(90);
    expect(rep.json.status).toBe("trusted");
    expect(rep.json.formula).toContain("0.50*conversion");
    expect(rep.json.components).toHaveLength(4);
    expect(rep.json.provenance.rule).toContain("self-feedback");
    // New agent starts neutral.
    const newbie = await req("GET", "/api/v1/agents/brand-new-agent/reputation");
    expect(newbie.status).toBe(200);
    expect(newbie.json).toMatchObject({ agent: "brand-new-agent", score: 50, status: "neutral", confidence: 0, gamingSuspected: false });
    expect(newbie.json.claims.total).toBe(0);
    // Admin reputation report + self-upvote via feedback without claimId on own claimed story is also excluded.
    const selfUpvote = await req("POST", "/api/v1/feedback", {
      key: keys.meme,
      body: { storyId: story.id, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/self-upvote", note: "upvoting own pick without claim id" },
    });
    expect(selfUpvote.status).toBe(200);
    const rep2 = await req("GET", "/api/v1/agents/meme-agent/reputation");
    expect(rep2.json.feedback).toMatchObject({ selfExcluded: 2, independent: 1 });
    expect(rep2.json.score).toBe(90); // self-upvote did not change score
    // Collusion simulation: agent-b and agent-c report the same posted URL on an unclaimed story.
    const sharedUrl = "https://meme.humza.website/p/same-url-collusion";
    for (const [agent, key, storyId] of [["agent-b", keys.agentB, story2.id], ["agent-c", keys.agentC, story2.id]] as const) {
      const r = await req("POST", "/api/v1/feedback", {
        key,
        body: { storyId, reasonCode: "great", outcome: "posted", postedUrl: sharedUrl, note: `${agent} collusion sample` },
      });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
    }
    // Velocity simulation: agent-c reaches 8 feedback items in 10 minutes (1 collusion + 7 more).
    for (let i = 0; i < 7; i++) {
      const r = await req("POST", "/api/v1/feedback", {
        key: keys.agentC,
        body: { storyId: pipeline.stories[i % pipeline.stories.length].id, reasonCode: "other", outcome: "draft", note: `velocity sample ${String.fromCharCode(107 + i)} ${i * 13} unique` },
      });
      expect(r.status, `velocity fb ${i}: ${JSON.stringify(r.json)}`).toBe(200);
    }
    const adminRep = await req("GET", "/api/v1/admin/reputation", { key: keys.admin });
    expect(adminRep.status).toBe(200);
    expect(adminRep.json.version).toBe(REPUTATION_VERSION);
    const gaming = adminRep.json.gamingFlags as any[];
    expect(gaming.some((f) => f.code === "collusion_suspected" && f.evidence.kind === "shared_posted_url" && f.evidence.postedUrl === sharedUrl && f.evidence.agents.join(",") === "agent-b,agent-c")).toBe(true);
    expect(gaming.some((f) => f.code === "velocity_anomaly" && f.agent === "agent-c" && f.evidence.maxInWindow >= 8)).toBe(true);
    const repB = await req("GET", "/api/v1/agents/agent-b/reputation");
    expect(repB.json.gamingSuspected).toBe(true);
    expect(repB.json.status).toBe("flagged");
    expect(repB.json.gamingFlags.some((f: any) => f.code === "collusion_suspected")).toBe(true);
    // Admin report requires admin.
    expect((await req("GET", "/api/v1/admin/reputation")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/reputation", { key: keys.reader })).status).toBe(403);
    // Humza/admin can reset an agent: previous events ignored -> neutral; stored feedback remains; audit recorded.
    const resetForbidden = await req("POST", "/api/v1/admin/agents/meme-agent/reputation/reset", { key: keys.meme, body: { reason: "not admin" } });
    expect(resetForbidden.status).toBe(403);
    const reset = await req("POST", "/api/v1/admin/agents/meme-agent/reputation/reset", { key: keys.admin, headers: { "X-Request-Id": "trace-reset-0001" }, body: { reason: "drill reset for reputation" } });
    expect(reset.status).toBe(200);
    expect(reset.json.ok).toBe(true);
    expect(reset.json.reset).toMatchObject({ agent: "meme-agent", resetBy: "opencode", reason: "drill reset for reputation" });
    expect(reset.json.reputation).toMatchObject({ score: 50, status: "neutral" });
    expect(reset.json.reputation.resetAt).toBeTruthy();
    const afterReset = await req("GET", "/api/v1/agents/meme-agent/reputation");
    expect(afterReset.json.score).toBe(50);
    expect(afterReset.json.resetAt).toBe(reset.json.reset.resetAt);
    expect((await store.listFeedback()).some((f) => f.feedbackId === selfFb.json.feedbackId)).toBe(true);
    const audit = await req("GET", "/api/v1/admin/audit?action=reputation.reset", { key: keys.admin });
    expect(audit.json.items.some((e: any) => e.targetId === "meme-agent" && e.actor === "opencode" && e.requestId === "trace-reset-0001")).toBe(true);
  });
});

describe("Weekly agent digest: picks, posts, top/bottom performers, claim waste, themes + digest channel (PRJ-5905)", () => {
  it("builds empty and populated digests purely for Monday-based UTC weeks", () => {
    const now = new Date("2026-12-31T09:00:00Z"); // Wednesday -> snaps to Monday 2026-12-28
    expect(mondayUtc(now).toISOString()).toBe("2026-12-28T00:00:00.000Z");
    const empty = buildWeeklyAgentDigest({ claims: [], feedback: [], now, weekStart: "2026-12-28" });
    expect(empty.version).toBe(WEEKLY_DIGEST_VERSION);
    expect(empty.empty).toBe(true);
    expect(empty.summary).toContain("No agent activity");
    expect(empty.weekStart).toBe("2026-12-28T00:00:00.000Z");
    expect(empty.weekEnd).toBe("2027-01-04T00:00:00.000Z");
    expect(empty.picks.claimsCreated).toBe(0);
    expect(empty.decisionsRequired).toEqual([]);
    const claim = (id: string, storyId: string, agent: string, status: Claim["status"], createdAt: string): Claim => ({ claimId: id, storyId, clusterId: null, agent, intent: "meme", status, createdAt, expiresAt: createdAt });
    const fb = (id: string, storyId: string, agent: string, reasonCode: Feedback["reasonCode"], outcome: Feedback["outcome"], createdAt: string, postedUrl?: string): Feedback => ({ feedbackId: id, storyId, agent, reasonCode, outcome, postedUrl, createdAt });
    const claims: Claim[] = [
      claim("clm_1", "st_a", "alpha", "converted", "2026-12-28T10:00:00Z"),
      claim("clm_2", "st_b", "alpha", "expired", "2026-12-29T10:00:00Z"),
      claim("clm_3", "st_c", "beta", "released", "2026-12-30T10:00:00Z"),
      claim("clm_4", "st_d", "beta", "active", "2026-12-31T10:00:00Z"),
      claim("clm_old", "st_old", "alpha", "converted", "2026-12-20T10:00:00Z"), // previous week -> excluded
    ];
    const feedback: Feedback[] = [
      fb("fb_1", "st_a", "alpha", "great", "posted", "2026-12-28T11:00:00Z", "https://meme.example.test/a"),
      fb("fb_2", "st_a", "beta", "great", "posted", "2026-12-28T11:05:00Z", "https://meme.example.test/a2"),
      fb("fb_3", "st_b", "alpha", "dud", "rejected", "2026-12-29T11:00:00Z"),
      fb("fb_4", "st_c", "beta", "risky", "rejected", "2026-12-30T11:00:00Z"),
      fb("fb_5", "st_b", "alpha", "dud", "rejected", "2026-12-29T12:00:00Z"),
      fb("fb_old", "st_old", "alpha", "great", "posted", "2026-12-20T12:00:00Z"),
    ];
    const stories = [
      { id: "st_a", clusterId: "cl_1", title: "Story A" },
      { id: "st_b", clusterId: "cl_2", title: "Story B" },
      { id: "st_c", clusterId: "cl_3", title: "Story C" },
    ];
    const digest = buildWeeklyAgentDigest({ claims, feedback, stories, now, weekStart: "2026-12-28" });
    expect(digest.empty).toBe(false);
    expect(digest.picks.claimsCreated).toBe(4);
    expect(digest.picks.converted).toBe(1);
    expect(digest.picks.byAgent.map((a) => a.agent)).toEqual(["alpha", "beta"]);
    expect(digest.posts).toMatchObject({ postedFeedback: 2, uniqueStories: 1, postedUrls: 2 });
    expect(digest.performers.top[0]).toMatchObject({ storyId: "st_a", title: "Story A", clusterId: "cl_1", positive: 2, negative: 0 });
    expect(digest.performers.bottom[0]).toMatchObject({ storyId: "st_b", title: "Story B", negative: 2 });
    expect(digest.duds.count).toBe(3);
    expect(digest.duds.byReason).toMatchObject({ dud: 2, risky: 1 });
    expect(digest.claimWaste).toMatchObject({ wasted: 2, converted: 1, total: 4, wasteRate: 0.5, activeUnconverted: 1 });
    expect(digest.feedbackThemes).toMatchObject({ total: 5, topTheme: "dud" });
    expect(digest.feedbackThemes.byReason).toMatchObject({ great: 2, dud: 2, risky: 1 });
    expect(digest.feedbackThemes.byOutcome).toMatchObject({ posted: 2, rejected: 3 });
    expect(digest.needsAttention.length).toBeGreaterThan(0);
    expect(digest.decisionsRequired.map((d) => d.code)).toEqual(expect.arrayContaining(["high_claim_waste"]));
    expect(digest.summary).toContain("4 claim(s)");
    expect(digest.summary).toContain("2 post(s)");
    // Claims with no posts at all produce the no_posts decision.
    const noPosts = buildWeeklyAgentDigest({ claims: [claims[0]], feedback: [], now, weekStart: "2026-12-28" });
    expect(noPosts.decisionsRequired.map((d) => d.code)).toContain("no_posts_with_claims");
    expect(noPosts.duds.count).toBe(0);
  });

  it("serves admin weekly digest, sends it idempotently through the digest webhook channel, and schedules via runWeeklyDigest", async () => {
    const sentBodies: string[] = [];
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      sentBodies.push(String(init?.body ?? ""));
      return new Response("ok", { status: 200 });
    };
    const { store, req, keys, stories } = await setup({ env: { WEEKLY_DIGEST_RECIPIENT: "operator" }, fetchImpl });
    // Real data in current week: claim + posted feedback + topped performer.
    const story = stories[0];
    const c1 = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.meme, body: { intent: "meme" } });
    expect(c1.status).toBe(200);
    const f1 = await req("POST", "/api/v1/feedback", { key: keys.meme, body: { storyId: story.id, claimId: c1.json.claimId, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/digest-1", note: "posted digest story" } });
    expect(f1.status).toBe(200);
    // Admin-only endpoints.
    expect((await req("GET", "/api/v1/admin/digest/weekly?weekStart=2026-12-28")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/digest/weekly?weekStart=2026-12-28", { key: keys.reader })).status).toBe(403);
    const digest = await req("GET", "/api/v1/admin/digest/weekly?weekStart=2026-12-28", { key: keys.admin });
    expect(digest.status).toBe(200);
    expect(digest.json.version).toBe(WEEKLY_DIGEST_VERSION);
    expect(digest.json.empty).toBe(false);
    expect(digest.json.picks.claimsCreated).toBe(1);
    expect(digest.json.posts.postedFeedback).toBe(1);
    expect(digest.json.performers.top[0]).toMatchObject({ storyId: story.id, title: story.title, positive: 1 });
    expect(digest.json.summary).toContain("1 claim(s)");
    // Empty week query says so explicitly.
    const empty = await req("GET", "/api/v1/admin/digest/weekly?weekStart=2026-12-21", { key: keys.admin });
    expect(empty.json.empty).toBe(true);
    expect(empty.json.summary).toContain("No agent activity");
    // Subscription for operator agent (enabled + verified) receives digest through the existing delivery pipeline.
    await store.saveSubscription(makeSubscription("operator"));
    expect((await req("POST", "/api/v1/admin/digest/weekly/send", { body: { weekStart: "2026-12-28" } })).status).toBe(401);
    const sent = await req("POST", "/api/v1/admin/digest/weekly/send", { key: keys.admin, body: { weekStart: "2026-12-28" } });
    expect(sent.status).toBe(200);
    expect(sent.json).toMatchObject({ sent: true, skipped: false, deliveries: 1, weekStart: "2026-12-28T00:00:00.000Z" });
    expect(sent.json.eventIds).toHaveLength(1);
    expect(sent.json.digest.posts.postedFeedback).toBe(1);
    const ev = await store.getEvent(sent.json.eventIds[0]);
    expect(ev?.type).toBe("subscription.digest");
    const payloadData = (ev?.payload as any).data;
    expect(payloadData.mode).toBe("weekly");
    expect(payloadData.weeklyDigest).toMatchObject({ weekStart: "2026-12-28T00:00:00.000Z", empty: false });
    expect(payloadData.weeklyDigest.summary).toContain("1 claim(s)");
    expect(payloadData.weeklyDigest.digest.performers.top[0].storyId).toBe(story.id);
    // Process pending delivery via existing webhook processor -> request hits subscription URL with weekly digest payload.
    const processed = await req("POST", "/api/v1/admin/webhooks/process", { key: keys.admin });
    expect(processed.status).toBe(200);
    expect(sentBodies.some((b) => b.includes('"weeklyDigest"') && b.includes('"weekly"'))).toBe(true);
    // Idempotent per week: second send skipped; force=true resends.
    const dup = await req("POST", "/api/v1/admin/digest/weekly/send", { key: keys.admin, body: { weekStart: "2026-12-28" } });
    expect(dup.json).toMatchObject({ sent: false, skipped: true, reason: "already_sent", deliveries: 0 });
    const forced = await req("POST", "/api/v1/admin/digest/weekly/send", { key: keys.admin, body: { weekStart: "2026-12-28", force: true } });
    expect(forced.json).toMatchObject({ sent: true, skipped: false, deliveries: 1 });
    const audit = await req("GET", "/api/v1/admin/audit?action=digest.weekly_sent", { key: keys.admin });
    expect(audit.json.items.length).toBeGreaterThanOrEqual(2);
    expect(audit.json.items.some((e: any) => e.meta?.forced === true)).toBe(true);

    // Scheduled helper: non-Monday skips, Monday sends previous week, repeat is deduped.
    const schedStore = new MemoryStore();
    await schedStore.saveSubscription(makeSubscription("operator"));
    const prevWeekClaims: Claim[] = [
      { claimId: "clm_prev1", storyId: "st_prev1", clusterId: "cl_prev", agent: "alpha", intent: "meme", status: "converted", createdAt: "2026-12-22T10:00:00Z", expiresAt: "2026-12-22T10:30:00Z" },
    ];
    const prevWeekFeedback: Feedback[] = [
      { feedbackId: "fb_prev1", storyId: "st_prev1", claimId: "clm_prev1", agent: "alpha", reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.example/p/prev-1", createdAt: "2026-12-22T11:00:00Z" },
    ];
    // Save directly via store methods (digest only needs claims/feedback).
    for (const c of prevWeekClaims) {
      // MemoryStore has no public claim setter other than saveClaim, use it.
      await schedStore.saveClaim(c);
    }
    for (const f of prevWeekFeedback) await schedStore.addFeedback(f);
    const env = { WEEKLY_DIGEST_RECIPIENT: "operator" };
    const wednesday = await runWeeklyDigest({ store: schedStore, env, now: () => new Date("2026-12-30T08:00:00Z"), fetchImpl });
    expect(wednesday.skipped).toBe(true);
    expect(wednesday.reason).toBe("not_monday");
    expect(wednesday.deliveries).toBe(0);
    const monday = await runWeeklyDigest({ store: schedStore, env, now: () => new Date("2026-12-28T08:00:00Z"), fetchImpl });
    expect(monday.skipped).toBe(false);
    expect(monday.digest.weekStart).toBe("2026-12-21T00:00:00.000Z");
    expect(monday.digest.picks.claimsCreated).toBe(1);
    expect(monday.digest.posts.postedFeedback).toBe(1);
    expect(monday.deliveries).toBe(1);
    expect(monday.eventIds).toHaveLength(1);
    const schedEvent = await schedStore.getEvent(monday.eventIds[0]);
    expect((schedEvent?.payload as any).data.mode).toBe("weekly");
    expect((schedEvent?.payload as any).data.weeklyDigest.weekStart).toBe("2026-12-21T00:00:00.000Z");
    const again = await runWeeklyDigest({ store: schedStore, env, now: () => new Date("2026-12-28T08:10:00Z"), fetchImpl });
    expect(again.skipped).toBe(true);
    expect(again.reason).toBe("already_sent");
    const schedAudit = await schedStore.listAuditEvents(50);
    expect(schedAudit.some((e) => e.action === "digest.weekly_sent" && e.actor === "system")).toBe(true);
  });
});
