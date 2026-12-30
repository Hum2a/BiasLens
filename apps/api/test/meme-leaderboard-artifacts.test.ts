import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  MEME_LEADERBOARD_VERSION,
  buildMemeabilityLeaderboard,
  resolveLeaderboardWindow,
  MEME_ARTIFACT_VERSION,
  MEME_ARTIFACT_STATUSES,
  MemeArtifactInputSchema,
  buildMemeArtifactRecords,
  publicMemeArtifactView,
  isMemeArtifactExpired,
  type MemeArtifactInput,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

function clusterFixture(id: string, opts: { ageMinutes: number; meme: number; spread?: number; risk?: number; lifecycle?: string; title?: string }): any {
  const lastSeenAt = new Date(NOW.getTime() - opts.ageMinutes * 60_000).toISOString();
  const repId = `st_${id.replace(/^cl_/, "")}`;
  return {
    id,
    representativeHeadline: opts.title ?? `Headline for ${id}`,
    representativeArticleId: repId,
    articleIds: [repId],
    sourceIds: ["src-a"],
    firstSeenAt: lastSeenAt,
    lastSeenAt,
    lifecycle: opts.lifecycle ?? "active",
    topics: ["politics"],
    bias: { median: 0, min: -30, max: 30, spread: opts.spread ?? 20, bySource: { "src-a": 0 } },
    scores: { memeability: opts.meme, virality: 50, freshness: 60, risk: opts.risk ?? 10, diversity: 30 },
    summary: "Summary",
    summaryStale: false,
    confidence: 0.8,
  };
}
function storyFixture(id: string, title: string): any {
  return { id, sourceId: "src-a", title, excerpt: null, topics: ["politics"] };
}

describe("Memeability leaderboard (PRJ-5969)", () => {
  it("recomputes 1h/24h/week windows, spread bonus, risk exclusion and format filter deterministically", () => {
    expect(MEME_LEADERBOARD_VERSION).toBe("memeability-leaderboard-v1");
    expect(resolveLeaderboardWindow(undefined)).toBe("24h");
    expect(resolveLeaderboardWindow("1h")).toBe("1h");
    expect(resolveLeaderboardWindow("hour")).toBe("1h");
    expect(resolveLeaderboardWindow("week")).toBe("week");
    expect(resolveLeaderboardWindow("7d")).toBe("week");
    expect(resolveLeaderboardWindow("bogus")).toBe("24h");
    const clusters = [
      clusterFixture("cl_recent", { ageMinutes: 10, meme: 80, spread: 40, title: "Council approves budget plan" }),
      clusterFixture("cl_3h", { ageMinutes: 180, meme: 70, spread: 10, title: "Mayor opens new library" }),
      clusterFixture("cl_3d", { ageMinutes: 3 * 24 * 60, meme: 90, spread: 80, title: "Election result shocks council" }),
      clusterFixture("cl_risky", { ageMinutes: 20, meme: 99, spread: 50, risk: 75 }),
      clusterFixture("cl_archived", { ageMinutes: 20, meme: 99, lifecycle: "archived" }),
      clusterFixture("cl_old", { ageMinutes: 8 * 24 * 60, meme: 95 }),
    ];
    const stories = new Map<string, any>(clusters.map((c) => [c.representativeArticleId, storyFixture(c.representativeArticleId, c.representativeHeadline)]));
    const day = buildMemeabilityLeaderboard({ clusters, storiesById: stories, now: NOW, window: "24h" });
    expect(day.version).toBe(MEME_LEADERBOARD_VERSION);
    expect(day.generatedAt).toBe(NOW.toISOString());
    expect(day.window).toMatchObject({ key: "24h", hours: 24, label: "Last 24 hours", to: NOW.toISOString() });
    expect(day.items.map((i) => i.clusterId)).toEqual(["cl_recent", "cl_3h"]);
    expect(day.items[0]).toMatchObject({
      rank: 1,
      clusterId: "cl_recent",
      memeability: 80,
      biasSpread: 40,
      spreadBonus: 4,
      spreadBonusIndicator: "medium",
      leaderboardScore: 84,
      clusterUrl: "/api/v1/clusters/cl_recent/bundle",
      storyUrl: "/api/v1/stories/st_recent",
      sourceCount: 1,
      memberCount: 1,
    });
    expect(day.items[1]).toMatchObject({ rank: 2, clusterId: "cl_3h", spreadBonus: 1, spreadBonusIndicator: "low", leaderboardScore: 71 });
    expect(day.items.every((i) => i.risk !== null && i.risk < 60)).toBe(true);
    expect(day.items.every((i) => i.suggestedFormats.length > 0 && i.suggestedFormats.includes(i.topFormat!))).toBe(true);
    expect(day.emptyState.empty).toBe(false);
    expect(day.notes.join(" ")).toMatch(/not a verdict/i);
    // 1h window only includes the 10m-old cluster.
    const hour = buildMemeabilityLeaderboard({ clusters, storiesById: stories, now: NOW, window: "1h" });
    expect(hour.items.map((i) => i.clusterId)).toEqual(["cl_recent"]);
    expect(hour.window).toMatchObject({ key: "1h", hours: 1 });
    // week includes 3d-old cluster and ranks it first due to higher score; old/risky/archived excluded.
    const week = buildMemeabilityLeaderboard({ clusters, storiesById: stories, now: NOW, window: "week" });
    expect(week.items.map((i) => i.clusterId)).toEqual(["cl_3d", "cl_recent", "cl_3h"]);
    expect(week.items[0]).toMatchObject({ memeability: 90, spreadBonus: 8, spreadBonusIndicator: "high", leaderboardScore: 98 });
    // includeRisky adds risky cluster but not archived/old.
    const risky = buildMemeabilityLeaderboard({ clusters, storiesById: stories, now: NOW, window: "24h", excludeHighRisk: false });
    expect(risky.items.map((i) => i.clusterId)).toEqual(["cl_risky", "cl_recent", "cl_3h"]);
    // minMeme filter, limit and format filter.
    expect(buildMemeabilityLeaderboard({ clusters, storiesById: stories, now: NOW, minMeme: 80 }).items.map((i) => i.clusterId)).toEqual(["cl_recent"]);
    expect(buildMemeabilityLeaderboard({ clusters, storiesById: stories, now: NOW, limit: 1 }).items).toHaveLength(1);
    const fmt = buildMemeabilityLeaderboard({ clusters, storiesById: stories, now: NOW, format: "headline-remix" });
    expect(fmt.formatFilter).toBe("headline-remix");
    expect(fmt.items.every((i) => i.suggestedFormats.includes("headline-remix"))).toBe(true);
    // Empty window honest empty state.
    const empty = buildMemeabilityLeaderboard({ clusters: [clusterFixture("cl_old", { ageMinutes: 100 * 24 * 60, meme: 90 })], storiesById: {}, now: NOW });
    expect(empty.items).toEqual([]);
    expect(empty.emptyState).toMatchObject({ empty: true, code: "EMPTY_WINDOW" });
    expect(empty.emptyState.message).toMatch(/last 24 hours/i);
  });

  it("exposes the public leaderboard endpoint with validation, caching and empty state", async () => {
    const clock = { now: NOW };
    const sandbox = await createSandbox({ now: () => clock.now });
    const res = await sandbox.req("GET", "/api/v1/leaderboards/memeability?window=24h&limit=5");
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBeTruthy();
    expect(res.json).toMatchObject({ version: MEME_LEADERBOARD_VERSION, endpoint: "GET /api/v1/leaderboards/memeability", window: { key: "24h", hours: 24 }, formatFilter: null });
    expect(res.json.items.length).toBeGreaterThan(0);
    expect(res.json.items.length).toBeLessThanOrEqual(5);
    expect(res.json.items[0].rank).toBe(1);
    expect(res.json.items[0]).toHaveProperty("spreadBonusIndicator");
    expect(res.json.items[0]).toHaveProperty("suggestedFormats");
    expect(res.json.items.every((i: any) => i.risk === null || i.risk < 60)).toBe(true);
    const cached = await sandbox.req("GET", "/api/v1/leaderboards/memeability?window=24h&limit=5", { headers: { "If-None-Match": res.headers.get("etag")! } });
    expect(cached.status).toBe(304);
    // Query validation / filters.
    expect((await sandbox.req("GET", "/api/v1/leaderboards/memeability?format=not-a-format")).status).toBe(400);
    expect((await sandbox.req("GET", "/api/v1/leaderboards/memeability?limit=0")).status).toBe(400);
    expect((await sandbox.req("GET", "/api/v1/leaderboards/memeability?minMeme=101")).status).toBe(400);
    const filtered = await sandbox.req("GET", "/api/v1/leaderboards/memeability?format=two-panel-pov&limit=100&minMeme=0");
    expect(filtered.status).toBe(200);
    expect(filtered.json.formatFilter).toBe("two-panel-pov");
    expect(filtered.json.items.every((i: any) => i.suggestedFormats.includes("two-panel-pov"))).toBe(true);
    const risky = await sandbox.req("GET", "/api/v1/leaderboards/memeability?includeRisky=true&limit=100");
    expect(risky.status).toBe(200);
    expect(risky.json.excludeHighRisk).toBe(false);
    // Empty window after time advances far beyond seeded stories.
    clock.now = new Date(NOW.getTime() + 400 * 86_400_000);
    const empty = await sandbox.req("GET", "/api/v1/leaderboards/memeability?window=1h");
    expect(empty.status).toBe(200);
    expect(empty.json.items).toEqual([]);
    expect(empty.json.emptyState).toMatchObject({ empty: true, code: "EMPTY_WINDOW" });
  });
});

describe("Meme jobs/artifacts and headline/cluster lineage (PRJ-6059)", () => {
  const validInput: MemeArtifactInput = {
    storyId: "st_abc123",
    clusterId: "cl_abc123",
    briefId: "br_abc123",
    templateId: "headline-remix",
    templateVersion: "2.0",
    caption: "Budget meeting goes sideways",
    captionVariantId: "v1",
    captionStyle: "dry",
    modelVersion: "deterministic-v1",
    r2Keys: ["meme-artifacts/2026/abc.png"],
    dimensions: { width: 1080, height: 1080 },
    licence: { templateLicence: "original-layout-cc0", sourceAttribution: "BBC News", sourceUrl: "https://news.example/a", rightsNote: "original layout" },
    attribution: "Headline: Test / BBC News",
    sourceStoryIds: ["st_def456"],
    expiryDays: 7,
  };

  it("validates inputs, builds deterministic job/artifact records, expiry and public redaction", () => {
    expect(MEME_ARTIFACT_VERSION).toBe("meme-artifact-v1");
    expect(MEME_ARTIFACT_STATUSES).toEqual(["pending", "approved", "rejected", "quarantined"]);
    expect(MemeArtifactInputSchema.safeParse(validInput).success).toBe(true);
    for (const bad of [
      { ...validInput, storyId: "bad" },
      { ...validInput, dimensions: { width: 10, height: 10 } },
      { ...validInput, r2Keys: ["../secret.png"] },
      { ...validInput, r2Keys: ["bad key with spaces"] },
      { ...validInput, expiryDays: 999 },
      { ...validInput, caption: "" },
      { ...validInput, licence: { templateLicence: "", sourceAttribution: "" } },
      { ...validInput, sourceUrl: "not-a-url" },
    ]) {
      expect(MemeArtifactInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    const ctx = { agent: "meme-agent", now: NOW, clusterId: "cl_abc123", clusterStoryIds: ["st_abc123", "st_member1"], sourceUrlFallback: "https://fallback.example/story" };
    const { job, artifact } = buildMemeArtifactRecords(validInput, ctx);
    expect(job).toMatchObject({ version: "meme-job-v1", jobId: expect.stringMatching(/^mj_[0-9a-f]{16}$/), storyId: "st_abc123", clusterId: "cl_abc123", agent: "meme-agent", templateId: "headline-remix", status: "completed", error: null, createdAt: NOW.toISOString(), completedAt: NOW.toISOString() });
    expect(artifact).toMatchObject({
      version: MEME_ARTIFACT_VERSION,
      artifactId: expect.stringMatching(/^ma_[0-9a-f]{16}$/),
      jobId: job.jobId,
      storyId: "st_abc123",
      clusterId: "cl_abc123",
      briefId: "br_abc123",
      claimId: null,
      templateId: "headline-remix",
      templateVersion: "2.0",
      inputStoryIds: ["st_abc123", "st_member1", "st_def456"],
      inputClusterIds: ["cl_abc123"],
      caption: "Budget meeting goes sideways",
      captionVariantId: "v1",
      captionStyle: "dry",
      modelVersion: "deterministic-v1",
      r2Keys: ["meme-artifacts/2026/abc.png"],
      dimensions: { width: 1080, height: 1080 },
      moderationStatus: "pending",
      moderationReason: null,
      attribution: "Headline: Test / BBC News",
      sourceUrl: "https://news.example/a",
      agent: "meme-agent",
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      expiresAt: new Date(NOW.getTime() + 7 * 86_400_000).toISOString(),
    });
    expect(job.artifactId).toBe(artifact.artifactId);
    // Deterministic ids for same payload/time; defaults applied when optional fields absent.
    expect(buildMemeArtifactRecords(validInput, ctx)).toEqual({ job, artifact });
    const defaults = buildMemeArtifactRecords({ ...validInput, templateVersion: undefined, modelVersion: undefined, expiryDays: undefined, r2Keys: undefined, sourceStoryIds: undefined, captionVariantId: undefined, captionStyle: undefined, briefId: undefined, sourceUrl: undefined, licence: { templateLicence: "cc0", sourceAttribution: "Source" }, attribution: "Source attribution" }, ctx);
    expect(defaults.artifact).toMatchObject({ templateVersion: "1.0", modelVersion: "deterministic-v1", r2Keys: [], expiresAt: new Date(NOW.getTime() + 30 * 86_400_000).toISOString(), sourceUrl: "https://fallback.example/story", captionVariantId: null, captionStyle: null, briefId: null });
    expect(defaults.artifact.inputStoryIds).toEqual(["st_abc123", "st_member1"]);
    // Expiry and public view redaction.
    expect(isMemeArtifactExpired(artifact, NOW)).toBe(false);
    expect(isMemeArtifactExpired(artifact, new Date(NOW.getTime() + 8 * 86_400_000))).toBe(true);
    const pub = publicMemeArtifactView(artifact, NOW);
    expect(pub).toMatchObject({ r2KeyCount: 1, hasStorage: true, expired: false });
    expect((pub as any).r2Keys).toBeUndefined();
    expect(JSON.stringify(pub)).not.toContain("meme-artifacts/2026/abc.png");
  });

  it("creates/gets/lists artifacts with lineage and admin moderation visibility rules", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const story = sandbox.pipeline.stories[0];
    const cluster = sandbox.pipeline.clusters.find((c) => c.articleIds.includes(story.id)) ?? sandbox.pipeline.clusters[0];
    const clusterStory = sandbox.pipeline.stories.find((s) => s.id === cluster.articleIds[0])!;
    const body = {
      storyId: clusterStory.id,
      clusterId: cluster.id,
      templateId: "headline-remix",
      templateVersion: "2.0",
      caption: "Budget meeting goes sideways",
      dimensions: { width: 1080, height: 1080 },
      r2Keys: ["meme-artifacts/2026/artifact-1.png"],
      licence: { templateLicence: "original-layout-cc0", sourceAttribution: "BBC News", sourceUrl: clusterStory.canonicalUrl },
      attribution: `Headline: ${clusterStory.title} / BBC News`,
      sourceStoryIds: cluster.articleIds,
      expiryDays: 14,
      captionVariantId: "v1",
      captionStyle: "dry",
    };
    // Auth/scope: no key 401, reader 403, agent (handoff:write) 201.
    expect((await sandbox.req("POST", "/api/v1/meme-artifacts", { body })).status).toBe(401);
    expect((await sandbox.req("POST", "/api/v1/meme-artifacts", { key: sandbox.keys.reader, body })).status).toBe(403);
    const created = await sandbox.req("POST", "/api/v1/meme-artifacts", { key: sandbox.keys.agent, headers: { "X-Request-Id": "trace-meme-art-01" }, body });
    expect(created.status).toBe(201);
    expect(created.json.version).toBe(MEME_ARTIFACT_VERSION);
    const artifact = created.json.artifact;
    const job = created.json.job;
    const artifactId = artifact.artifactId;
    expect(artifactId).toMatch(/^ma_[0-9a-f]{16}$/);
    expect(artifact).toMatchObject({ jobId: job.jobId, storyId: clusterStory.id, clusterId: cluster.id, templateId: "headline-remix", templateVersion: "2.0", moderationStatus: "pending", r2KeyCount: 1, hasStorage: true, expired: false, modelVersion: "deterministic-v1" });
    expect(artifact.r2Keys).toBeUndefined();
    expect(created.text).not.toContain("meme-artifacts/2026/artifact-1.png");
    expect(artifact.inputStoryIds).toEqual(expect.arrayContaining([clusterStory.id, ...cluster.articleIds]));
    expect(artifact.inputClusterIds).toEqual([cluster.id]);
    expect(job).toMatchObject({ status: "completed", artifactId, createdAt: NOW.toISOString(), completedAt: NOW.toISOString() });
    expect(created.json.lineage).toMatchObject({
      version: MEME_ARTIFACT_VERSION,
      artifactId,
      story: { id: clusterStory.id, title: clusterStory.title, sourceId: clusterStory.sourceId },
      cluster: { id: cluster.id, representativeHeadline: cluster.representativeHeadline, clusterUrl: `/api/v1/clusters/${cluster.id}/bundle`, sourceCount: cluster.sourceIds.length, memberCount: cluster.articleIds.length },
      inputs: { storyIds: artifact.inputStoryIds, clusterIds: [cluster.id], briefId: null, claimId: null },
      template: { id: "headline-remix", version: "2.0" },
      caption: { caption: "Budget meeting goes sideways", variantId: "v1", style: "dry" },
      modelVersion: "deterministic-v1",
      attribution: body.attribution,
      expired: false,
      warning: expect.stringMatching(/does not imply endorsement/i),
    });
    // Stored artifact retains R2 keys; job stored.
    expect((await sandbox.store.getMemeArtifact(artifactId))?.r2Keys).toEqual(["meme-artifacts/2026/artifact-1.png"]);
    expect((await sandbox.store.getMemeJob(job.jobId))?.artifactId).toBe(artifactId);
    const audits = await sandbox.store.listAuditEvents(500);
    expect(audits.some((e) => e.action === "meme.artifact_created" && e.targetId === artifactId && e.meta.jobId === job.jobId && e.meta.r2KeyCount === 1)).toBe(true);

    // Public get/list + story alias.
    const got = await sandbox.req("GET", `/api/v1/meme-artifacts/${artifactId}`);
    expect(got.status).toBe(200);
    expect(got.json).toMatchObject({ version: MEME_ARTIFACT_VERSION, artifact: { artifactId, moderationStatus: "pending" }, moderation: { status: "pending", reason: null }, endpoint: "GET /api/v1/meme-artifacts/:id" });
    expect(got.text).not.toContain("meme-artifacts/2026/artifact-1.png");
    const byStory = await sandbox.req("GET", `/api/v1/meme-artifacts?storyId=${clusterStory.id}`);
    expect(byStory.status).toBe(200);
    expect(byStory.json.items.some((a: any) => a.artifactId === artifactId)).toBe(true);
    const viaStory = await sandbox.req("GET", `/api/v1/stories/${clusterStory.id}/meme-artifacts`);
    expect(viaStory.status).toBe(200);
    expect(viaStory.json.items.some((a: any) => a.artifactId === artifactId)).toBe(true);
    expect((await sandbox.req("GET", `/api/v1/meme-artifacts/ma_missing`)).status).toBe(404);
    expect((await sandbox.req("GET", "/api/v1/meme-artifacts?status=bogus")).status).toBe(400);
    expect((await sandbox.req("GET", "/api/v1/meme-artifacts?limit=0")).status).toBe(400);
    // Validation: unknown story 404, mismatched cluster 400, invalid input 400, duplicate 409.
    expect((await sandbox.req("POST", "/api/v1/meme-artifacts", { key: sandbox.keys.agent, body: { ...body, storyId: "st_missing" } })).status).toBe(404);
    expect((await sandbox.req("POST", "/api/v1/meme-artifacts", { key: sandbox.keys.agent, body: { ...body, clusterId: "cl_other" } })).status).toBe(400);
    expect((await sandbox.req("POST", "/api/v1/meme-artifacts", { key: sandbox.keys.agent, body: { ...body, storyId: "bad-id" } })).status).toBe(400);
    expect((await sandbox.req("POST", "/api/v1/meme-artifacts", { key: sandbox.keys.agent, body: { ...body, dimensions: { width: 10, height: 10 } } })).status).toBe(400);
    expect((await sandbox.req("POST", "/api/v1/meme-artifacts", { key: sandbox.keys.agent, body: { ...body, r2Keys: ["../escape.png"] } })).status).toBe(400);
    expect((await sandbox.req("POST", "/api/v1/meme-artifacts", { key: sandbox.keys.agent, body })).status).toBe(409); // same payload/time -> deterministic duplicate id

    // A meme may not put words in a public figure's mouth, or show a made picture of them (PRJ-6186).
    expect(artifact.disclosure).toMatchObject({ satire: false, aiGenerated: false, label: "Meme. Not a news report." });
    const send = (extra: object) => sandbox.req("POST", "/api/v1/meme-artifacts", { key: sandbox.keys.agent, body: { ...body, ...extra } });
    const faked = await send({ caption: 'Prime Minister: "I have never bought milk"' });
    expect(faked.status).toBe(400);
    expect(faked.text).toContain("INVENTED_QUOTE");
    expect((await send({ caption: "Satire: a quiet day", depiction: { aiGenerated: true, realPerson: true } })).text).toContain("FAKE_LIKENESS");
    const satire = await send({ caption: 'Satire: Prime Minister says "I have never bought milk"', depiction: { aiGenerated: true } });
    expect(satire.status).toBe(201);
    expect((await sandbox.req("GET", `/api/v1/meme-artifacts/${satire.json.artifact.artifactId}`)).json.artifact.disclosure).toMatchObject({ satire: true, aiGenerated: true, label: "Satire. These words are made up. Made with AI." });
    const check = (text: string, storyId?: string) => sandbox.req("POST", "/api/v1/captions/validate", { body: { text, storyId } });
    await sandbox.store.upsertStoriesAndClusters([{ ...clusterStory, title: "PM says 'we will fix the roads' after pothole row" }], []);
    expect((await check('PM says "we will fix the roads"')).text).toContain("INVENTED_QUOTE");
    expect((await check('PM says "we will fix the roads"', clusterStory.id)).json).toMatchObject({ ok: true, disclosure: { label: "Meme. Not a news report." } });

    // Admin moderation: auth, approve visibility, audit, reject hides from public, invalid/unknown errors.
    expect((await sandbox.req("POST", `/api/v1/admin/meme-artifacts/${artifactId}/moderate`, { body: { status: "approved" } })).status).toBe(401);
    expect((await sandbox.req("POST", `/api/v1/admin/meme-artifacts/${artifactId}/moderate`, { key: sandbox.keys.reader, body: { status: "approved" } })).status).toBe(403);
    const approved = await sandbox.req("POST", `/api/v1/admin/meme-artifacts/${artifactId}/moderate`, { key: sandbox.keys.admin, body: { status: "approved", reason: "Rights + attribution checked" } });
    expect(approved.status).toBe(200);
    expect(approved.json).toMatchObject({ version: MEME_ARTIFACT_VERSION, artifact: { artifactId, moderationStatus: "approved", moderationReason: "Rights + attribution checked" }, moderatedBy: "opencode", moderatedAt: NOW.toISOString() });
    expect((await sandbox.req("GET", `/api/v1/meme-artifacts/${artifactId}`)).json.moderation).toEqual({ status: "approved", reason: "Rights + attribution checked", updatedAt: NOW.toISOString() });
    const rejected = await sandbox.req("POST", `/api/v1/admin/meme-artifacts/${artifactId}/moderate`, { key: sandbox.keys.admin, body: { status: "rejected", reason: "Publisher image not licensed" } });
    expect(rejected.status).toBe(200);
    expect(rejected.json.artifact).toMatchObject({ moderationStatus: "rejected", moderationReason: "Publisher image not licensed" });
    expect((await sandbox.req("GET", `/api/v1/meme-artifacts/${artifactId}`)).status).toBe(404);
    expect((await sandbox.req("GET", `/api/v1/meme-artifacts?storyId=${clusterStory.id}`)).json.items.some((a: any) => a.artifactId === artifactId)).toBe(false);
    const allAudits = await sandbox.store.listAuditEvents(1000);
    expect(allAudits.some((e) => e.action === "meme.artifact_moderated" && e.targetId === artifactId && e.meta.previousStatus === "pending" && e.meta.status === "approved" && e.meta.reason === "Rights + attribution checked")).toBe(true);
    expect((await sandbox.req("POST", `/api/v1/admin/meme-artifacts/${artifactId}/moderate`, { key: sandbox.keys.admin, body: { status: "bad" } })).status).toBe(400);
    expect((await sandbox.req("POST", `/api/v1/admin/meme-artifacts/ma_missing/moderate`, { key: sandbox.keys.admin, body: { status: "approved" } })).status).toBe(404);

    const migration = readFileSync(path.join(root, "migrations/0031_meme_jobs_artifacts.sql"), "utf8");
    for (const term of ["PRJ-6059", "CREATE TABLE IF NOT EXISTS meme_jobs", "CREATE TABLE IF NOT EXISTS meme_artifacts", "r2_keys_json", "moderation_status", "licence_json", "expires_at"]) expect(migration).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0031_meme_jobs_artifacts");
    const boardDoc = readFileSync(path.join(root, "docs/ops/MEME_LEADERBOARD.md"), "utf8");
    for (const term of ["PRJ-5969", "memeability-leaderboard-v1", "GET /api/v1/leaderboards/memeability", "1h", "24h", "week", "spreadBonus", "spreadBonusIndicator", "includeRisky", "UNKNOWN_FORMAT", "suggestedFormats", "EMPTY_WINDOW", "clusterUrl", "Limits / gaps"]) expect(boardDoc).toContain(term);
    const artifactDoc = readFileSync(path.join(root, "docs/ops/MEME_ARTIFACTS.md"), "utf8");
    for (const term of ["PRJ-6059", "meme-artifact-v1", "meme-job-v1", "0031_meme_jobs_artifacts", "meme_jobs", "meme_artifacts", "POST /api/v1/meme-artifacts", "GET /api/v1/meme-artifacts/:id", "GET /api/v1/meme-artifacts", "POST /api/v1/admin/meme-artifacts/:id/moderate", "ARTIFACT_EXISTS", "r2KeyCount", "meme.artifact_created", "meme.artifact_moderated", "does not imply publisher endorsement", "Limits / gaps"]) expect(artifactDoc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5969", "PRJ-6059", "memeability-leaderboard-v1", "meme-artifact-v1", "0031_meme_jobs_artifacts", "MEME_LEADERBOARD.md", "MEME_ARTIFACTS.md"]) expect(changelog).toContain(term);
  });
});
