import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  MEME_FORMATS,
  FORMAT_CATALOGUE_VERSION,
  resolveFormatId,
  isKnownFormat,
  scoreFormatFit,
  suggestFormatsForStory,
  MEME_DEDUPE_VERSION,
  computeMemeFingerprint,
  findNearDuplicateMeme,
  hashText64,
  type MemeFingerprintRecord,
  COOLDOWNS_VERSION,
  resolveCooldownPolicy,
  assessCooldowns,
  HASHTAG_STRATEGY_VERSION,
  HASHTAG_STRATEGY_CAP,
  BANNED_HASHTAGS,
  isHashtagBanned,
  isHashtagAllowed,
  suggestHashtags,
  validateCaption,
  type Feed,
  type FeedItem,
  type Publisher,
} from "@biaslens/shared";
import { auditFandomRecencyBias, auditFandomFavouritism, computeFandomRelevance, runPipeline } from "@biaslens/core";
import { parseFeedXml } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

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

async function setup(opts: { env?: Record<string, string>; now?: () => Date } = {}) {
  const pipeline = fixturePipeline();
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_adm7_mfd_secret_01" });
  const agent = await makeApiKeyRecord({ agent: "meme-format-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_mem7_mfd_secret_02" });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_rdr7_mfd_secret_03" });
  for (const r of [admin, agent, reader]) await store.saveApiKey(r.record);
  const app = createApp({
    store,
    env: { RATE_LIMIT_DISABLED: "1", ...(opts.env ?? {}) },
    now: opts.now ?? (() => NOW),
    apiKeys: [admin.record, agent.record, reader.record],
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
  return { store, pipeline, req, keys: { admin: admin.plaintext!, agent: agent.plaintext!, reader: reader.plaintext! } };
}

describe("Meme format catalogue and fit scoring (PRJ-5881)", () => {
  it("maps formats and aliases, scores story-type fits and gates unknown handoff formats", async () => {
    expect(FORMAT_CATALOGUE_VERSION).toBe("meme-format-catalogue-v1");
    expect(MEME_FORMATS.length).toBeGreaterThanOrEqual(8);
    for (const f of MEME_FORMATS) {
      expect(f.templateId.length).toBeGreaterThan(0);
      expect(f.storyTypes.length).toBeGreaterThan(0);
      expect(["original_layout_only", "cc0_assets_only", "user_owned_assets_only"]).toContain(f.assetPolicy);
      expect(resolveFormatId(f.id)).toBe(f.id);
      expect(resolveFormatId(f.name)).toBe(f.id);
      for (const alias of f.aliases) expect(resolveFormatId(alias)).toBe(f.id);
    }
    expect(resolveFormatId("two-panel")).toBe("two-panel-pov");
    expect(resolveFormatId("definitely-not-a-format")).toBeNull();
    expect(isKnownFormat("headline-remix")).toBe(true);
    expect(isKnownFormat("nope")).toBe(false);

    // Deterministic story-type fits
    const beforeAfter = scoreFormatFit({ title: "Before and after: council reverses U-turn on plan", topics: ["politics"], biasSpread: 0, memberCount: 1 });
    expect(beforeAfter[0].formatId).toBe("before-after");
    const lore = scoreFormatFit({ title: "Anime studio confirms sequel season after record finale", topics: ["culture"], fandomTop: "Anime & manga", fandomDepth: "deep_cut" });
    expect(lore[0].formatId).toBe("lore-card");
    const list = scoreFormatFit({ title: "Top 5 best albums of the year", topics: ["culture"], biasSpread: 0, memberCount: 1 });
    expect(list[0].formatId).toBe("tier-list");
    const chart = scoreFormatFit({ title: "Inflation hits 4% as budget gap grows", topics: ["business"], biasSpread: 25, memberCount: 3 });
    expect(chart[0].formatId).toBe("chart");
    const comparison = scoreFormatFit({ title: "Chancellor budget splits opinion", topics: ["politics"], biasSpread: 30, memberCount: 3 });
    expect(comparison.find((c) => c.formatId === "two-panel-pov")!.score).toBeGreaterThan(comparison.find((c) => c.formatId === "before-after")!.score);
    const lowRisk = scoreFormatFit({ title: "Shocking mayor chaos", riskScore: 0 }).find((c) => c.formatId === "reaction-caption")!;
    const highRisk = scoreFormatFit({ title: "Shocking mayor chaos", riskScore: 70 }).find((c) => c.formatId === "reaction-caption")!;
    expect(highRisk.score).toBeLessThan(lowRisk.score);
    for (const s of comparison) {
      expect(s.reasons.length).toBeGreaterThan(0);
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(100);
    }
    const topOnly = suggestFormatsForStory({ title: "Before and after: council reverses U-turn", topics: ["politics"] }, { limit: 2 });
    expect(topOnly).toHaveLength(2);

    const { req, keys, pipeline } = await setup();
    const cats = await req("GET", "/api/v1/formats");
    expect(cats.status).toBe(200);
    expect(cats.json.version).toBe(FORMAT_CATALOGUE_VERSION);
    expect(cats.json.formats).toHaveLength(MEME_FORMATS.length);

    const budgetStory = pipeline.stories.find((s) => /chancellor|budget/i.test(s.title))!;
    const brief = await req("GET", `/api/v1/stories/${budgetStory.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.status).toBe(200);
    const b = brief.json.brief ?? brief.json;
    expect(Array.isArray(b.formatFit)).toBe(true);
    expect(b.formatFit.length).toBeGreaterThan(0);
    for (const fit of b.formatFit) {
      expect(MEME_FORMATS.map((f) => f.id)).toContain(fit.formatId);
      expect(fit.reasons.length).toBeGreaterThan(0);
    }
    for (const fmt of b.suggestedFormats as string[]) expect(isKnownFormat(fmt)).toBe(true);
    for (let i = 1; i < b.formatFit.length; i++) expect(b.formatFit[i - 1].score).toBeGreaterThanOrEqual(b.formatFit[i].score);

    // Unknown format rejected at handoff; known alias accepted
    const unknown = await req("POST", "/api/v1/handoff", { key: keys.agent, body: { storyId: budgetStory.id, format: "not-a-real-format" } });
    expect(unknown.status).toBe(400);
    expect(unknown.json.code).toBe("UNKNOWN_FORMAT");
    expect(unknown.json.hint).toContain("headline-remix");
    const alias = await req("POST", "/api/v1/handoff", { key: keys.agent, body: { storyId: budgetStory.id, format: "two-panel", caption: "Alias format check" } });
    expect(alias.status).toBe(200);
    expect(alias.json.memeFingerprint.format).toBe("two-panel-pov");
  });
});

describe("Meme-level dedupe fingerprint registry (PRJ-5872)", () => {
  it("returns DUPLICATE_MEME with the prior post reference and lists fingerprints for admins", async () => {
    expect(MEME_DEDUPE_VERSION).toBe("meme-dedupe-v1");
    const { req, keys, pipeline } = await setup({ env: { COOLDOWNS_ENABLED: "false" } });
    const storyA = pipeline.stories.find((s) => /chancellor|budget/i.test(s.title))!;
    const storyB = pipeline.stories.find((s) => s.clusterId !== storyA.clusterId && /anime|cat/i.test(s.title))!;

    const first = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: storyA.id, format: "headline-remix", caption: "Same joke about the budget" },
    });
    expect(first.status).toBe(200);
    expect(first.json.memeFingerprint.version).toBe(MEME_DEDUPE_VERSION);
    expect(first.json.memeFingerprint.fingerprint).toMatch(/^[0-9a-f]{16}$/);

    // Exact repeat (same cluster + angle + format + caption)
    const repeat = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: storyA.id, format: "headline-remix", caption: "Same joke about the budget" },
    });
    expect(repeat.status).toBe(409);
    expect(repeat.json.code).toBe("DUPLICATE_MEME");
    expect(repeat.json.duplicate.reason).toBe("same_fingerprint");
    expect(repeat.json.priorPost.handoffId).toBe(first.json.handoffId);
    expect(repeat.json.duplicate.priorPost.handoffId).toBe(first.json.handoffId);

    // Same format + same caption on a different story cluster (same joke, different story)
    const sameJokeOtherStory = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: storyB.id, format: "headline-remix", caption: "Same joke about the budget" },
    });
    expect(sameJokeOtherStory.status).toBe(409);
    expect(sameJokeOtherStory.json.code).toBe("DUPLICATE_MEME");
    expect(sameJokeOtherStory.json.duplicate.reason).toBe("same_format_caption");
    expect(sameJokeOtherStory.json.priorPost.handoffId).toBe(first.json.handoffId);

    // Different format and different caption is allowed
    const different = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: storyA.id, format: "chart", caption: "Numbers tell a different story" },
    });
    expect(different.status).toBe(200);
    expect(different.json.memeFingerprint.format).toBe("chart");

    // Admin fingerprint listing
    expect((await req("GET", "/api/v1/admin/memes/fingerprints")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/memes/fingerprints", { key: keys.reader })).status).toBe(403);
    const list = await req("GET", "/api/v1/admin/memes/fingerprints", { key: keys.admin });
    expect(list.status).toBe(200);
    expect(list.json.version).toBe(MEME_DEDUPE_VERSION);
    expect(list.json.counts.fingerprints).toBe(2);
    expect(list.json.fingerprints.map((f: MemeFingerprintRecord) => f.handoffId).sort()).toEqual([first.json.handoffId, different.json.handoffId].sort());

    // Pure dedupe expiry: after the window the prior record is no longer a near-duplicate
    const candidate = computeMemeFingerprint({
      clusterId: storyA.clusterId ?? "",
      storyId: storyA.id,
      agent: "meme-format-agent",
      format: "headline-remix",
      angleTags: ["contrast", "deadpan"],
      caption: "Same joke about the budget",
    });
    const prior: MemeFingerprintRecord = {
      ...candidate,
      handoffId: "ho_prior",
      createdAt: NOW.toISOString(),
    };
    expect(findNearDuplicateMeme(candidate, [prior], { windowHours: 48, now: NOW })?.prior.handoffId).toBe("ho_prior");
    expect(findNearDuplicateMeme(candidate, [prior], { windowHours: 2, now: new Date(NOW.getTime() + 3 * 3600_000) })).toBeNull();
    expect(hashText64("abc")).toHaveLength(16);
  });
});

describe("Cooldown windows at pick and handoff with audited override (PRJ-5873)", () => {
  it("skips cooled-down entities/topics in pick, blocks format repetition at handoff and audits overrides", async () => {
    let clockMs = NOW.getTime();
    const { req, keys } = await setup({ now: () => new Date(clockMs) });
    const firstPick = await req("POST", "/api/v1/pick", { key: keys.agent, body: { preset: "meme-hunt" } });
    expect(firstPick.status).toBe(200);
    const storyA = firstPick.json.story;
    const clusterA = firstPick.json.cluster.id;

    const claim = await req("POST", `/api/v1/stories/${storyA.id}/claim`, { key: keys.agent, body: { intent: "meme" } });
    expect(claim.status).toBe(200);

    const secondPick = await req("POST", "/api/v1/pick", { key: keys.agent, body: { preset: "meme-hunt" } });
    expect(secondPick.status).toBe(200);
    expect(secondPick.json.cooldown.version).toBe(COOLDOWNS_VERSION);
    expect(secondPick.json.cooldown.skipped).toBeGreaterThanOrEqual(1);
    expect(secondPick.json.cooldown.override.applied).toBe(false);
    expect(secondPick.json.story.id).not.toBe(storyA.id);
    expect(secondPick.json.cluster.id).not.toBe(clusterA);
    expect(secondPick.json.cooldown.skippedCandidates.some((c: any) => c.clusterId === clusterA || c.storyId === storyA.id)).toBe(true);

    // Override requires explicit flag + reason, and is audit-logged
    const noReason = await req("POST", "/api/v1/pick", { key: keys.agent, body: { preset: "meme-hunt", ignoreCooldown: true } });
    expect(noReason.status).toBe(400);
    expect(noReason.json.code).toBe("VALIDATION_ERROR");
    const reasonOnly = await req("POST", "/api/v1/pick", { key: keys.agent, body: { preset: "meme-hunt", cooldownReason: "Missing flag" } });
    expect(reasonOnly.status).toBe(400);
    const override = await req("POST", "/api/v1/pick", {
      key: keys.agent,
      body: { preset: "meme-hunt", ignoreCooldown: true, cooldownReason: "Editorial schedule needs this angle today" },
    });
    expect(override.status).toBe(200);
    expect(override.json.cooldown.override.applied).toBe(true);
    expect(override.json.cooldown.override.auditLogged).toBe(true);
    expect(override.json.cooldown.override.reason).toBe("Editorial schedule needs this angle today");
    const pickAudit = await req("GET", "/api/v1/admin/audit?action=cooldown.override", { key: keys.admin });
    expect(pickAudit.status).toBe(200);
    const pickEvents = pickAudit.json.items ?? pickAudit.json.events ?? [];
    expect(pickEvents.some((e: any) => (e.meta?.endpoint ?? e.meta?.meta?.endpoint) === "pick")).toBe(true);

    // Handoff format cooldown
    const firstHandoff = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: storyA.id, format: "headline-remix", caption: "First handoff caption" },
    });
    expect(firstHandoff.status).toBe(200);
    const secondStory = secondPick.json.story;
    const blocked = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: secondStory.id, format: "headline-remix", caption: "Second handoff different caption" },
    });
    expect(blocked.status).toBe(409);
    expect(blocked.json.code).toBe("COOLDOWN_ACTIVE");
    expect(blocked.json.cooldown.version).toBe(COOLDOWNS_VERSION);
    expect(blocked.json.cooldown.format).toBe("headline-remix");
    expect(blocked.json.cooldown.matches[0].kind).toBe("format");
    const blockedNoReason = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: secondStory.id, format: "headline-remix", caption: "Second handoff different caption", ignoreCooldown: true },
    });
    expect(blockedNoReason.status).toBe(400);
    const handoffOverride = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: secondStory.id, format: "headline-remix", caption: "Second handoff different caption", ignoreCooldown: true, cooldownReason: "Requested by editor for follow-up" },
    });
    expect(handoffOverride.status).toBe(200);
    const handoffAudit = await req("GET", "/api/v1/admin/audit?action=cooldown.override", { key: keys.admin });
    const handoffEvents = handoffAudit.json.items ?? handoffAudit.json.events ?? [];
    expect(handoffEvents.some((e: any) => (e.meta?.endpoint ?? e.meta?.meta?.endpoint) === "handoff")).toBe(true);

    // Pure cooldown expiry/assessment
    const policy = resolveCooldownPolicy({});
    expect(policy).toMatchObject({ enabled: true, entityHours: 24, topicHours: 12, formatHours: 6 });
    const history = [{ kind: "handoff" as const, at: NOW.toISOString(), topics: ["politics"], entities: ["England"], format: "headline-remix" }];
    const active = assessCooldowns(history, { topics: ["politics"], entities: ["England"], format: "headline-remix" }, new Date(NOW.getTime() + 3600_000), policy);
    expect(active.active).toBe(true);
    expect(active.matches.map((m) => m.kind).sort()).toEqual(["entity", "format", "topic"]);
    const afterFormat = assessCooldowns(history, { topics: ["politics"], entities: ["England"], format: "headline-remix" }, new Date(NOW.getTime() + 7 * 3600_000), policy);
    expect(afterFormat.matches.map((m) => m.kind).sort()).toEqual(["entity", "topic"]);
    const afterEntity = assessCooldowns(history, { topics: ["politics"], entities: ["England"], format: "headline-remix" }, new Date(NOW.getTime() + 13 * 3600_000), policy);
    expect(afterEntity.matches.map((m) => m.kind).sort()).toEqual(["entity"]);
    const expired = assessCooldowns(history, { topics: ["politics"], entities: ["England"], format: "headline-remix" }, new Date(NOW.getTime() + 25 * 3600_000), policy);
    expect(expired.active).toBe(false);
    expect(assessCooldowns(history, { topics: ["politics"], entities: ["England"], format: "headline-remix" }, new Date(NOW.getTime() + 3600_000), { ...policy, enabled: false }).active).toBe(false);
    void clockMs;
  });
});

describe("Hashtag and keyword discoverability strategy (PRJ-5894)", () => {
  it("suggests ranked tags from the bank within the cap, rejects banned tags and excludes personal names", async () => {
    expect(HASHTAG_STRATEGY_VERSION).toBe("hashtag-strategy-v1");
    expect(HASHTAG_STRATEGY_CAP).toBe(5);
    expect(isHashtagBanned("#fyp")).toBe(true);
    expect(isHashtagBanned("viral")).toBe(true);
    expect(isHashtagBanned("#ukpolitics")).toBe(false);
    expect(isHashtagAllowed("#football")).toBe(true);
    expect(BANNED_HASHTAGS.has("giveaway")).toBe(true);

    const budget = suggestHashtags({
      title: "Chancellor unveils budget with tax changes for working families",
      excerpt: "Westminster politics and the economy react to inflation and interest rates",
      topics: ["politics", "business"],
      entities: [
        { name: "Bank of England", type: "org" },
        { name: "Keir Starmer", type: "person" },
      ],
    });
    expect(budget.version).toBe(HASHTAG_STRATEGY_VERSION);
    expect(budget.cap).toBe(HASHTAG_STRATEGY_CAP);
    expect(budget.hashtags.length).toBeGreaterThan(0);
    expect(budget.hashtags.length).toBeLessThanOrEqual(HASHTAG_STRATEGY_CAP);
    for (const h of budget.hashtags) {
      expect(isHashtagAllowed(h.tag)).toBe(true);
      expect(h.reasons.length).toBeGreaterThan(0);
      expect(h.score).toBeGreaterThanOrEqual(0);
      expect(h.score).toBeLessThanOrEqual(100);
    }
    const tags = budget.hashtags.map((h) => h.tag);
    expect(tags.some((t) => ["#ukpolitics", "#ukeconomy", "#politics", "#business"].includes(t))).toBe(true);
    expect(tags.join(" ")).not.toContain("keirstarmer");
    expect(budget.keywords.length).toBeGreaterThan(0);
    expect(budget.note).toContain("banned check");
    expect(validateCaption(`Safe caption ${tags.join(" ")}`, { maxHashtags: budget.cap }).ok).toBe(true);

    const worst = suggestHashtags({ title: "Viral fyp giveaway spam clickbait crypto100x", excerpt: "follow for follow", topics: ["politics"], maxTags: 2 });
    expect(worst.hashtags.length).toBeLessThanOrEqual(2);
    for (const h of worst.hashtags) {
      expect(BANNED_HASHTAGS.has(h.tag.slice(1))).toBe(false);
      expect(isHashtagAllowed(h.tag)).toBe(true);
    }
    expect(worst.bannedRejected).toContain("#fyp");
    expect(worst.bannedRejected).toContain("#viral");
    expect(worst.bannedRejected).toContain("#giveaway");

    const orgOnly = suggestHashtags({ title: "Bank details update", topics: [], entities: [{ name: "Bank of England", type: "org" }, { name: "Jane Doe", type: "person" }] });
    expect(orgOnly.hashtags.map((h) => h.tag)).toContain("#bankofengland");
    expect(orgOnly.hashtags.map((h) => h.tag).join(" ")).not.toContain("janedoe");

    const { req, keys, pipeline } = await setup();
    const strategy = await req("GET", "/api/v1/hashtags");
    expect(strategy.status).toBe(200);
    expect(strategy.json.version).toBe(HASHTAG_STRATEGY_VERSION);
    expect(strategy.json.cap).toBe(HASHTAG_STRATEGY_CAP);
    expect(strategy.json.bank.length).toBeGreaterThan(5);
    expect(strategy.json.banned).toContain("fyp");
    expect(strategy.json.rule).toContain("banned check");

    const budgetStory = pipeline.stories.find((s) => /chancellor|budget/i.test(s.title))!;
    const brief = await req("GET", `/api/v1/stories/${budgetStory.id}/brief?preset=meme-hunt&mode=full`);
    const b = brief.json.brief ?? brief.json;
    expect(b.discoverability.version).toBe(HASHTAG_STRATEGY_VERSION);
    expect(b.discoverability.cap).toBe(HASHTAG_STRATEGY_CAP);
    expect(b.discoverability.hashtags.length).toBeGreaterThan(0);
    expect(b.discoverability.hashtags.length).toBeLessThanOrEqual(HASHTAG_STRATEGY_CAP);
    for (const h of b.discoverability.hashtags) expect(isHashtagAllowed(h.tag)).toBe(true);

    // Caption validation accepts the suggested tag set
    const cap = await req("POST", "/api/v1/captions/validate", {
      body: { text: `Framing check ${b.discoverability.hashtags.map((h: any) => h.tag).join(" ")}`, sourceUrl: budgetStory.url },
    });
    expect(cap.status).toBe(200);
    expect(cap.json.ok).toBe(true);
  });
});

describe("Fandom recency-bias audit (PRJ-5803)", () => {
  it("audits deep-cut vs surface scores across fresh and stale headlines and persists against favouritism", () => {
    const freshDeep = { title: "Anime studio confirms filler arc canon debate in finale", excerpt: "Deep lore versus surface talk", freshness: 90, publishedAt: NOW.toISOString() };
    const freshSurface = { title: "Anime episode schedule update", freshness: 90, publishedAt: NOW.toISOString() };
    const staleDeep = { ...freshDeep, freshness: 25, publishedAt: new Date(NOW.getTime() - 96 * 3600_000).toISOString() };
    const staleSurface = { ...freshSurface, freshness: 25, publishedAt: new Date(NOW.getTime() - 96 * 3600_000).toISOString() };
    expect(computeFandomRelevance({ title: freshDeep.title, excerpt: freshDeep.excerpt, freshness: 90 }).depth.band).toBe("deep_cut");
    expect(computeFandomRelevance({ title: freshSurface.title, freshness: 90 }).depth.band).toBe("surface");

    const audit = auditFandomRecencyBias([freshDeep, freshSurface, staleDeep, staleSurface], { now: NOW });
    expect(audit.version).toBe("fandom-v1");
    expect(audit.counts.fresh).toBe(2);
    expect(audit.counts.stale).toBe(2);
    expect(audit.fresh.deepBeatsSurface).toBe(true);
    expect(audit.stale.deepBeatsSurface).toBe(true);
    expect(audit.fresh.deepMean).toBeGreaterThan(audit.fresh.surfaceMean);
    expect(audit.stale.deepMean).toBeGreaterThan(audit.stale.surfaceMean);
    expect(audit.recencyRatio).toBeGreaterThan(0);
    expect(audit.recencyRatio).toBeLessThanOrEqual(1);
    expect(audit.withinTolerance).toBe(true);
    // A stricter floor detects collapse/recency bias
    expect(auditFandomRecencyBias([freshDeep, freshSurface, staleDeep, staleSurface], { now: NOW, minStaleRatio: 1.5 }).withinTolerance).toBe(false);

    // publishedAt-derived freshness without explicit freshness values
    const derived = auditFandomRecencyBias(
      [
        { title: freshDeep.title, excerpt: freshDeep.excerpt, publishedAt: new Date(NOW.getTime() - 2 * 3600_000).toISOString() },
        { title: staleDeep.title, excerpt: staleDeep.excerpt, publishedAt: new Date(NOW.getTime() - 120 * 3600_000).toISOString() },
      ],
      { now: NOW },
    );
    expect(derived.counts.fresh).toBe(1);
    expect(derived.counts.stale).toBe(1);
    expect(derived.withinTolerance).toBe(true);

    // Favouritism audit alongside recency bias
    const balanced = ["anime", "gaming", "superhero", "star-wars", "football", "pop-music", "fantasy", "reality-tv"].map((f) => ({ topFandom: f }));
    expect(auditFandomFavouritism(balanced, { tolerance: 0.3 }).withinTolerance).toBe(true);
    expect(auditFandomFavouritism(Array(6).fill({ topFandom: "anime" }), { tolerance: 0.3 }).withinTolerance).toBe(false);
  });
});

describe("Documentation for meme formats, dedupe/cooldowns, hashtags and fandom audit", () => {
  it("documents each feature, endpoints and versions", () => {
    const formats = readFileSync(path.join(root, "docs/architecture/MEME_FORMATS.md"), "utf8");
    for (const term of ["PRJ-5881", "meme-format-catalogue-v1", "GET /api/v1/formats", "UNKNOWN_FORMAT", "formatFit"]) expect(formats).toContain(term);
    for (const f of MEME_FORMATS) expect(formats).toContain(f.id);
    const dedupe = readFileSync(path.join(root, "docs/architecture/MEME_DEDUPE_AND_COOLDOWNS.md"), "utf8");
    for (const term of ["PRJ-5872", "PRJ-5873", "meme-dedupe-v1", "DUPLICATE_MEME", "priorPost", "cooldowns-v1", "COOLDOWN_ACTIVE", "ignoreCooldown", "cooldownReason", "0022_meme_fingerprints"]) expect(dedupe).toContain(term);
    const hashtags = readFileSync(path.join(root, "docs/legal/HASHTAG_STRATEGY.md"), "utf8");
    for (const term of ["PRJ-5894", "hashtag-strategy-v1", "BANNED_HASHTAGS", "Personal names are never converted into hashtags", "cap"]) expect(hashtags).toContain(term);
    const fandom = readFileSync(path.join(root, "docs/legal/FANDOM_RELEVANCE.md"), "utf8");
    for (const term of ["PRJ-5803", "auditFandomRecencyBias", "recencyRatio", "withinTolerance"]) expect(fandom).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0022_meme_fingerprints");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const ticket of ["PRJ-5881", "PRJ-5872", "PRJ-5873", "PRJ-5894", "PRJ-5803"]) expect(changelog).toContain(ticket);
  });
});
