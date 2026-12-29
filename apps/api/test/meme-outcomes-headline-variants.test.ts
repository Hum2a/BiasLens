import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  MEME_OUTCOME_VERSION,
  MEME_OUTCOME_STATES,
  PERFORMANCE_BUCKETS,
  MemeOutcomeInputSchema,
  computePerformanceBucket,
  buildMemeOutcome,
  publicMemeOutcomeView,
  buildOutcomeCalibration,
  HEADLINE_VARIANT_VERSION,
  HEADLINE_VARIANT_DEFAULT_THRESHOLD,
  normaliseArticleUrl,
  headlineLedgerSimilarity,
  groupHeadlineVariants,
  SOURCE_REGISTRY_SEED,
} from "@biaslens/shared";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Meme outcome feedback loop (PRJ-5973)", () => {
  it("validates input, computes coarse buckets (never exact vanity callouts), deterministic ids and redacts metrics publicly", () => {
    expect(MEME_OUTCOME_VERSION).toBe("meme-outcome-v1");
    expect(MEME_OUTCOME_STATES).toEqual(["drafted", "posted", "performed", "flopped"]);
    expect(PERFORMANCE_BUCKETS).toEqual(["unrated", "flopped", "steady", "performed"]);
    const base = { storyId: "st_abc123", state: "written" };
    expect(MemeOutcomeInputSchema.safeParse({ storyId: "st_abc123", state: "drafted" }).success).toBe(true);
    expect(MemeOutcomeInputSchema.safeParse({ storyId: "st_abc123", state: "posted" }).success).toBe(false);
    expect(MemeOutcomeInputSchema.safeParse({ storyId: "st_abc123", state: "performed", postedUrl: "https://meme.humza.website/p/1" }).success).toBe(true);
    expect(MemeOutcomeInputSchema.safeParse({ storyId: "st_abc123", state: "flopped", postedUrl: "https://meme.humza.website/p/1", metrics: { views: 1000, likes: 1 } }).success).toBe(true);
    for (const bad of [
      base,
      { storyId: "bad", state: "drafted" },
      { storyId: "st_abc123", state: "posted", postedUrl: "not-a-url" },
      { storyId: "st_abc123", state: "posted", postedUrl: "https://meme.humza.website/p/1", metrics: { views: -1 } },
      { storyId: "st_abc123", state: "posted", postedUrl: "https://meme.humza.website/p/1", note: "x".repeat(501) },
    ]) {
      expect(MemeOutcomeInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }

    // Buckets
    expect(computePerformanceBucket({ state: "drafted" })).toBe("unrated");
    expect(computePerformanceBucket({ state: "posted" })).toBe("unrated");
    expect(computePerformanceBucket({ state: "performed" })).toBe("performed");
    expect(computePerformanceBucket({ state: "flopped" })).toBe("flopped");
    expect(computePerformanceBucket({ state: "posted", metrics: { views: 1000, likes: 60 } })).toBe("performed"); // 6% rate
    expect(computePerformanceBucket({ state: "posted", metrics: { views: 1000, likes: 1 } })).toBe("flopped"); // 0.1% rate, 1 interaction
    expect(computePerformanceBucket({ state: "posted", metrics: { views: 300 } })).toBe("flopped"); // 300 views 0 interactions
    expect(computePerformanceBucket({ state: "posted", metrics: { views: 1000, likes: 10 } })).toBe("steady");
    expect(computePerformanceBucket({ state: "posted", metrics: { views: 1000, shares: 20 } })).toBe("performed");
    expect(computePerformanceBucket({ state: "posted", metrics: { likes: 25 } })).toBe("performed");
    expect(computePerformanceBucket({ state: "posted", metrics: { likes: 1 } })).toBe("flopped");
    expect(computePerformanceBucket({ state: "posted", metrics: { likes: 5 } })).toBe("steady");
    expect(computePerformanceBucket({ state: "flopped", metrics: { views: 1000, likes: 100 } })).toBe("performed"); // metrics dominate when supplied

    const input = { storyId: "st_abc123", claimId: "clm_abc123", state: "performed" as const, postedUrl: "https://meme.humza.website/p/1", platform: "instagram", metrics: { views: 1000, likes: 80, shares: 5 }, note: "  worked well  " };
    const outcome = buildMemeOutcome(input, { agent: "meme-agent", now: NOW, clusterId: "cl_abc123" });
    expect(outcome).toMatchObject({
      version: MEME_OUTCOME_VERSION,
      outcomeId: expect.stringMatching(/^mo_[0-9a-f]{16}$/),
      storyId: "st_abc123",
      clusterId: "cl_abc123",
      agent: "meme-agent",
      claimId: "clm_abc123",
      state: "performed",
      postedUrl: "https://meme.humza.website/p/1",
      performanceBucket: "performed",
      platform: "instagram",
      metrics: { views: 1000, likes: 80, shares: 5 },
      note: "worked well",
      createdAt: NOW.toISOString(),
    });
    expect(buildMemeOutcome(input, { agent: "meme-agent", now: NOW, clusterId: "cl_abc123" }).outcomeId).toBe(outcome.outcomeId);
    const publicView = publicMemeOutcomeView(outcome);
    expect(publicView).toMatchObject({ outcomeId: outcome.outcomeId, state: "performed", performanceBucket: "performed", postedUrl: input.postedUrl, hasMetrics: true });
    expect((publicView as any).metrics).toBeUndefined();
    expect(JSON.stringify(publicView)).not.toContain("1000");
    expect(JSON.stringify(publicView)).not.toContain('"likes"');
    expect(publicMemeOutcomeView({ ...outcome, metrics: null }).hasMetrics).toBe(false);

    // Calibration note
    const empty = buildOutcomeCalibration([], "st_abc123");
    expect(empty).toMatchObject({ version: MEME_OUTCOME_VERSION, storyId: "st_abc123", signal: "no_data", counts: { total: 0, drafted: 0, posted: 0, performed: 0, flopped: 0, buckets: { unrated: 0, flopped: 0, steady: 0, performed: 0 } }, updatedAt: null });
    expect(empty.note).toMatch(/uncalibrated/i);
    const pending = buildOutcomeCalibration([{ state: "drafted", performanceBucket: "unrated", createdAt: "2026-12-28T10:00:00.000Z" }, { state: "posted", performanceBucket: "unrated", createdAt: "2026-12-28T11:00:00.000Z" }], "s");
    expect(pending).toMatchObject({ signal: "pending", counts: { total: 2, drafted: 1, posted: 1 }, updatedAt: "2026-12-28T11:00:00.000Z" });
    expect(pending.note).toMatch(/pending/i);
    const positive = buildOutcomeCalibration([{ state: "posted", performanceBucket: "performed", createdAt: "2026-12-28T10:00:00.000Z" }, { state: "posted", performanceBucket: "steady", createdAt: "2026-12-28T11:00:00.000Z" }], "s");
    expect(positive).toMatchObject({ signal: "positive", counts: { total: 2, posted: 2, buckets: { performed: 1, steady: 1 } } });
    expect(positive.note).toMatch(/performed vs 0 flopped/i);
    const negative = buildOutcomeCalibration([{ state: "flopped", performanceBucket: "flopped", createdAt: "2026-12-28T10:00:00.000Z" }], "s");
    expect(negative).toMatchObject({ signal: "negative", counts: { total: 1, flopped: 1 } });
    expect(negative.note).toMatch(/lower confidence/i);
    const mixed = buildOutcomeCalibration([{ state: "performed", performanceBucket: "performed", createdAt: "2026-12-28T10:00:00.000Z" }, { state: "flopped", performanceBucket: "flopped", createdAt: "2026-12-28T11:00:00.000Z" }], "s");
    expect(mixed).toMatchObject({ signal: "mixed", counts: { total: 2, performed: 1, flopped: 1 } });
    const tie = buildOutcomeCalibration([{ state: "posted", performanceBucket: "performed", createdAt: "a" }, { state: "posted", performanceBucket: "flopped", createdAt: "b" }], "s");
    expect(tie.signal).toBe("mixed");
    expect(tie.note).toMatch(/evenly split|uncertain/i);
  });

  it("records outcomes via authenticated API, exposes bucket-only feedback and calibration in dossier/bundle", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const story = sandbox.pipeline.stories[0];
    const cluster = sandbox.pipeline.clusters.find((c) => c.articleIds.includes(story.id)) ?? sandbox.pipeline.clusters[0];
    const stateOf = story.lifecycle;
    expect(stateOf).toBeTruthy();
    const url = "https://meme.humza.website/p/outcome-1";
    // Auth/scope checks.
    expect((await sandbox.req("POST", "/api/v1/meme-outcomes", { body: { storyId: story.id, state: "drafted" } })).status).toBe(401);
    expect((await sandbox.req("POST", "/api/v1/meme-outcomes", { key: sandbox.keys.reader, body: { storyId: story.id, state: "drafted" } })).status).toBe(403);
    // Validation.
    expect((await sandbox.req("POST", "/api/v1/meme-outcomes", { key: sandbox.keys.agent, body: { storyId: story.id, state: "posted" } })).status).toBe(400);
    expect((await sandbox.req("POST", "/api/v1/meme-outcomes", { key: sandbox.keys.agent, body: { storyId: story.id, state: "bad", postedUrl: url } })).status).toBe(400);
    expect((await sandbox.req("POST", "/api/v1/meme-outcomes", { key: sandbox.keys.agent, body: { storyId: "st_missing", state: "drafted" } })).status).toBe(404);
    // Drafted, then posted with private metrics -> performed bucket.
    const drafted = await sandbox.req("POST", "/api/v1/meme-outcomes", { key: sandbox.keys.agent, headers: { "X-Request-Id": "trace-outcome-01" }, body: { storyId: story.id, state: "drafted", note: "queued on instagram" } });
    expect(drafted.status).toBe(201);
    expect(drafted.json).toMatchObject({ version: MEME_OUTCOME_VERSION, recordedBy: "meme-agent", outcome: { storyId: story.id, state: "drafted", postedUrl: null, performanceBucket: "unrated", hasMetrics: false }, calibration: { signal: "pending", counts: { drafted: 1, total: 1 } } });
    expect((await sandbox.req("POST", "/api/v1/meme-outcomes", { key: sandbox.keys.agent, body: { storyId: story.id, state: "drafted", note: "queued on instagram" } })).status).toBe(409);
    const posted = await sandbox.req("POST", "/api/v1/meme-outcomes", { key: sandbox.keys.agent, body: { storyId: story.id, state: "posted", postedUrl: url, platform: "instagram", metrics: { views: 1000, likes: 80, shares: 5 }, note: "went out" } });
    expect(posted.status).toBe(201);
    expect(posted.json.outcome).toMatchObject({ state: "posted", postedUrl: url, platform: "instagram", performanceBucket: "performed", hasMetrics: true });
    expect(posted.json.outcome.metrics).toBeUndefined();
    expect(posted.text).not.toContain('"views"');
    expect(posted.text).not.toContain("1000");
    const performed = await sandbox.req("POST", "/api/v1/meme-outcomes", { key: sandbox.keys.agent, body: { storyId: story.id, state: "performed", postedUrl: url, platform: "instagram" } });
    expect(performed.status).toBe(201);
    expect(performed.json.outcome.performanceBucket).toBe("performed");
    const flopped = await sandbox.req("POST", "/api/v1/meme-outcomes", { key: sandbox.keys.agent, body: { storyId: story.id, state: "flopped", postedUrl: url, metrics: { views: 500, likes: 1 } } });
    expect(flopped.status).toBe(201);
    expect(flopped.json.outcome.performanceBucket).toBe("flopped");
    expect(flopped.json.calibration).toMatchObject({ signal: "mixed", counts: { total: 4, drafted: 1, posted: 1, performed: 1, flopped: 1, buckets: { performed: 2, flopped: 1, unrated: 1 } } });
    expect(flopped.json.calibration.note).toMatch(/2 performed vs 1 flopped/i);
    // Audit
    const audits = await sandbox.store.listAuditEvents(500);
    expect(audits.some((e) => e.action === "meme.outcome_recorded" && e.targetId === flopped.json.outcome.outcomeId && e.meta.state === "flopped" && e.meta.performanceBucket === "flopped" && e.meta.hasMetrics === true)).toBe(true);
    // Public story outcomes endpoint
    const outcomes = await sandbox.req("GET", `/api/v1/stories/${story.id}/outcomes`);
    expect(outcomes.status).toBe(200);
    expect(outcomes.json).toMatchObject({ version: MEME_OUTCOME_VERSION, storyId: story.id, clusterId: story.clusterId ?? null, calibration: { signal: "mixed", counts: { total: 4 } }, endpoint: "GET /api/v1/stories/:id/outcomes" });
    expect(outcomes.json.outcomes).toHaveLength(4);
    expect(outcomes.json.outcomes.every((o: any) => o.metrics === undefined && typeof o.hasMetrics === "boolean")).toBe(true);
    expect(outcomes.text).not.toContain('"views"');
    expect(outcomes.text).not.toContain('"likes"');
    expect((await sandbox.req("GET", "/api/v1/stories/st_missing/outcomes")).status).toBe(404);
    // Dossier includes calibration note
    const dossier = await sandbox.req("GET", `/api/v1/stories/${story.id}`);
    expect(dossier.status).toBe(200);
    expect(dossier.json.outcomeCalibration).toMatchObject({ version: MEME_OUTCOME_VERSION, signal: "mixed", counts: { total: 4, performed: 1, flopped: 1 } });
    // Bundle includes aggregate calibration + headlineVariants
    const bundle = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle`);
    expect(bundle.status).toBe(200);
    expect(bundle.json.outcomeCalibration).toMatchObject({ version: MEME_OUTCOME_VERSION, storyId: cluster.id, signal: "mixed" });
    expect(bundle.json.headlineVariants).toMatchObject({ version: HEADLINE_VARIANT_VERSION });
    expect(bundle.json.provenance.rules.join(" ")).toContain(HEADLINE_VARIANT_VERSION);
  });
});

describe("Headline-variant grouping for rewritten headlines (PRJ-5620)", () => {
  const item = (id: string, sourceId: string, title: string, over: Record<string, any> = {}) => ({
    id,
    storyId: id,
    sourceId,
    title,
    excerpt: over.excerpt ?? null,
    url: over.url ?? `https://news.example/${id}`,
    canonicalUrl: over.canonicalUrl ?? over.url ?? `https://news.example/${id}`,
    articleId: over.articleId ?? null,
    contentHash: over.contentHash ?? null,
    publishedAt: over.publishedAt ?? "2026-12-28T10:00:00.000Z",
    firstSeenAt: over.firstSeenAt ?? "2026-12-28T10:00:00.000Z",
    lastSeenAt: over.lastSeenAt ?? "2026-12-28T10:00:00.000Z",
    biasScore: over.biasScore ?? null,
  });

  it("normalises URLs, matches URL/article-id/body-hash first, fuzzy same-source windowed variants, and keeps negatives separate", () => {
    expect(HEADLINE_VARIANT_VERSION).toBe("headline-variant-v1");
    expect(HEADLINE_VARIANT_DEFAULT_THRESHOLD).toBe(0.62);
    expect(normaliseArticleUrl("http://www.News.Example:80/story/?utm_source=x&b=2&a=1#frag")).toBe("https://news.example/story?a=1&b=2");
    expect(normaliseArticleUrl("https://news.example/story/?fbclid=z")).toBe("https://news.example/story");
    expect(normaliseArticleUrl("https://news.example/")).toBe("https://news.example/");
    expect(normaliseArticleUrl("javascript:alert(1)")).toBeNull();
    expect(normaliseArticleUrl("not a url")).toBeNull();
    expect(headlineLedgerSimilarity(item("a", "s", "Council approves budget plan"), item("b", "s", "Council approves budget plan after debate"))).toBeGreaterThanOrEqual(0.62);
    expect(headlineLedgerSimilarity(item("a", "s", "Council approves budget plan"), item("b", "s", "Mayor opens new library"))).toBeLessThan(0.3);

    const items = [
      // URL group (tracking params/trailing slash/www differ) with rewritten headline + bias drift
      item("v1", "src-a", "Council approves budget plan", { url: "https://www.news.example/story/?utm_source=x", canonicalUrl: "https://www.news.example/story/?utm_source=x", biasScore: -30, firstSeenAt: "2026-12-28T08:00:00.000Z", lastSeenAt: "2026-12-28T08:00:00.000Z" }),
      item("v2", "src-a", "Council approves budget plan after debate", { url: "http://news.example/story/", canonicalUrl: "http://news.example/story/", biasScore: -10, firstSeenAt: "2026-12-28T09:00:00.000Z", lastSeenAt: "2026-12-28T09:00:00.000Z" }),
      // Article ID group
      item("a1", "src-b", "Article A headline one", { articleId: "art-123", url: "https://src-b.example/one", biasScore: 5 }),
      item("a2", "src-c", "Completely rewritten headline two", { articleId: "art-123", url: "https://src-b.example/rewrite", biasScore: 25 }),
      // Body hash group
      item("h1", "src-d", "Body hash headline original", { contentHash: "a".repeat(64), url: "https://src-d.example/x" }),
      item("h2", "src-e", "Body hash headline rewritten", { contentHash: "a".repeat(64), url: "https://src-e.example/y" }),
      // Fuzzy positive same source, close in time, different URL/hash
      item("f1", "src-f", "Council approves budget plan", { url: "https://src-f.example/f1", biasScore: 0, firstSeenAt: "2026-12-28T10:00:00.000Z" }),
      item("f2", "src-f", "Council approves budget plan after debate", { url: "https://src-f.example/f2", biasScore: 15, firstSeenAt: "2026-12-28T12:00:00.000Z" }),
      // Negative: genuinely different article from same outlet -> separate
      item("n1", "src-f", "Mayor opens new library", { url: "https://src-f.example/n1" }),
      // Negative: same headline different outlet without shared URL/article/hash -> separate (no fuzzy across sources)
      item("s1", "src-g", "Council approves budget plan", { url: "https://src-g.example/s1" }),
      // Negative: same source similar headline but outside 72h window -> separate
      item("w1", "src-h", "Council approves budget plan", { url: "https://src-h.example/w1", firstSeenAt: "2026-12-20T10:00:00.000Z" }),
      item("w2", "src-h", "Council approves budget plan after debate", { url: "https://src-h.example/w2", firstSeenAt: "2026-12-28T10:00:00.000Z" }),
      // URL match actually proves authoritative even if window/different source
      item("u1", "src-i", "Original headline URL", { url: "https://www.news.example/story/?utm_source=x", biasScore: 10 }),
    ];
    const report = groupHeadlineVariants(items, { now: NOW });
    expect(report.version).toBe(HEADLINE_VARIANT_VERSION);
    expect(report.generatedAt).toBe(NOW.toISOString());
    expect(report.threshold).toBe(HEADLINE_VARIANT_DEFAULT_THRESHOLD);
    expect(report.maxWindowHours).toBe(72);
    expect(report.totalItems).toBe(13);
    const byId = (id: string) => report.groups.find((g) => g.variants.some((v) => v.id === id));

    const urlGroup = byId("v1")!;
    expect(urlGroup.variantCount).toBe(3); // v1, v2, u1 via canonical URL
    expect(urlGroup.matchedBy).toBe("canonical_url");
    expect(urlGroup.confidence).toBe(1);
    expect(urlGroup.headlines).toEqual(["Council approves budget plan", "Council approves budget plan after debate", "Original headline URL"]);
    expect(urlGroup.variants.map((v) => v.id)).toEqual(["v1", "v2", "u1"]);
    expect(urlGroup.firstSeenAt).toBe("2026-12-28T08:00:00.000Z");
    expect(urlGroup.lastSeenAt).toBe("2026-12-28T10:00:00.000Z");
    expect(urlGroup.biasDrift).toEqual({ minBias: -30, maxBias: 10, drift: 40 });
    expect(urlGroup.groupId).toMatch(/^hv_[0-9a-f]{16}$/);

    const articleGroup = byId("a1")!;
    expect(articleGroup.variantCount).toBe(2);
    expect(articleGroup.matchedBy).toBe("article_id");
    expect(articleGroup.headlines).toEqual(["Article A headline one", "Completely rewritten headline two"]);
    const hashGroup = byId("h1")!;
    expect(hashGroup).toMatchObject({ variantCount: 2, matchedBy: "body_hash", confidence: 1 });
    expect(hashGroup.headlines).toEqual(["Body hash headline original", "Body hash headline rewritten"]);

    const fuzzyGroup = byId("f1")!;
    expect(fuzzyGroup.variantCount).toBe(2);
    expect(fuzzyGroup.matchedBy).toBe("fuzzy_headline_lede");
    expect(fuzzyGroup.confidence).toBeGreaterThanOrEqual(0.62);
    expect(fuzzyGroup.variants.find((v) => v.id === "f2")?.matchedBy).toBe("fuzzy_headline_lede");
    expect(fuzzyGroup.biasDrift).toEqual({ minBias: 0, maxBias: 15, drift: 15 });

    // Negative guarantees: different same-source article, different-source same title, outside window all stay separate.
    expect(byId("n1")!.variantCount).toBe(1);
    expect(byId("n1")!.collapsed).toBe(false);
    expect(byId("s1")!.variantCount).toBe(1);
    expect(byId("w1")!.variantCount).toBe(1);
    expect(byId("w2")!.variantCount).toBe(1);
    expect(byId("f1")!.variants.some((v) => v.id === "n1")).toBe(false);
    // Stats: URL(3), article(2), hash(2), fuzzy(2), n1(1), s1(1), w1(1), w2(1) = 8 groups, 5 collapsed groups, 5 collapsed items.
    expect(report.totalGroups).toBe(8);
    expect(report.collapsedGroups).toBe(4);
    expect(report.collapsedItems).toBe(5);
    expect(report.groups.filter((g) => g.collapsed)).toHaveLength(4);
    expect(report.notes.join(" ")).toMatch(/Every variant headline is retained/i);
    // Deterministic/idempotent same inputs -> same group ids.
    const again = groupHeadlineVariants(items, { now: NOW });
    expect(again.groups.map((g) => g.groupId)).toEqual(report.groups.map((g) => g.groupId));
    // Custom threshold can require stricter headline similarity.
    const strict = groupHeadlineVariants(items, { now: NOW, threshold: 0.95 });
    expect(strict.threshold).toBe(0.95);
    expect(strict.groups.find((g) => g.variants.some((v) => v.id === "f1"))!.variantCount).toBe(1);
    // Window tightening separates fuzzy pair.
    const tightWindow = groupHeadlineVariants(items, { now: NOW, maxWindowHours: 1 });
    expect(tightWindow.groups.find((g) => g.variants.some((v) => v.id === "f1"))!.variantCount).toBe(1);
  });

  it("exposes headline variants via public API and cluster bundle, with validation/filters", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const defaultRes = await sandbox.req("GET", "/api/v1/headline-variants");
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.json).toMatchObject({ version: HEADLINE_VARIANT_VERSION, endpoint: "GET /api/v1/headline-variants", filters: { sourceId: null, includeSingletons: false } });
    expect(Array.isArray(defaultRes.json.groups)).toBe(true);
    expect(defaultRes.json.groups.every((g: any) => g.collapsed)).toBe(true);
    expect((await sandbox.req("GET", "/api/v1/headline-variants?threshold=0.05")).status).toBe(400);
    expect((await sandbox.req("GET", "/api/v1/headline-variants?maxWindowHours=9999")).status).toBe(400);
    const singletons = await sandbox.req("GET", "/api/v1/headline-variants?includeSingletons=true");
    expect(singletons.status).toBe(200);
    expect(singletons.json.groups.length).toBeGreaterThan(0);
    expect(singletons.json.totalItems).toBeGreaterThan(0);

    // Custom store with variant fixtures through the real app endpoint.
    const base = sandbox.pipeline.stories[0];
    const mk = (id: string, patch: Record<string, any> = {}) => ({ ...base, id, sourceId: patch.sourceId ?? base.sourceId, title: patch.title ?? base.title, excerpt: patch.excerpt ?? null, url: patch.url ?? `https://news.example/${id}`, canonicalUrl: patch.canonicalUrl ?? patch.url ?? `https://news.example/${id}`, contentHash: patch.contentHash ?? (id + "0".repeat(64)).slice(0, 64), firstSeenAt: patch.firstSeenAt ?? "2026-12-28T10:00:00.000Z", lastSeenAt: patch.lastSeenAt ?? "2026-12-28T10:00:00.000Z", publishedAt: patch.publishedAt ?? "2026-12-28T10:00:00.000Z", scores: patch.scores ?? base.scores, ...patch });
    const store = new MemoryStore({
      stories: [
        mk("st_va1", { title: "Council approves budget plan", url: "https://www.news.example/story/?utm_source=x" }),
        mk("st_va2", { title: "Council approves budget plan after debate", url: "https://news.example/story/" }),
        mk("st_vb1", { title: "Mayor opens new library", url: "https://news.example/other" }),
        mk("st_vc1", { sourceId: SOURCE_REGISTRY_SEED.publishers[1].id, title: "Council approves budget plan", url: "https://other.example/same-title" }),
      ],
      clusters: [],
    });
    const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW });
    const res = await app.request("/api/v1/headline-variants?includeSingletons=true");
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.version).toBe(HEADLINE_VARIANT_VERSION);
    expect(body.totalItems).toBe(4);
    expect(body.collapsedGroups).toBe(1);
    expect(body.collapsedItems).toBe(1);
    const collapsed = body.groups.find((g: any) => g.collapsed);
    expect(collapsed).toMatchObject({ matchedBy: "canonical_url", variantCount: 2, headlines: ["Council approves budget plan", "Council approves budget plan after debate"] });
    expect(collapsed.variants.map((v: any) => v.id)).toEqual(["st_va1", "st_va2"]);
    const nonCollapsed = body.groups.filter((g: any) => !g.collapsed);
    expect(nonCollapsed.map((g: any) => g.primaryId).sort()).toEqual(["st_vb1", "st_vc1"]);
    const filtered = await app.request(`/api/v1/headline-variants?sourceId=${encodeURIComponent(base.sourceId)}`);
    expect(filtered.status).toBe(200);
    const filteredBody = (await filtered.json()) as any;
    expect(filteredBody.totalItems).toBe(3);
    expect(filteredBody.groups).toHaveLength(1);
    expect(filteredBody.groups[0].variantCount).toBe(2);

    const migration = readFileSync(path.join(root, "migrations/0032_meme_outcomes.sql"), "utf8");
    for (const term of ["PRJ-5973", "CREATE TABLE IF NOT EXISTS meme_outcomes", "drafted", "posted", "performed", "flopped", "performance_bucket", "metrics_json", "posted_url"]) expect(migration).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0032_meme_outcomes");
    const outcomeDoc = readFileSync(path.join(root, "docs/ops/MEME_OUTCOMES.md"), "utf8");
    for (const term of ["PRJ-5973", "meme-outcome-v1", "0032_meme_outcomes", "POST /api/v1/meme-outcomes", "GET /api/v1/stories/:id/outcomes", "computePerformanceBucket", "performanceBucket", "OUTCOME_EXISTS", "hasMetrics", "meme.outcome_recorded", "buildOutcomeCalibration", "outcomeCalibration", "no_data", "pending", "positive", "negative", "mixed", "Limits / gaps"]) expect(outcomeDoc).toContain(term);
    const variantDoc = readFileSync(path.join(root, "docs/ops/HEADLINE_VARIANTS.md"), "utf8");
    for (const term of ["PRJ-5620", "headline-variant-v1", "GET /api/v1/headline-variants", "normaliseArticleUrl", "groupHeadlineVariants", "canonical_url", "article_id", "body_hash", "fuzzy_headline_lede", "maxWindowHours", "headlineVariants", "biasDrift", "Limits / gaps"]) expect(variantDoc).toContain(term);
    const bundleDoc = readFileSync(path.join(root, "docs/ops/STORY_BUNDLE.md"), "utf8");
    expect(bundleDoc).toContain("headlineVariants");
    expect(bundleDoc).toContain("outcomeCalibration");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5973", "PRJ-5620", "meme-outcome-v1", "headline-variant-v1", "0032_meme_outcomes", "MEME_OUTCOMES.md", "HEADLINE_VARIANTS.md"]) expect(changelog).toContain(term);
  });
});
