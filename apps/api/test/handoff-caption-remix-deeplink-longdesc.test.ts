import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  MemeBriefSchema,
  HEADLINE_REMIX_VERSION,
  buildHeadlineRemix,
  LONG_DESCRIPTION_VERSION,
  buildLongDescription,
  CAPTION_VARIANT_VERSION,
  CAPTION_HISTORY_VERSION,
  makeCaptionVariantId,
  styleFromCaptionVariantId,
  resolveHandoffLinkPolicy,
  signHandoffLink,
  verifyHandoffLinkToken,
  buildHandoffLinkUrl,
  HANDOFF_LINK_PURPOSE,
  HANDOFF_LINK_VERSION,
  isHashtagAllowed,
  type Feed,
  type FeedItem,
  type Publisher,
} from "@biaslens/shared";
import { runPipeline } from "@biaslens/core";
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
const LINK_SECRET = ["handoff", "link", "test", "key", "v1"].join("-");

function fixturePipeline() {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

async function setup(opts: { env?: Record<string, string>; now?: () => Date } = {}) {
  const pipeline = fixturePipeline();
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_adm8_hdc_secret_01" });
  const agent = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_mem8_hdc_secret_02" });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_rdr8_hdc_secret_03" });
  const other = await makeApiKeyRecord({ agent: "other-agent", scopes: ["stories:read", "stories:claim", "handoff:write"], key: "bl_live_oth8_hdc_secret_04" });
  for (const r of [admin, agent, reader, other]) await store.saveApiKey(r.record);
  const app = createApp({
    store,
    env: { RATE_LIMIT_DISABLED: "1", COOLDOWNS_ENABLED: "false", ...(opts.env ?? {}) },
    now: opts.now ?? (() => NOW),
    apiKeys: [admin.record, agent.record, reader.record, other.record],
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
  return { store, pipeline, req, keys: { admin: admin.plaintext!, agent: agent.plaintext!, reader: reader.plaintext!, other: other.plaintext! } };
}

function storyFor(pipeline: ReturnType<typeof fixturePipeline>) {
  return pipeline.stories.find((s) => /budget|chancellor/i.test(s.title))!;
}

describe("Caption draft passthrough and edit-back sync (PRJ-5886)", () => {
  it("stores caption version 1 on handoff, syncs edit-back captions to claim/handoff/fingerprint with immutable history and audit", async () => {
    const { req, keys, pipeline, store } = await setup();
    const story = storyFor(pipeline);
    const claim = await req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.agent, body: { intent: "meme" } });
    expect(claim.status).toBe(200);
    const ho = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: story.id, claimId: claim.json.claimId, format: "headline-remix", caption: "Draft caption one" },
    });
    expect(ho.status).toBe(200);
    expect(ho.json.caption).toBe("Draft caption one");
    expect(ho.json.captionVersion).toBe(1);
    expect(ho.json.captionHistory).toHaveLength(1);
    expect(ho.json.captionHistory[0]).toMatchObject({ version: 1, text: "Draft caption one", source: "handoff_draft", actor: "meme-agent" });
    const claimAfterHandoff = await store.getClaim(claim.json.claimId);
    expect(claimAfterHandoff?.caption).toBe("Draft caption one");
    expect(claimAfterHandoff?.captionVersion).toBe(1);
    const priorFp = ho.json.memeFingerprint.fingerprint;

    const synced = await req("PATCH", `/api/v1/handoffs/${ho.json.handoffId}/caption`, {
      key: keys.agent,
      headers: { "X-Request-Id": "req-caption-sync-01" },
      body: { caption: "Final caption after meme-tool edit #news", note: "edited in editor" },
    });
    expect(synced.status).toBe(200);
    expect(synced.json.caption).toBe("Final caption after meme-tool edit #news");
    expect(synced.json.captionVersion).toBe(2);
    expect(synced.json.syncedToClaim).toBe(true);
    expect(synced.json.captionHistory).toHaveLength(2);
    expect(synced.json.captionHistory.map((h: any) => h.version)).toEqual([1, 2]);
    expect(synced.json.captionHistory[1]).toMatchObject({ source: "edit_back", actor: "meme-agent", note: "edited in editor" });
    expect(synced.json.memeFingerprint.fingerprint).not.toBe(priorFp);
    expect(synced.json.memeFingerprint.captionHash).toBeTruthy();

    // Handoff record retains full version history; claim has the final caption/version.
    const fetched = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.json.caption).toBe("Final caption after meme-tool edit #news");
    expect(fetched.json.captionVersion).toBe(2);
    expect(fetched.json.captionHistory).toHaveLength(2);
    const claimFinal = await store.getClaim(claim.json.claimId);
    expect(claimFinal?.caption).toBe("Final caption after meme-tool edit #news");
    expect(claimFinal?.captionVersion).toBe(2);
    expect(claimFinal?.captionUpdatedAt).toBeTruthy();

    // Dedupe fingerprint registry updated to final caption hash.
    const fps = await req("GET", `/api/v1/admin/memes/fingerprints?agent=meme-agent`, { key: keys.admin });
    expect(fps.status).toBe(200);
    const fp = fps.json.fingerprints.find((f: any) => f.handoffId === ho.json.handoffId);
    expect(fp.fingerprint).toBe(synced.json.memeFingerprint.fingerprint);
    expect(fp.captionHash).toBe(synced.json.memeFingerprint.captionHash);

    // Audit trail records the edit-back sync.
    const audit = await req("GET", "/api/v1/admin/audit?action=handoff.caption_updated", { key: keys.admin });
    expect(audit.status).toBe(200);
    const events = audit.json.items ?? audit.json.events ?? [];
    expect(events.some((e: any) => e.targetId === ho.json.handoffId && e.requestId === "req-caption-sync-01")).toBe(true);

    // Guardrails reject personal names and unknown variants; non-owner/non-admin rejected.
    const invalid = await req("PATCH", `/api/v1/handoffs/${ho.json.handoffId}/caption`, {
      key: keys.agent,
      body: { caption: "Donald Trump is a clown in this take" },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.json.code).toBe("CAPTION_INVALID");
    expect(invalid.json.violations.some((v: any) => v.code === "PERSONAL_NAME" || v.code === "LOADED_LANGUAGE")).toBe(true);
    const badVariant = await req("PATCH", `/api/v1/handoffs/${ho.json.handoffId}/caption`, {
      key: keys.agent,
      body: { caption: "Valid final caption", variantId: "cv_unknown_00000000" },
    });
    expect(badVariant.status).toBe(400);
    expect(badVariant.json.code).toBe("UNKNOWN_CAPTION_VARIANT");
    const otherDenied = await req("PATCH", `/api/v1/handoffs/${ho.json.handoffId}/caption`, { key: keys.other, body: { caption: "Hijacked caption" } });
    expect(otherDenied.status).toBe(403);
    const readerDenied = await req("PATCH", `/api/v1/handoffs/${ho.json.handoffId}/caption`, { key: keys.reader, body: { caption: "Hijacked caption" } });
    expect(readerDenied.status).toBe(403);
    const unauth = await req("PATCH", `/api/v1/handoffs/${ho.json.handoffId}/caption`, { body: { caption: "Hijacked caption" } });
    expect(unauth.status).toBe(401);
    // Version history unchanged after rejected edits.
    const unchanged = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}`);
    expect(unchanged.json.captionVersion).toBe(2);
    expect(unchanged.json.captionHistory).toHaveLength(2);
    expect(CAPTION_HISTORY_VERSION).toBe("caption-history-v1");
  });
});

describe("Signed short-lived deep links into the meme editor (PRJ-5880)", () => {
  it("issues signed links, verifies preload, rejects tampering/wrong-purpose/wrong-handoff and expires links", async () => {
    let clock = NOW.getTime();
    const { req, keys, pipeline } = await setup({
      env: { HANDOFF_LINK_SECRET: LINK_SECRET, HANDOFF_LINK_TTL_MINUTES: "5" },
      now: () => new Date(clock),
    });
    const story = storyFor(pipeline);
    const ho = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: story.id, format: "headline-remix", caption: "Link preload caption" },
    });
    expect(ho.status).toBe(200);
    const link = ho.json.handoffLink;
    expect(link.version).toBe(HANDOFF_LINK_VERSION);
    expect(link.purpose).toBe(HANDOFF_LINK_PURPOSE);
    expect(link.devFallback).toBe(false);
    expect(ho.json.deepLink).toBe(link.url);
    expect(link.url).toContain(`https://meme.humza.website/editor?handoff=${ho.json.handoffId}&token=`);
    expect(link.expiresAt).toBe(new Date(NOW.getTime() + 5 * 60_000).toISOString());
    expect(ho.json.payload.deepLink).toBe(link.url);

    const verified = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}/link?token=${encodeURIComponent(link.token)}`);
    expect(verified.status).toBe(200);
    expect(verified.json.purpose).toBe(HANDOFF_LINK_PURPOSE);
    expect(verified.json.singlePurpose).toBe(true);
    expect(verified.json.preload.caption).toBe("Link preload caption");
    expect(verified.json.preload.brief.headline).toBeTruthy();
    expect(verified.json.expiresAt).toBe(link.expiresAt);

    // Tampering invalidates signature.
    const tampered = `${link.token.slice(0, -3)}${link.token.slice(-3) === "abc" ? "abd" : "abc"}`;
    const tamperedRes = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}/link?token=${encodeURIComponent(tampered)}`);
    expect(tamperedRes.status).toBe(401);
    expect(tamperedRes.json.code).toBe("INVALID_LINK");
    // Signed for another handoff/path mismatch.
    const wrongId = await req("GET", `/api/v1/handoffs/ho_wrong/link?token=${encodeURIComponent(link.token)}`);
    expect(wrongId.status).toBe(401);
    expect(wrongId.json.code).toBe("INVALID_LINK");
    // Wrong purpose token rejected (single-purpose).
    const otherPurpose = await signHandoffLink({ handoffId: ho.json.handoffId, briefId: ho.json.briefId, secret: LINK_SECRET, now: new Date(clock), purpose: "api-access" });
    const wrongPurpose = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}/link?token=${encodeURIComponent(otherPurpose.token)}`);
    expect(wrongPurpose.status).toBe(401);
    expect(wrongPurpose.json.code).toBe("INVALID_LINK");
    expect(wrongPurpose.json.reason).toBe("wrong_purpose");
    // Token cannot be used as an API bearer key.
    const bearer = await req("GET", "/api/v1/claims/mine", { key: link.token });
    expect(bearer.status).toBe(401);

    // Link expiry (5 min TTL) while handoff remains within 6h.
    clock = NOW.getTime() + 6 * 60_000;
    const expired = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}/link?token=${encodeURIComponent(link.token)}`);
    expect(expired.status).toBe(410);
    expect(expired.json.code).toBe("LINK_EXPIRED");

    // Pure verification helpers + policy resolution/URL building.
    const policy = resolveHandoffLinkPolicy({ HANDOFF_LINK_TTL_MINUTES: "999" });
    expect(policy.ttlMinutes).toBe(30);
    expect(policy.devFallback).toBe(true);
    const customPolicy = resolveHandoffLinkPolicy({ HANDOFF_LINK_SECRET: LINK_SECRET, HANDOFF_LINK_TTL_MINUTES: "15" });
    expect(customPolicy).toMatchObject({ ttlMinutes: 15, devFallback: false });
    const signed = await signHandoffLink({ handoffId: "ho_1", briefId: "br_1", secret: LINK_SECRET, now: NOW, ttlMinutes: 15, notAfter: new Date(NOW.getTime() + 60_000) });
    expect(signed.expiresAt).toBe(new Date(NOW.getTime() + 60_000).toISOString());
    expect(buildHandoffLinkUrl("https://meme.humza.website/editor?x=1", "ho_1", signed.token)).toContain("&handoff=ho_1&token=");
    const ok = await verifyHandoffLinkToken(signed.token, { secret: LINK_SECRET, expectedHandoffId: "ho_1", now: NOW });
    expect(ok.ok).toBe(true);
    const bad = await verifyHandoffLinkToken(signed.token, { secret: "different-key", expectedHandoffId: "ho_1", now: NOW });
    expect(bad).toMatchObject({ ok: false, reason: "bad_signature" });
    const malformed = await verifyHandoffLinkToken("not-a-token", { secret: LINK_SECRET, now: NOW });
    expect(malformed).toMatchObject({ ok: false, reason: "malformed" });
  });
});

describe("Headline-remix inputs: original vs reframed pairs (PRJ-5882)", () => {
  it("emits generated neutral/opposite-lean rewrites and every loaded word traces to original headline text", () => {
    const headline = "Chancellor slams 'clown' opponents over tax relief plan";
    const remix = buildHeadlineRemix({ headline, sourceName: "BBC News", url: "https://bbc.example/budget", biasScore: 25, now: NOW });
    expect(remix.version).toBe(HEADLINE_REMIX_VERSION);
    expect(remix.generated).toBe(true);
    expect(remix.label).toBe("generated_headline_remix");
    expect(remix.labelText).toMatch(/generated/i);
    expect(remix.original).toMatchObject({ headline, sourceName: "BBC News", url: "https://bbc.example/budget" });
    expect(remix.neutralRewrite.generated).toBe(true);
    expect(remix.neutralRewrite.label).toBe("generated");
    expect(remix.neutralRewrite.text).toMatch(/^Generated neutral rewrite:/);
    expect(remix.neutralRewrite.text).toContain("criticises");
    expect(remix.neutralRewrite.text).toContain("critic");
    expect(remix.neutralRewrite.text).not.toContain("slams");
    expect(remix.oppositeLeanRewrite.generated).toBe(true);
    expect(remix.oppositeLeanRewrite.label).toBe("generated");
    expect(remix.oppositeLeanRewrite.direction).toBe("left"); // right-leaning headline -> opposite left
    expect(remix.oppositeLeanRewrite.text).toMatch(/^Generated left-leaning rewrite:/);
    expect(remix.oppositeLeanRewrite.notes.join(" ")).toMatch(/generated/i);
    expect(remix.loadedWords.length).toBeGreaterThan(0);
    for (const c of remix.loadedWords) {
      expect(c.trace.field).toBe("headline");
      expect(c.trace.matchedText).toBe(headline.slice(c.trace.start, c.trace.end));
      expect(c.trace.matchedText.toLowerCase()).toBe(c.term.toLowerCase());
      expect(c.trace.context.length).toBeGreaterThan(0);
      expect(["loaded", "left_cue", "right_cue", "establishment_cue"]).toContain(c.category);
    }
    expect(remix.loadedWords.some((c) => c.term.toLowerCase() === "slams")).toBe(true);
    expect(remix.loadedWords.some((c) => c.term.toLowerCase() === "tax relief")).toBe(true);
    expect(remix.disclaimer).toMatch(/generated/i);
    // Left-leaning headline flips the other way; no-cue headline still produces labelled generated drafts.
    const left = buildHeadlineRemix({ headline: "Union backs workers' rights and public services", sourceName: "Guardian Like", biasScore: -30, now: NOW });
    expect(left.oppositeLeanRewrite.direction).toBe("right");
    const plain = buildHeadlineRemix({ headline: "Council publishes annual report", sourceName: "BBC News", now: NOW });
    expect(plain.neutralRewrite.generated).toBe(true);
    expect(plain.oppositeLeanRewrite.generated).toBe(true);
  });

  it("exposes headlineRemix in full brief/handoff payloads and validates against the MemeBrief schema; compact strips it", async () => {
    const { req, keys, pipeline } = await setup();
    const story = storyFor(pipeline);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.status).toBe(200);
    const b = brief.json.brief ?? brief.json;
    expect(MemeBriefSchema.parse(b).headlineRemix?.version).toBe(HEADLINE_REMIX_VERSION);
    expect(b.headlineRemix.generated).toBe(true);
    expect(b.headlineRemix.loadedWords.every((c: any) => b.headlineRemix.original.headline.slice(c.trace.start, c.trace.end) === c.trace.matchedText)).toBe(true);
    const ho = await req("POST", "/api/v1/handoff", { key: keys.agent, body: { storyId: story.id, format: "headline-remix", caption: "Remix handoff caption" } });
    expect(ho.status).toBe(200);
    expect(ho.json.payload.headlineRemix.version).toBe(HEADLINE_REMIX_VERSION);
    const compact = await req("POST", "/api/v1/pick", { key: keys.agent, body: { preset: "meme-hunt", mode: "compact" } });
    expect(compact.status).toBe(200);
    expect(compact.json.brief.headlineRemix).toBeUndefined();
  });
});

describe("Caption A/B variants and selection feedback (PRJ-5897)", () => {
  it("returns 3 caption variants with stable IDs, persists selected variant and breaks down feedback by style", async () => {
    const { req, keys, pipeline } = await setup();
    const story = storyFor(pipeline);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.status).toBe(200);
    const b = brief.json.brief ?? brief.json;
    expect(b.captionDrafts).toHaveLength(3);
    const variants = b.captionDrafts as { variantId: string; style: string; text: string; passesGuardrails: boolean }[];
    expect(new Set(variants.map((v) => v.variantId)).size).toBe(3);
    for (const v of variants) {
      expect(v.variantId).toMatch(/^cv_/);
      expect(v.passesGuardrails).toBe(true);
      expect(v.variantId).toBe(makeCaptionVariantId(v.style, v.text));
      expect(styleFromCaptionVariantId(v.variantId)).toBe(v.style);
    }
    expect(CAPTION_VARIANT_VERSION).toBe("caption-variants-v1");
    const picked = variants[1];

    // Selecting variant persists variant attribution + caption version 1.
    const ho = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: story.id, format: "headline-remix", captionVariantId: picked.variantId },
    });
    expect(ho.status).toBe(200);
    expect(ho.json.caption).toBe(picked.text);
    expect(ho.json.captionVariantId).toBe(picked.variantId);
    expect(ho.json.captionStyle).toBe(picked.style);
    expect(ho.json.captionHistory[0]).toMatchObject({ version: 1, source: "variant_selection", variantId: picked.variantId, style: picked.style });
    expect(ho.json.captionVariants.count).toBe(3);
    const badVariant = await req("POST", "/api/v1/handoff", {
      key: keys.agent,
      body: { storyId: story.id, format: "chart", captionVariantId: "cv_missing_00000000" },
    });
    expect(badVariant.status).toBe(400);
    expect(badVariant.json.code).toBe("UNKNOWN_CAPTION_VARIANT");
    const stored = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}`);
    expect(stored.json.captionVariantId).toBe(picked.variantId);
    expect(stored.json.captionStyle).toBe(picked.style);

    // Feedback joins variant ID + style and admin report breaks down by variant style.
    const fb1 = await req("POST", "/api/v1/feedback", {
      key: keys.agent,
      body: { storyId: story.id, claimId: ho.json.claimId ?? undefined, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/1", captionVariantId: picked.variantId, captionStyle: picked.style },
    });
    expect(fb1.status).toBe(200);
    expect(fb1.json.captionVariantId).toBe(picked.variantId);
    expect(fb1.json.captionStyle).toBe(picked.style);
    const fb2 = await req("POST", "/api/v1/feedback", {
      key: keys.agent,
      body: { storyId: story.id, reasonCode: "dud", outcome: "rejected", note: "other style did not land", captionVariantId: variants[0].variantId, captionStyle: variants[0].style },
    });
    expect(fb2.status).toBe(200);
    expect(fb2.json.captionStyle).toBe(variants[0].style);
    // Style can be derived from variantId when omitted.
    const fb3 = await req("POST", "/api/v1/feedback", {
      key: keys.agent,
      body: { storyId: story.id, reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/2", note: "derived style", captionVariantId: variants[2].variantId },
    });
    expect(fb3.status).toBe(200);
    expect(fb3.json.captionStyle).toBe(variants[2].style);

    expect((await req("GET", "/api/v1/admin/feedback/summary", { key: keys.reader })).status).toBe(403);
    const summary = await req("GET", "/api/v1/admin/feedback/summary", { key: keys.admin });
    expect(summary.status).toBe(200);
    expect(summary.json.totalCaptionFeedback).toBeGreaterThanOrEqual(3);
    const pickedRow = summary.json.byCaptionStyle.find((r: any) => r.captionStyle === picked.style);
    expect(pickedRow).toBeTruthy();
    expect(pickedRow.posted).toBeGreaterThanOrEqual(1);
    expect(pickedRow.total).toBeGreaterThanOrEqual(1);
    expect(summary.json.byCaptionStyle.some((r: any) => r.captionStyle === variants[0].style && r.rejected >= 1)).toBe(true);
    expect(summary.json.byCaptionStyle.every((r: any) => r.topReasons.every((x: any) => typeof x.count === "number"))).toBe(true);
  });
});

describe("Long-description generator inputs spec (PRJ-5890)", () => {
  it("builds hook/lore/receipts/hashtags drafts with source links, hashtag cap and personal-name masking", () => {
    const draft = buildLongDescription({
      headline: "Keir Starmer announces new budget as Donald Trump reacts",
      excerpt: "Westminster reacts to the chancellor's budget and tax changes.",
      sourceName: "BBC News",
      sourceUrl: "https://bbc.example/budget",
      topics: ["politics", "business"],
      entities: [
        { name: "Bank of England", type: "org" },
        { name: "Keir Starmer", type: "person" },
      ],
      angle: { id: "contrast", label: "Same story, different headlines", description: "Show how outlets framed the same story differently." },
      memeText: "No notes, just the framing - Donald Trump edition",
      sourceLinks: [{ label: "Guardian Like", url: "https://guardian.example/budget" }],
      hashtags: ["#ukpolitics", "#fyp", "#ukeconomy", "#business", "#news", "#extra"],
      now: NOW,
    });
    expect(draft.version).toBe(LONG_DESCRIPTION_VERSION);
    expect(draft.generated).toBe(true);
    expect(draft.label).toBe("generated_long_description");
    expect(Object.keys(draft.sections)).toEqual(["hook", "lore", "receipts", "hashtags"]);
    expect(draft.sections.hook).toContain("Same story, different headlines");
    expect(draft.sections.hook).not.toMatch(/Keir Starmer|Donald Trump/);
    expect(draft.sections.hook).toContain("[name omitted]");
    expect(draft.sections.lore).toContain("Bank of England");
    expect(draft.sections.lore).not.toMatch(/Keir Starmer/);
    expect(draft.sections.receipts).toContain("https://bbc.example/budget");
    expect(draft.sections.receipts).toContain("https://guardian.example/budget");
    expect(draft.sections.receipts).toContain("BBC News");
    expect(draft.sourceLinks.map((l) => l.url)).toEqual(["https://bbc.example/budget", "https://guardian.example/budget"]);
    expect(draft.hashtags.length).toBeLessThanOrEqual(5);
    expect(draft.hashtags).not.toContain("#fyp");
    for (const h of draft.hashtags) expect(isHashtagAllowed(h)).toBe(true);
    expect(draft.sections.hashtags).toBe(draft.hashtags.join(" "));
    expect(draft.inputsUsed.join(" ")).toContain("story dossier");
    expect(draft.captionSafetyNote).toMatch(/personal names/i);
    expect(draft.provenance.spec).toBe("hook -> lore -> receipts -> hashtags");

    // Default hashtag suggestion from story context still respects banned check/cap; no names converted.
    const noTags = buildLongDescription({
      headline: "Chancellor unveils budget for working families",
      sourceName: "BBC News",
      sourceUrl: "https://bbc.example/budget2",
      topics: ["politics", "business"],
      entities: [{ name: "Jane Doe", type: "person" }],
      now: NOW,
    });
    expect(noTags.hashtags.length).toBeGreaterThan(0);
    expect(noTags.hashtags.length).toBeLessThanOrEqual(5);
    expect(noTags.hashtags.join(" ")).not.toContain("janedoe");
    for (const h of noTags.hashtags) expect(isHashtagAllowed(h)).toBe(true);
  });

  it("exposes longDescription in full brief/handoff payloads with source links, strips it in compact", async () => {
    const { req, keys, pipeline } = await setup();
    const story = storyFor(pipeline);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.status).toBe(200);
    const b = brief.json.brief ?? brief.json;
    expect(MemeBriefSchema.parse(b).longDescription?.version).toBe(LONG_DESCRIPTION_VERSION);
    expect(b.longDescription.sections.receipts).toContain(b.source.url);
    expect(b.longDescription.sourceLinks.length).toBeGreaterThan(0);
    expect(b.longDescription.sections.hashtags.length).toBeGreaterThan(0);
    const ho = await req("POST", "/api/v1/handoff", { key: keys.agent, body: { storyId: story.id, format: "long-description", caption: "Long description caption" } });
    expect(ho.status).toBe(200);
    expect(ho.json.payload.longDescription.version).toBe(LONG_DESCRIPTION_VERSION);
    const compact = await req("POST", "/api/v1/pick", { key: keys.agent, body: { preset: "meme-hunt", mode: "compact" } });
    expect(compact.status).toBe(200);
    expect(compact.json.brief.longDescription).toBeUndefined();
  });
});

describe("Documentation for handoff caption sync, signed links, headline remix and long descriptions", () => {
  it("documents versions, endpoints, inputs/sections and style examples", () => {
    const sync = readFileSync(path.join(root, "docs/architecture/HANDOFF_CAPTION_SYNC.md"), "utf8");
    for (const term of ["PRJ-5886", "PATCH /api/v1/handoffs/:handoffId/caption", "captionVersion", "captionHistory", "CAPTION_INVALID", "handoff.caption_updated", "syncedToClaim"]) expect(sync).toContain(term);
    const link = readFileSync(path.join(root, "docs/architecture/HANDOFF_DEEP_LINK.md"), "utf8");
    for (const term of ["PRJ-5880", "HANDOFF_LINK_SECRET", "HANDOFF_LINK_TTL_MINUTES", "meme-editor", "GET /api/v1/handoffs/:handoffId/link", "LINK_EXPIRED", "INVALID_LINK", "single-purpose"]) expect(link).toContain(term);
    const remix = readFileSync(path.join(root, "docs/architecture/HEADLINE_REMIX.md"), "utf8");
    for (const term of ["PRJ-5882", "headline-remix-v1", "neutralRewrite", "oppositeLeanRewrite", "loadedWords", "generated", "headlineRemix"]) expect(remix).toContain(term);
    const longdesc = readFileSync(path.join(root, "docs/architecture/LONG_DESCRIPTION.md"), "utf8");
    for (const term of ["PRJ-5890", "long-description-v1", "hook", "lore", "receipts", "hashtags", "@unsolicited.lore.drops", "Style examples", "longDescription"]) expect(longdesc).toContain(term);
    const guide = readFileSync(path.join(root, "docs/api/AGENT_GUIDE.md"), "utf8");
    for (const term of ["PATCH /api/v1/handoffs/:handoffId/caption", "GET /api/v1/handoffs/:handoffId/link", "captionVariantId", "headlineRemix", "longDescription"]) expect(guide).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0023_handoff_caption_sync");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const ticket of ["PRJ-5886", "PRJ-5880", "PRJ-5882", "PRJ-5897", "PRJ-5890"]) expect(changelog).toContain(ticket);
  });
});
