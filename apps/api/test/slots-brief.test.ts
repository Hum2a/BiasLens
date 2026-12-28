import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  parseTargetSlot,
  slotsConflict,
  SLOT_CONFLICT_COOLDOWN_MINUTES,
  validateCaption,
  type Feed,
  type FeedItem,
  type Publisher,
} from "@biaslens/shared";
import { runPipeline, renderHookTemplatesForFormat, renderHookTemplates } from "@biaslens/core";
import { parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

async function setup() {
  const now = () => new Date("2026-12-28T12:30:00Z");
  const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
  const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
  const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
  for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
  for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
  for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
  const pipeline = runPipeline(raw, { now: now(), publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
  const meme = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_meme_slots_secret_01" });
  const other = await makeApiKeyRecord({ agent: "other-agent", scopes: ["stories:read", "stories:claim", "handoff:write"], key: "bl_live_other_slots_secret_02" });
  const keys = { meme: meme.plaintext!, other: other.plaintext! };
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [meme.record, other.record] });
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now, apiKeys: [meme.record, other.record] });
  const req = async (method: string, p: string, opts: { key?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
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
  return { req, keys, pipeline };
}

describe("Scheduled-post target slots in Europe/London (PRJ-5887)", () => {
  it("parses naive London times/ISO offsets, handles DST and rejects past/far/invalid slots", () => {
    const winterNow = new Date("2026-12-28T12:30:00Z");
    const winter = parseTargetSlot("2026-12-28T18:00", winterNow)!;
    expect(winter.iso).toBe("2026-12-28T18:00:00.000Z"); // GMT in December
    expect(winter.londonLabel).toContain("18:00");
    expect(winter.londonLabel).toContain("Europe/London");
    const summerNow = new Date("2026-07-01T12:00:00Z");
    const summer = parseTargetSlot("2026-07-01T18:00", summerNow)!;
    expect(summer.iso).toBe("2026-07-01T17:00:00.000Z"); // BST = UTC+1 in July
    const explicit = parseTargetSlot("2026-12-28T18:00:00+01:00", winterNow)!;
    expect(explicit.iso).toBe("2026-12-28T17:00:00.000Z");
    expect(explicit.londonLabel).toContain("17:00");
    expect(parseTargetSlot("", winterNow)).toBeNull();
    expect(parseTargetSlot("not a date", winterNow)).toBeNull();
    expect(parseTargetSlot("2026-12-28T12:00", winterNow)).toBeNull(); // more than 5 min in the past
    expect(parseTargetSlot("2027-01-20T18:00", winterNow)).toBeNull(); // >14 days ahead
    expect(parseTargetSlot("2026-12-28T18:00:30", winterNow)!.iso).toBe("2026-12-28T18:00:30.000Z");
    // Conflict window: ±30 min strict
    expect(SLOT_CONFLICT_COOLDOWN_MINUTES).toBe(30);
    expect(slotsConflict("2026-12-28T18:00:00Z", "2026-12-28T18:29:00Z")).toBe(true);
    expect(slotsConflict("2026-12-28T18:00:00Z", "2026-12-28T18:30:00Z")).toBe(false);
  });

  it("stores targetSlot on claims, reuses it, warns on slot conflicts, and rejects invalid slots", async () => {
    const { req, keys, pipeline } = await setup();
    const [storyA, storyB, storyC] = pipeline.stories;
    const invalid = await req("POST", `/api/v1/stories/${storyA.id}/claim`, { key: keys.meme, body: { targetSlot: "not-a-slot" } });
    expect(invalid.status).toBe(400);
    expect(invalid.json.detail).toContain("targetSlot");
    const past = await req("POST", `/api/v1/stories/${storyA.id}/claim`, { key: keys.meme, body: { targetSlot: "2026-12-20T18:00" } });
    expect(past.status).toBe(400);

    const claimA = await req("POST", `/api/v1/stories/${storyA.id}/claim`, { key: keys.meme, body: { intent: "meme", ttlSeconds: 900, targetSlot: "2026-12-28T18:00" } });
    expect(claimA.status).toBe(200);
    expect(claimA.json.targetSlot).toBe("2026-12-28T18:00:00.000Z");
    expect(claimA.json.targetSlotLabel).toContain("18:00");
    expect(claimA.json.slotWarning).toBeUndefined();
    // Same-agent reuse keeps the stored slot
    const reuse = await req("POST", `/api/v1/stories/${storyA.id}/claim`, { key: keys.meme, body: { targetSlot: "2026-12-28T18:00" } });
    expect(reuse.json.reused).toBe(true);
    expect(reuse.json.targetSlot).toBe("2026-12-28T18:00:00.000Z");

    // Another agent claiming a different story within 30 minutes gets a warning (not a block) and stores its slot
    const claimB = await req("POST", `/api/v1/stories/${storyB.id}/claim`, { key: keys.other, body: { targetSlot: "2026-12-28T18:20" } });
    expect(claimB.status).toBe(200);
    expect(claimB.json.targetSlot).toBe("2026-12-28T18:20:00.000Z");
    expect(claimB.json.slotWarning).toContain("Slot conflict warning: 1 other queued claim");
    expect(claimB.json.slotWarning).toContain("30 minutes");
    // Outside the 30-minute cooldown no warning
    const claimC = await req("POST", `/api/v1/stories/${storyC.id}/claim`, { key: keys.meme, body: { targetSlot: "2026-12-28T19:00" } });
    expect(claimC.status).toBe(200);
    expect(claimC.json.slotWarning).toBeUndefined();

    // Claim record/list preserves slot
    const mine = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    const stored = mine.json.items.find((c: any) => c.claimId === claimA.json.claimId);
    expect(stored.targetSlot).toBe("2026-12-28T18:00:00.000Z");
  });

  it("stores targetSlot on handoffs and CNT draft payload, with conflict warnings against other queued claims", async () => {
    const { req, keys, pipeline } = await setup();
    const [storyA, storyB] = pipeline.stories;
    const claimA = await req("POST", `/api/v1/stories/${storyA.id}/claim`, { key: keys.meme, body: { ttlSeconds: 900 } });
    expect(claimA.status).toBe(200);
    await req("POST", `/api/v1/stories/${storyB.id}/claim`, { key: keys.other, body: { targetSlot: "2026-12-28T18:00" } });

    const bad = await req("POST", "/api/v1/handoff", { key: keys.meme, body: { storyId: storyA.id, claimId: claimA.json.claimId, targetSlot: "tomorrow-ish" } });
    expect(bad.status).toBe(400);
    expect(bad.json.detail).toContain("targetSlot");

    const ho = await req("POST", "/api/v1/handoff", { key: keys.meme, body: { storyId: storyA.id, claimId: claimA.json.claimId, format: "two-panel", targetSlot: "2026-12-28T18:05" } });
    expect(ho.status).toBe(200);
    expect(ho.json.targetSlot).toBe("2026-12-28T18:05:00.000Z");
    expect(ho.json.targetSlotLabel).toContain("18:05");
    expect(ho.json.slotWarning).toContain("Slot conflict warning: 1 other queued claim");
    expect(ho.json.payload.targetSlot).toBe("2026-12-28T18:05:00.000Z");
    const fetched = await req("GET", `/api/v1/handoffs/${ho.json.handoffId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.json.targetSlot).toBe("2026-12-28T18:05:00.000Z");
    expect(fetched.json.payload.targetSlot).toBe("2026-12-28T18:05:00.000Z");

    // Handoff without targetSlot stays null and no warning
    const plain = await req("POST", "/api/v1/handoff", { key: keys.meme, body: { storyId: storyA.id, format: "headline-remix" } });
    expect(plain.status).toBe(200);
    expect(plain.json.targetSlot).toBeNull();
    expect(plain.json.slotWarning).toBeUndefined();
    expect(plain.json.payload.targetSlot).toBeNull();
  });
});

describe("Hook-first caption templates per meme format (PRJ-5895)", () => {
  it("renders hook-first templates with brief data and guardrails; falls back safely on personal names", () => {
    const ctx = { headline: "Village elects cat as honorary mayor", sourceName: "BBC News", spread: 42, outlets: 2 };
    for (const format of ["headline-remix", "two-panel-pov", "reaction-caption", "before-after", "lore-card", "tier-list", "chart", "long-description"]) {
      const templates = renderHookTemplatesForFormat(format, ctx);
      expect(templates.length, format).toBeGreaterThanOrEqual(1);
      const t = templates[0];
      expect(t.format).toBe(format);
      expect(t.label.length).toBeGreaterThan(3);
      expect(t.text.length).toBeGreaterThan(10);
      expect(Array.isArray(t.slots)).toBe(true);
      expect(t.passesGuardrails).toBe(true);
      expect(validateCaption(t.text, { allowSourceUrl: false }).ok).toBe(true);
    }
    expect(renderHookTemplatesForFormat("headline-remix", ctx)[0].text).toContain("Village elects cat as honorary mayor");
    expect(renderHookTemplatesForFormat("chart", ctx)[0].text).toContain("42/100");
    expect(renderHookTemplatesForFormat("chart", ctx)[0].text).toContain("2 outlet");
    expect(renderHookTemplatesForFormat("two-panel-pov", ctx)[0].text).toContain("BBC News");
    // Personal names in headline are never emitted in hook templates
    const named = renderHookTemplatesForFormat("headline-remix", { headline: "Donald Trump announces new policy", sourceName: "BBC News" });
    expect(named.length).toBeGreaterThanOrEqual(1);
    for (const t of named) {
      expect(t.text).not.toMatch(/Donald|Trump/i);
      expect(t.passesGuardrails).toBe(true);
    }
    const multi = renderHookTemplates(["headline-remix", "two-panel-pov", "reaction-caption", "chart", "before-after", "lore-card"], ctx);
    expect(multi.length).toBe(4); // capped to 4 formats
    expect(new Set(multi.map((m) => m.format)).size).toBe(4);
  });

  it("includes hookTemplates and targetSlot in brief responses and handoff payloads", async () => {
    const { req, keys, pipeline } = await setup();
    const story = pipeline.stories[0];
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt`);
    expect(brief.status).toBe(200);
    const b = brief.json.brief ?? brief.json;
    expect(Array.isArray(b.hookTemplates)).toBe(true);
    expect(b.hookTemplates.length).toBeGreaterThan(0);
    expect(b.hookTemplates.length).toBeLessThanOrEqual(4);
    const formats = b.suggestedFormats;
    for (const t of b.hookTemplates) {
      expect(formats).toContain(t.format);
      expect(t.passesGuardrails).toBe(true);
      expect(validateCaption(t.text, { allowSourceUrl: false }).ok).toBe(true);
      expect(t.text).not.toMatch(/<|>/);
    }
    // Agent override path: brief still includes captionDrafts + captionPolicy; custom captions validated via API
    expect(b.captionDrafts.length).toBeGreaterThan(0);
    expect(b.captionPolicy).toBeTruthy();
    const custom = "Same story, different headlines — the framing is the meme. #news";
    const valid = await req("POST", "/api/v1/captions/validate", { body: { text: custom, sourceUrl: story.url } });
    expect(valid.status).toBe(200);
    expect(valid.json.ok).toBe(true);
    const override = await req("POST", "/api/v1/handoff", { key: keys.meme, body: { storyId: story.id, format: "headline-remix", targetSlot: "2026-12-28T18:00" } });
    expect(override.status).toBe(200);
    const pt = override.json.payload.hookTemplates;
    expect(Array.isArray(pt)).toBe(true);
    expect(pt.length).toBeGreaterThan(0);
    expect(override.json.payload.targetSlot).toBe("2026-12-28T18:00:00.000Z");
  });
});
