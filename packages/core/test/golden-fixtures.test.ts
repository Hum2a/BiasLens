import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { FeedItemSchema, SOURCE_REGISTRY_SEED, StorySchema, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { normalizeArticle } from "../src/index";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");

interface GoldenEntry {
  id: string;
  parser: string;
  file: string;
  baseUrl: string | null;
  itemCount: number;
  items: FeedItem[];
}

const golden = JSON.parse(fixture("evals/golden-parse.json")) as { version: string; entries: GoldenEntry[] };

async function parseGoldenEntry(entry: GoldenEntry): Promise<FeedItem[]> {
  const ing = await import("../../../packages/ingestion/src/index");
  const xml = fixture(entry.file);
  switch (entry.parser) {
    case "parseFeedXml":
      return ing.parseFeedXml(xml, entry.baseUrl ?? undefined);
    case "parseJsonFeed":
      return ing.parseJsonFeed(xml, entry.baseUrl ?? undefined);
    case "parseNewsSitemap":
      return ing.parseNewsSitemap(xml, entry.baseUrl ?? undefined);
    case "parseGdeltResponse":
      return ing.parseGdeltResponse(xml);
    case "parseGuardianResponse":
      return ing.parseGuardianResponse(xml).items;
    default:
      throw new Error(`unknown golden parser ${entry.parser}`);
  }
}

describe("recorded feed fixtures, golden files and parser contracts (PRJ-5611)", () => {
  it("covers every recorded parser fixture in the golden file (no live network)", () => {
    expect(golden.version).toBe("golden-parse-v1");
    expect(golden.entries.length).toBeGreaterThanOrEqual(8);
    expect(golden.entries.reduce((n, e) => n + e.itemCount, 0)).toBeGreaterThanOrEqual(25);
    const files = new Set(golden.entries.map((e) => e.file));
    for (const f of ["rss/bbc-world.xml", "rss/guardian-atom.xml", "rss/generic-rss.xml", "rss/rdf.xml", "jsonfeed.json", "news-sitemap.xml", "gdelt.json", "guardian-api.json"]) {
      expect(files.has(f), `golden coverage for ${f}`).toBe(true);
      expect(existsSync(path.join(root, "fixtures", f))).toBe(true);
      expect(fixture(f).length).toBeGreaterThan(50);
    }
    const parsers = new Set(golden.entries.map((e) => e.parser));
    for (const p of ["parseFeedXml", "parseJsonFeed", "parseNewsSitemap", "parseGdeltResponse", "parseGuardianResponse"]) {
      expect(parsers.has(p), `golden coverage for ${p}`).toBe(true);
    }
  });

  for (const entry of golden.entries) {
    it(`matches golden parse output deterministically for ${entry.id} (${entry.parser})`, async () => {
      const first = await parseGoldenEntry(entry);
      const second = await parseGoldenEntry(entry);
      expect(first.length).toBe(entry.itemCount);
      expect(second).toEqual(first); // deterministic across repeated parses
      expect(first).toEqual(entry.items); // matches committed golden file
      for (const item of first) {
        const parsed = FeedItemSchema.safeParse(item);
        expect(parsed.success, `${entry.id}: ${JSON.stringify(parsed.success ? null : parsed.error.issues[0])}`).toBe(true);
        expect(item.title.length).toBeGreaterThan(0);
        expect(item.url).toMatch(/^https?:\/\//);
        expect((item.excerpt ?? "").length).toBeLessThanOrEqual(280);
        if (item.publishedAt) {
          // UTC ISO-8601 timestamps only (Z-normalised).
          expect(item.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        }
      }
    });
  }

  it("normalises golden items to StorySchema with UTC timestamps, language, attribution and rights flags", async () => {
    const feed: Feed = {
      ...SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!,
      id: "golden-synthetic-feed",
      licenceStatus: "metadata_only",
      paywall: true,
    };
    const publisher: Publisher = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
    let checked = 0;
    for (const entry of golden.entries) {
      for (const item of entry.items.slice(0, 2)) {
        const story = normalizeArticle({ item, feed, publisher }, { now: NOW });
        if (!story) continue; // item rejected by normalisation (e.g. unsafe URL) is fine for a subset
        const parsed = StorySchema.safeParse(story);
        expect(parsed.success, `${entry.id}/${item.title}: ${JSON.stringify(parsed.success ? null : parsed.error.issues[0])}`).toBe(true);
        expect(story.fetchedAt).toBe(NOW.toISOString());
        expect(story.sourceId).toBe(feed.sourceId);
        expect(story.language).toMatch(/^[a-z]{2}(-[a-z0-9]+)*$/);
        expect(story.rights.licenceStatus).toBe("metadata_only");
        expect(story.rights.imageRights).toBe(feed.imageRights);
        expect(story.rights.attributionText).toBeTruthy();
        expect(story.rights.excerptLimit).toBeLessThanOrEqual(160); // metadata-only/paywall cap
        expect(story.guid).toBe(item.guid ?? null);
        expect(story.dedupeKeys?.url).toMatch(/^u:[a-f0-9]{32}$/);
        expect(story.dedupeKeys?.titleDate).toMatch(/^t:[a-f0-9]{32}$/);
        expect(story.dedupeKeys?.guid === null || /^g:[a-f0-9]{32}$/.test(story.dedupeKeys!.guid!)).toBe(true);
        if (story.publishedAt) expect(story.publishedAt).toMatch(/Z$/);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(8);
  });
});
