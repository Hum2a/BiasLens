/**
 * Regenerates fixtures/evals/golden-parse.json from the recorded parser fixtures (PRJ-5611).
 * Run with: npm run fixtures:update-golden
 * The committed golden file is compared field-by-field in packages/core/test/golden-fixtures.test.ts.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFeedXml, parseGdeltResponse, parseGuardianResponse, parseJsonFeed, parseNewsSitemap } from "@biaslens/ingestion";
import type { FeedItem } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

interface GoldenEntry {
  id: string;
  parser: string;
  file: string;
  baseUrl: string | null;
  itemCount: number;
  items: FeedItem[];
}

function parseEntry(id: string, parser: string, file: string, baseUrl: string | null, run: () => FeedItem[]): GoldenEntry {
  const items = run();
  return { id, parser, file, baseUrl, itemCount: items.length, items };
}

const entries: GoldenEntry[] = [
  parseEntry("rss-bbc-world", "parseFeedXml", "rss/bbc-world.xml", "https://feeds.bbci.co.uk/news/world/rss.xml", () =>
    parseFeedXml(fixture("rss/bbc-world.xml"), "https://feeds.bbci.co.uk/news/world/rss.xml"),
  ),
  parseEntry("rss-guardian-atom", "parseFeedXml", "rss/guardian-atom.xml", "https://www.theguardian.com/world/rss", () =>
    parseFeedXml(fixture("rss/guardian-atom.xml"), "https://www.theguardian.com/world/rss"),
  ),
  parseEntry("rss-generic", "parseFeedXml", "rss/generic-rss.xml", "https://news.example.org/rss", () =>
    parseFeedXml(fixture("rss/generic-rss.xml"), "https://news.example.org/rss"),
  ),
  parseEntry("rss-rdf", "parseFeedXml", "rss/rdf.xml", "https://rdf.example.org/index.rdf", () =>
    parseFeedXml(fixture("rss/rdf.xml"), "https://rdf.example.org/index.rdf"),
  ),
  parseEntry("jsonfeed", "parseJsonFeed", "jsonfeed.json", "https://jsonfeed.example.org/feed.json", () =>
    parseJsonFeed(fixture("jsonfeed.json"), "https://jsonfeed.example.org/feed.json"),
  ),
  parseEntry("news-sitemap", "parseNewsSitemap", "news-sitemap.xml", "https://news.example.org/sitemap-news.xml", () =>
    parseNewsSitemap(fixture("news-sitemap.xml"), "https://news.example.org/sitemap-news.xml"),
  ),
  parseEntry("gdelt", "parseGdeltResponse", "gdelt.json", null, () => parseGdeltResponse(fixture("gdelt.json"))),
  parseEntry("guardian-api", "parseGuardianResponse", "guardian-api.json", null, () => parseGuardianResponse(fixture("guardian-api.json")).items),
];

const out = {
  version: "golden-parse-v1",
  generator: "scripts/update-golden-fixtures.ts",
  note: "Recorded offline fixtures + golden parser outputs (no live network). Regenerate with npm run fixtures:update-golden and review diffs deliberately.",
  entries,
};
const target = path.join(root, "fixtures/evals/golden-parse.json");
writeFileSync(target, JSON.stringify(out, null, 2) + "\n", "utf8");
console.log(`Wrote ${entries.length} golden parser entries (${entries.reduce((n, e) => n + e.itemCount, 0)} items) to ${path.relative(root, target)}`);
