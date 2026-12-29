import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, FeedItemSchema, type Feed, type FeedItem } from "@biaslens/shared";
import { CATEGORY_TOPIC_ALIASES, mapCategoriesToTopics, classifyTopicsDetailed, normalizeArticle } from "@biaslens/core";
import { parseFeedXml, parseJsonFeed, parseGuardianResponse, applyImageRights, buildGuardianUrl } from "@biaslens/ingestion";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date("2026-12-28T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;

describe("Feed category/tag mapping to BiasLens verticals (PRJ-5595)", () => {
  it("maps common category/tag aliases to canonical topics with traceability", () => {
    expect(CATEGORY_TOPIC_ALIASES.sport).toContain("football");
    const mapped = mapCategoriesToTopics(["Politics", "Sports", "Business & Finance", "Arts/Entertainment", "Offbeat", "Pets", "Technology", "Health", "Science", "World", "Totally Unknown Tag"]);
    const byRaw = Object.fromEntries(mapped.map((m) => [m.raw, m]));
    expect(byRaw.Politics).toMatchObject({ topic: "politics", method: "alias" });
    expect(byRaw.Sports).toMatchObject({ topic: "sport" });
    expect(byRaw["Business & Finance"]).toMatchObject({ topic: "business" });
    expect(byRaw["Arts/Entertainment"]).toMatchObject({ topic: "culture" });
    expect(byRaw.Offbeat).toMatchObject({ topic: "weird" });
    expect(byRaw.Pets).toMatchObject({ topic: "weird" });
    expect(byRaw.Technology).toMatchObject({ topic: "tech" });
    expect(byRaw.Health).toMatchObject({ topic: "health" });
    expect(byRaw.Science).toMatchObject({ topic: "science" });
    expect(byRaw.World).toMatchObject({ topic: "world" });
    expect(byRaw["Totally Unknown Tag"]).toBeUndefined();
    expect(mapCategoriesToTopics(["", "  "])).toEqual([]);

    const categoryOnly = classifyTopicsDetailed("Local round-up", { categories: ["Politics"] });
    expect(categoryOnly.labels.map((l) => l.topic)).toContain("politics");
    const polLabel = categoryOnly.labels.find((l) => l.topic === "politics")!;
    expect(polLabel.matchedTerms).toContain("Politics");
    expect(polLabel.confidence).toBeGreaterThanOrEqual(0.35);
    // Text cues combine with mapped category evidence instead of being overwritten.
    const combined = classifyTopicsDetailed("Football club signs new striker", { categories: ["Politics"] });
    expect(combined.labels.map((l) => l.topic)).toEqual(expect.arrayContaining(["sport", "politics"]));
    expect(combined.labels.find((l) => l.topic === "politics")!.matchedTerms).toContain("Politics");
  });

  it("applies category mapping in pipeline normalisation for category-only items", () => {
    const item = { title: "Local round-up", url: "https://bbc.co.uk/news/roundup", excerpt: "A short summary with no topic cues.", publishedAt: "2026-12-28T10:00:00Z", categories: ["Politics"] };
    const story = normalizeArticle({ item: item as any, feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(story).toBeTruthy();
    expect(story.topics).toContain("politics");
    expect(story.topicLabels?.labels.some((l) => l.topic === "politics" && l.matchedTerms?.includes("Politics"))).toBe(true);
  });
});

describe("Image metadata extraction with rights flag (PRJ-5597)", () => {
  it("extracts RSS media:content, media:thumbnail, enclosure image and image tag metadata only", () => {
    const rss = `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>T</title>
      <item><title>Media content story</title><link>https://example.com/a</link><guid>a</guid>
        <media:content url="https://img.example/a.jpg" type="image/jpeg" description="Cat at ceremony" />
        <media:thumbnail url="https://img.example/a-thumb.jpg" />
      </item>
      <item><title>Enclosure story</title><link>https://example.com/b</link><guid>b</guid>
        <enclosure url="https://img.example/b.png" type="image/png" />
        <media:content url="https://cdn.example/audio.mp3" type="audio/mpeg" />
      </item>
      <item><title>Audio only</title><link>https://example.com/c</link><guid>c</guid>
        <enclosure url="https://img.example/c.mp3" type="audio/mpeg" />
      </item>
      <item><title>Image tag story</title><link>https://example.com/d</link><guid>d</guid>
        <image><url>https://img.example/d.jpg</url><title>D alt</title></image>
      </item>
    </channel></rss>`;
    const items = parseFeedXml(rss, "https://example.com/feed.xml");
    expect(items).toHaveLength(4);
    expect(items[0].image).toMatchObject({ url: "https://img.example/a.jpg", source: "media_content", altText: "Cat at ceremony" });
    expect(items[1].image).toMatchObject({ url: "https://img.example/b.png", source: "enclosure" });
    expect(items[2].image).toBeUndefined();
    expect(items[3].image).toMatchObject({ url: "https://img.example/d.jpg", source: "image_tag", altText: "D alt" });
    const thumbOnly = parseFeedXml(`<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><item><title>Thumb</title><link>https://example.com/t</link><media:thumbnail url="https://img.example/t.jpg" /></item></channel></rss>`, "https://example.com/feed.xml");
    expect(thumbOnly[0].image).toMatchObject({ url: "https://img.example/t.jpg", source: "media_thumbnail" });

    // Atom image enclosure link
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><title>Atom image</title><link href="https://example.com/e" rel="alternate"/><link href="https://img.example/e.jpg" rel="enclosure" type="image/jpeg"/><id>e</id></entry></feed>`;
    expect(parseFeedXml(atom, "https://example.com/feed.xml")[0].image).toMatchObject({ url: "https://img.example/e.jpg", source: "enclosure" });
    // Every parsed item with image validates against the FeedItem schema.
    for (const it of [...items, ...thumbOnly]) expect(FeedItemSchema.parse(it).title).toBeTruthy();
  });

  it("extracts JSON Feed image/banner_image and Guardian thumbnail metadata", () => {
    const json = JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "T",
      items: [
        { id: "1", title: "JSON image", url: "https://example.com/j1", image: "https://img.example/j1.jpg", image_alt: "JSON alt" },
        { id: "2", title: "JSON banner", url: "https://example.com/j2", banner_image: "https://img.example/j2.jpg" },
      ],
    });
    const jitems = parseJsonFeed(json, "https://example.com/feed.json");
    expect(jitems[0].image).toMatchObject({ url: "https://img.example/j1.jpg", source: "json_feed_image", altText: "JSON alt" });
    expect(jitems[1].image).toMatchObject({ url: "https://img.example/j2.jpg", source: "json_feed_image" });
    expect(buildGuardianUrl("https://content.guardianapis.com/search").toString()).toContain("thumbnail");
    const guardian = parseGuardianResponse({
      response: {
        status: "ok",
        total: 1,
        results: [{ id: "g1", webTitle: "Guardian story", webUrl: "https://theguardian.com/a", webPublicationDate: "2026-12-28T10:00:00Z", fields: { trailText: "Trail", byline: "Reporter", thumbnail: "https://img.example/g1.jpg" } }],
      },
    });
    expect(guardian.items[0].image).toMatchObject({ url: "https://img.example/g1.jpg", source: "guardian_thumbnail" });
  });

  it("attaches feed image rights flags (default none -> unusable) and never copies image URLs onto normalised stories", () => {
    const items: FeedItem[] = [{ title: "Story", url: "https://example.com/a", image: { url: "https://img.example/a.jpg", source: "media_content", altText: null } }];
    const noneFeed: Feed = { ...bbcFeed, imageRights: "none" };
    const none = applyImageRights(items, noneFeed);
    expect(none[0].image).toMatchObject({ rights: "none", usableInMemes: false });
    const licensedFeed: Feed = { ...bbcFeed, imageRights: "licensed" };
    const licensed = applyImageRights(items, licensedFeed);
    expect(licensed[0].image).toMatchObject({ rights: "licensed", usableInMemes: true });
    expect(FeedItemSchema.parse(none[0]).image?.rights).toBe("none");

    const withImage: FeedItem = { title: "Story with image metadata", url: "https://example.com/img-story", excerpt: "Text", image: { url: "https://img.example/a.jpg", source: "media_content", rights: "none", usableInMemes: false } };
    const story = normalizeArticle({ item: withImage, feed: noneFeed, publisher: bbcPub }, { now: NOW })!;
    expect(story).toBeTruthy();
    expect((story as any).image).toBeUndefined();
    expect(JSON.stringify(story)).not.toContain("img.example/a.jpg");
    expect(story.rights.imageRights).toBe("none");
  });
});

describe("Documentation for category mapping and image extraction rights", () => {
  it("documents PRJ-5595/5597 mappings, sources, rights flags and policy boundaries", () => {
    const cat = readFileSync(path.join(root, "docs/architecture/CATEGORY_MAPPING.md"), "utf8");
    for (const term of ["PRJ-5595", "CATEGORY_TOPIC_ALIASES", "mapCategoriesToTopics", "politics", "world", "business", "tech", "science", "health", "sport", "culture", "weird", "general", "topicLabels", "normalizeArticle"]) expect(cat).toContain(term);
    const img = readFileSync(path.join(root, "docs/legal/IMAGE_EXTRACTION.md"), "utf8");
    for (const term of ["PRJ-5597", "FeedImageSchema", "media_content", "media_thumbnail", "enclosure", "image_tag", "json_feed_image", "guardian_thumbnail", "rights", "usableInMemes", "metadata-only", "never downloads image bytes", "COPYRIGHT_POLICY.md"]) expect(img).toContain(term);
    const guide = readFileSync(path.join(root, "docs/api/AGENT_GUIDE.md"), "utf8");
    // AGENT_GUIDE is not required to change for these internal fields, but the changelog must reference both tickets.
    const log = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const ticket of ["PRJ-5595", "PRJ-5597"]) expect(log).toContain(ticket);
    void guide;
  });
});
