import { describe, expect, it } from "vitest";
import { PRESETS, PRESET_VERSION } from "@biaslens/shared";
import { scoreStory } from "@biaslens/core";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const NOW = new Date("2026-12-28T12:30:00Z");
const baseInput = {
  title: "Council approves new budget after long debate",
  excerpt: "The council approved the budget plan following a long debate in the chamber.",
  sourceId: "bbc-news",
  publishedAt: "2026-12-28T11:30:00Z",
  fetchedAt: NOW.toISOString(),
  topics: ["politics"],
  clusterSpread: 20,
  language: "en",
};

describe("Virality single-source penalty (PRJ-5788)", () => {
  it("penalises single-source unverified claims and rewards multi-source pickup", () => {
    const single = scoreStory({ ...baseInput, distinctSources: 1 }, NOW);
    const multi = scoreStory({ ...baseInput, distinctSources: 2 }, NOW);
    const many = scoreStory({ ...baseInput, distinctSources: 4 }, NOW);
    expect(single.virality.score).toBeLessThan(multi.virality.score);
    expect(multi.virality.score).toBeLessThan(many.virality.score);
    const penalty = single.virality.signals!.find((s) => s.type === "single_source_penalty");
    expect(penalty).toBeTruthy();
    expect(penalty!.value).toBe(8);
    expect(single.virality.signals!.find((s) => s.type === "single_source_penalty")!.evidence).toContain("single-source");
    expect(multi.virality.signals!.some((s) => s.type === "single_source_penalty")).toBe(false);
    expect(single.virality.signals!.some((s) => s.type === "distinct_sources" && s.value === 1)).toBe(true);
    expect(multi.virality.signals!.some((s) => s.type === "distinct_sources" && s.value === 2)).toBe(true);
  });
});

describe("Sensationalism cap under factual uncertainty (PRJ-5753)", () => {
  it("caps sensationalism contribution to memeability when legal/misinfo uncertainty flags are present", () => {
    const plain = scoreStory({ ...baseInput, title: "SHOCKING storm sparks fury and outrage", excerpt: "Shocking scenes spark fury and outrage across the city." }, NOW);
    const uncertain = scoreStory({ ...baseInput, title: "SHOCKING alleged storm sparks fury and outrage", excerpt: "Shocking scenes spark fury and outrage across the city." }, NOW);
    const plainRisk = plain.risk.flags.map((f) => f.type);
    const uncertainRisk = uncertain.risk.flags.map((f) => f.type);
    expect(plainRisk).not.toContain("defamation_legal");
    expect(uncertainRisk).toContain("defamation_legal");
    expect(uncertain.sensationalism!.score).toBeGreaterThan(0);
    const capped = uncertain.memeability.signals!.find((s) => s.type === "sensationalism_capped_uncertainty");
    expect(capped).toBeTruthy();
    expect(plain.memeability.signals!.some((s) => s.type === "sensationalism_capped_uncertainty")).toBe(false);
    expect(uncertain.memeability.score).toBeLessThanOrEqual(plain.memeability.score);
    // Without sensational cues there is nothing to cap and no spurious flag
    const calmUncertain = scoreStory({ ...baseInput, title: "Minister alleged to have met officials", excerpt: "A quiet report about a meeting." }, NOW);
    expect(calmUncertain.risk.flags.map((f) => f.type)).toContain("defamation_legal");
    expect(calmUncertain.memeability.signals!.some((s) => s.type === "sensationalism_capped_uncertainty")).toBe(false);
  });
});

describe("Composite preset version/changelog/rollback API (PRJ-5811)", () => {
  it("serves versioned presets, changelog deltas and rollback profile with caching", async () => {
    const store = new MemoryStore();
    const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW });
    const res = await app.request("/api/v1/presets");
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBeTruthy();
    expect(res.headers.get("cache-control")).toContain("max-age=300");
    const body = (await res.json()) as any;
    expect(body.presetVersion).toBe(PRESET_VERSION);
    expect(body.presets.length).toBe(Object.keys(PRESETS).length);
    const meme = body.presets.find((p: any) => p.id === "meme-hunt");
    expect(meme.weights).toEqual(PRESETS["meme-hunt"].weights);
    expect(meme.riskDemoteMultiplier).toBe(PRESETS["meme-hunt"].riskDemoteMultiplier);
    expect(meme.riskExcludeThreshold).toBe(85);
    expect(Array.isArray(body.changelog)).toBe(true);
    expect(body.changelog[0].version).toBe("presets-v2");
    expect(body.changelog[0].changes.length).toBeGreaterThan(0);
    for (const c of body.changelog[0].changes) {
      expect((PRESETS as Record<string, any>)[c.preset].weights[c.field]).toBe(c.after);
    }
    expect(body.rollback.supported).toBe(true);
    expect(body.rollback.previousProfileVersion).toBe("presets-v1");
    expect(body.rollback.weightsByPreset["meme-hunt"].memeability).toBe(0.45);
    expect(body.rollback.howTo).toContain("RANKING_CHANGELOG");
    // Conditional GET works through the shared ETag helper
    const res2 = await app.request("/api/v1/presets", { headers: { "If-None-Match": res.headers.get("etag")! } });
    expect(res2.status).toBe(304);
  });
});
