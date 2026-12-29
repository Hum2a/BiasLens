import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  MemeBriefSchema,
  VISUAL_POTENTIAL_VERSION,
  computeVisualPotential,
  assessFormatAssetPolicy,
  MEME_FORMATS,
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

function fixturePipeline() {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

async function setup() {
  const pipeline = fixturePipeline();
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_adm9_vis_secret_01" });
  const agent = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_mem9_vis_secret_02" });
  for (const r of [admin, agent]) await store.saveApiKey(r.record);
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1", COOLDOWNS_ENABLED: "false" }, now: () => NOW, apiKeys: [admin.record, agent.record] });
  const req = async (method: string, p: string, o: { key?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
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
  return { pipeline, req, keys: { admin: admin.plaintext!, agent: agent.plaintext! } };
}

describe("Visual-potential rubric: scene/character/prop clarity, metaphors and visual gags (PRJ-5762, PRJ-5763, PRJ-5765)", () => {
  it("scores every dimension with traceable evidence spans and detects metaphors and literal visual gags", () => {
    expect(VISUAL_POTENTIAL_VERSION).toBe("visual-potential-v1");
    const cat = computeVisualPotential({
      title: "Village elects cat as honorary mayor",
      excerpt: "Residents cheer as the cat takes office in a ceremony watched by dozens.",
      now: NOW,
    });
    expect(cat.version).toBe(VISUAL_POTENTIAL_VERSION);
    expect(cat.score).toBeGreaterThanOrEqual(0);
    expect(cat.score).toBeLessThanOrEqual(100);
    expect(cat.characters).toEqual(expect.arrayContaining(["cat", "mayor"]));
    expect(cat.dimensions.characterClarity).toBeGreaterThan(20);
    expect(cat.dimensions.sceneClarity).toBeGreaterThan(20);
    expect(cat.characters.length).toBeGreaterThan(0);
    for (const e of cat.evidence) {
      const text = e.field === "headline" ? "Village elects cat as honorary mayor" : "Residents cheer as the cat takes office in a ceremony watched by dozens.";
      expect(text.slice(e.start, e.end).toLowerCase()).toBe(e.term.toLowerCase());
    }
    expect(cat.evidence.some((e) => e.dimension === "character" && e.term === "cat")).toBe(true);

    const metaphor = computeVisualPotential({
      title: "Own goal: minister faces cabinet meltdown in political football row",
      excerpt: "Critics say the u-turn is a train wreck after a stormy week.",
      now: NOW,
    });
    expect(metaphor.metaphors.some((m) => m.term === "own goal" && m.kind === "visual_gag")).toBe(true);
    expect(metaphor.metaphors.some((m) => m.term === "political football" && m.kind === "metaphor")).toBe(true);
    expect(metaphor.metaphors.some((m) => m.term === "meltdown" && m.kind === "metaphor")).toBe(true);
    expect(metaphor.metaphors.some((m) => m.term === "u-turn" && m.field === "excerpt")).toBe(true);
    expect(metaphor.dimensions.imageability).toBeGreaterThan(cat.dimensions.imageability);
    for (const m of metaphor.metaphors) {
      const text = m.field === "headline" ? "Own goal: minister faces cabinet meltdown in political football row" : "Critics say the u-turn is a train wreck after a stormy week.";
      expect(text.slice(m.start, m.end).toLowerCase()).toBe(m.term);
    }

    const props = computeVisualPotential({
      title: "Chancellor opens budget box with trophy and cheese",
      excerpt: "A rocket, fossil and football were on display in the town hall.",
      now: NOW,
    });
    expect(props.props).toEqual(expect.arrayContaining(["box", "trophy", "cheese", "rocket", "fossil", "football"]));
    expect(props.dimensions.propClarity).toBeGreaterThan(50);
    expect(props.dimensions.sceneClarity).toBeGreaterThan(30);
  });
});

describe("Headline structures mapped to original-asset formats (PRJ-5766, PRJ-5767)", () => {
  it("maps list/quote/versus/timeline/explainer to catalogue formats and marks viability", () => {
    const cases: { title: string; structure: string; format: string }[] = [
      { title: "Top 5 best albums of the year", structure: "list", format: "tier-list" },
      { title: "Chancellor: 'We will deliver' for working families", structure: "quote", format: "reaction-caption" },
      { title: "England vs France: final showdown", structure: "versus", format: "two-panel-pov" },
      { title: "Before and after: council reverses U-turn on bin collection", structure: "timeline", format: "before-after" },
      { title: "Budget explained: how inflation affects interest rates", structure: "explainer", format: "long-description" },
    ];
    for (const c of cases) {
      const v = computeVisualPotential({ title: c.title, now: NOW });
      const structure = v.structures.find((s) => s.structure === c.structure);
      expect(structure, `${c.structure} in ${c.title}`).toBeTruthy();
      expect(structure!.mappedFormat).toBe(c.format);
      expect(structure!.matchedTerms.length).toBeGreaterThan(0);
      const mapped = v.mappedFormats.find((m) => m.structure === c.structure)!;
      expect(mapped.formatId).toBe(c.format);
      expect(mapped.viableOriginalAsset).toBe(true);
      expect(mapped.assetPolicy).toBe("original_layout_only");
      expect(v.viableOriginalAssetFormats).toContain(c.format);
      expect(v.topFormat).toBeTruthy();
      expect(v.viableOriginalAssetFormats).toContain(v.topFormat);
      expect(MEME_FORMATS.map((f) => f.id)).toContain(v.topFormat);
    }
  });
});

describe("Asset policy penalties for copyrighted stills and ripped assets (PRJ-5769)", () => {
  it("penalises and excludes non-original-asset formats from viability/top format", () => {
    expect(assessFormatAssetPolicy("original_layout_only")).toMatchObject({ viableOriginalAsset: true, penalty: 0 });
    expect(assessFormatAssetPolicy("cc0_assets_only")).toMatchObject({ viableOriginalAsset: true, penalty: 0 });
    expect(assessFormatAssetPolicy("user_owned_assets_only")).toMatchObject({ viableOriginalAsset: true, penalty: 0 });
    const copyright = assessFormatAssetPolicy("copyrighted_stills");
    expect(copyright).toMatchObject({ viableOriginalAsset: false, penalty: 45 });
    expect(copyright.reason).toMatch(/copyrighted/i);
    const ripped = assessFormatAssetPolicy("ripped_assets");
    expect(ripped).toMatchObject({ viableOriginalAsset: false, penalty: 60 });
    expect(ripped.reason).toMatch(/ripped/i);
    expect(assessFormatAssetPolicy("unknown")).toMatchObject({ viableOriginalAsset: false, penalty: 30 });

    const badPolicy = "copyrighted_stills";
    const onlyBad = [{ ...MEME_FORMATS[0], assetPolicy: badPolicy }] as any;
    const bad = computeVisualPotential({ title: "Council publishes annual report", catalogue: onlyBad, now: NOW });
    expect(bad.viableOriginalAssetFormats).toEqual([]);
    expect(bad.dimensions.originalAssetReadiness).toBeLessThan(100);
    expect(bad.dimensions.originalAssetReadiness).toBe(55);

    const mixed = MEME_FORMATS.map((f) => (f.id === "headline-remix" ? { ...f, assetPolicy: badPolicy } : f)) as any;
    const remixFallback = computeVisualPotential({ title: "Council publishes annual report", catalogue: mixed, now: NOW });
    expect(remixFallback.viableOriginalAssetFormats).not.toContain("headline-remix");
    expect(remixFallback.topFormat).not.toBe("headline-remix");
    expect(remixFallback.viableOriginalAssetFormats).toContain(remixFallback.topFormat);
  });
});

describe("Visual potential & format-fit exposure across pipeline and API headlines", () => {
  it("attaches valid visual scores/top formats/evidence to every pipeline story", () => {
    const pipeline = fixturePipeline();
    expect(pipeline.stories.length).toBeGreaterThan(0);
    for (const s of pipeline.stories) {
      expect(s.visual, s.id).toBeTruthy();
      expect(s.visual!.version).toBe(VISUAL_POTENTIAL_VERSION);
      expect(s.visual!.score).toBeGreaterThanOrEqual(0);
      expect(s.visual!.score).toBeLessThanOrEqual(100);
      expect(s.visual!.topFormat).toBeTruthy();
      expect(MEME_FORMATS.map((f) => f.id)).toContain(s.visual!.topFormat);
      expect(s.visual!.viableOriginalAssetFormats.length).toBeGreaterThan(0);
      expect(s.visual!.viableOriginalAssetFormats).toContain(s.visual!.topFormat);
      for (const cf of s.visual!.viableOriginalAssetFormats) {
        const def = MEME_FORMATS.find((f) => f.id === cf);
        expect(def, cf).toBeTruthy();
        expect(assessFormatAssetPolicy(def!.assetPolicy).viableOriginalAsset).toBe(true);
      }
      for (const e of s.visual!.evidence) {
        const text = e.field === "headline" ? s.title : s.excerpt ?? "";
        expect(text.slice(e.start, e.end).toLowerCase()).toBe(e.term.toLowerCase());
      }
    }
  });

  it("exposes visual/format-fit on search, dossier, feed, pick and full brief/handoff; top-ranked brief has a viable original-asset format", async () => {
    const { req, keys } = await setup();
    const compactList = await req("GET", "/api/v1/stories?limit=5&mode=compact");
    expect(compactList.status).toBe(200);
    expect(compactList.json.items.length).toBeGreaterThan(0);
    const fullList = await req("GET", "/api/v1/stories?limit=3&mode=full");
    for (const item of fullList.json.items) {
      expect(item.story.visual.version).toBe(VISUAL_POTENTIAL_VERSION);
      expect(item.story.visual.score).toBeGreaterThanOrEqual(0);
      expect(item.story.visual.topFormat).toBeTruthy();
      expect(Array.isArray(item.story.visual.evidence)).toBe(true);
      expect(item.story.visual.viableOriginalAssetFormats.length).toBeGreaterThan(0);
    }
    const search = fullList;
    const firstStoryId = search.json.items[0].story.id;
    const dossier = await req("GET", `/api/v1/stories/${firstStoryId}?mode=full`);
    expect(dossier.status).toBe(200);
    expect(dossier.json.story.visual.version).toBe(VISUAL_POTENTIAL_VERSION);
    expect(dossier.json.story.visual.evidence.length).toBeGreaterThanOrEqual(0);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.status).toBe(200);
    expect(feed.json.items.length).toBeGreaterThan(0);
    for (const item of feed.json.items) {
      expect(item.visual).toBeTruthy();
      expect(typeof item.visual.score).toBe("number");
      expect(item.visual.topFormat).toBeTruthy();
    }
    const pick = await req("POST", "/api/v1/pick", { key: keys.agent, body: { preset: "meme-hunt", mode: "compact" } });
    expect(pick.status).toBe(200);
    expect(pick.json.story.visual.score).toBeGreaterThanOrEqual(0);
    expect(pick.json.story.visual.topFormat).toBeTruthy();
    expect(pick.json.brief.visual).toBeUndefined(); // compact brief stays lean
    const full = await req("GET", `/api/v1/stories/${pick.json.story.id}/brief?preset=meme-hunt&mode=full`);
    expect(full.status).toBe(200);
    const b = full.json.brief ?? full.json;
    const parsed = MemeBriefSchema.parse(b);
    expect(parsed.visual?.version).toBe(VISUAL_POTENTIAL_VERSION);
    expect(b.visual.viableOriginalAssetFormats).toContain(b.visual.topFormat);
    expect(Array.isArray(b.formatFit)).toBe(true);
    expect(b.formatFit.length).toBeGreaterThan(0);
    for (const fit of b.formatFit) {
      expect(assessFormatAssetPolicy(fit.assetPolicy).viableOriginalAsset).toBe(true);
    }
    // Top-ranked item has at least one viable original-asset format in the brief.
    expect(b.formatFit.some((fit: any) => b.visual.viableOriginalAssetFormats.includes(fit.formatId))).toBe(true);
    const ho = await req("POST", "/api/v1/handoff", { key: keys.agent, body: { storyId: pick.json.story.id, format: "headline-remix", caption: "Visual rubric handoff caption" } });
    expect(ho.status).toBe(200);
    expect(ho.json.payload.visual.version).toBe(VISUAL_POTENTIAL_VERSION);
    expect(ho.json.payload.formatFit.every((f: any) => assessFormatAssetPolicy(f.assetPolicy).viableOriginalAsset)).toBe(true);
  });
});

describe("Documentation for visual potential and format-fit rubric", () => {
  it("documents PRJ tickets, dimensions, structure mappings, asset penalties and exposure", () => {
    const doc = readFileSync(path.join(root, "docs/architecture/VISUAL_POTENTIAL.md"), "utf8");
    for (const term of ["PRJ-5762", "PRJ-5763", "PRJ-5765", "PRJ-5766", "PRJ-5767", "PRJ-5769", "visual-potential-v1", "sceneClarity", "characterClarity", "propClarity", "imageability", "originalAssetReadiness", "list", "quote", "versus", "timeline", "explainer", "assessFormatAssetPolicy", "copyrighted_stills", "ripped_assets", "viableOriginalAssetFormats", "visual_json"]) {
      expect(doc).toContain(term);
    }
    const guide = readFileSync(path.join(root, "docs/api/AGENT_GUIDE.md"), "utf8");
    for (const term of ["visual-potential-v1", "visual", "mappedFormats", "assessFormatAssetPolicy"]) expect(guide).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0024_story_visual");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const ticket of ["PRJ-5762", "PRJ-5763", "PRJ-5765", "PRJ-5766", "PRJ-5767", "PRJ-5769"]) expect(changelog).toContain(ticket);
  });
});
