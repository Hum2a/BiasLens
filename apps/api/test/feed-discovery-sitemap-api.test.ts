import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SafeFetcher, FEED_DISCOVERY_VERSION } from "@biaslens/ingestion";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);
const rssXml = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><item><title>Discovery item</title><link>https://publisher.example/a</link></item></channel></rss>`;

function discoveryFetcher() {
  const calls: string[] = [];
  const fetcher = new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: 0,
    fetchImpl: async (url) => {
      calls.push(url);
      if (url === "https://publisher.example/") {
        return new Response(
          `<html><head><link rel="alternate" type="application/rss+xml" title="Publisher RSS" href="/feed"><link rel="alternate" type="application/atom+xml" href="/atom.xml"></head></html>`,
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      if (url.endsWith("/feed")) return new Response(rssXml, { status: 200, headers: { "content-type": "application/rss+xml" } });
      return new Response("missing", { status: 404, headers: { "content-type": "text/plain" } });
    },
  });
  return { fetcher, calls };
}

describe("Feed discovery admin API and docs (PRJ-5502, PRJ-5503)", () => {
  it("requires admin, validates URLs, returns deduped suggestions with disabled draft, audits and never enables feeds", async () => {
    const { fetcher, calls } = discoveryFetcher();
    const sandbox = await createSandbox({ now: () => NOW, ingestionFetcher: fetcher });
    const before = await sandbox.req("GET", "/api/v1/sources");
    expect(before.status).toBe(200);
    const beforeFeedCount = before.json.feeds.length;
    const beforePubCount = before.json.publishers.length;

    expect((await sandbox.req("POST", "/api/v1/admin/sources/discover", { body: { url: "https://publisher.example/" } })).status).toBe(401);
    expect((await sandbox.req("POST", "/api/v1/admin/sources/discover", { key: sandbox.keys.reader, body: { url: "https://publisher.example/" } })).status).toBe(403);
    const missing = await sandbox.req("POST", "/api/v1/admin/sources/discover", { key: sandbox.keys.admin, body: {} });
    expect(missing.status).toBe(400);
    expect(missing.json.code).toBe("VALIDATION_ERROR");
    const unsafe = await sandbox.req("POST", "/api/v1/admin/sources/discover", { key: sandbox.keys.admin, body: { url: "http://127.0.0.1/admin" } });
    expect(unsafe.status).toBe(400);
    expect(unsafe.json.code).toBe("VALIDATION_ERROR");
    const longUrl = await sandbox.req("POST", "/api/v1/admin/sources/discover", { key: sandbox.keys.admin, body: { url: `https://publisher.example/${"a".repeat(2100)}` } });
    expect(longUrl.status).toBe(400);

    const res = await sandbox.req("POST", "/api/v1/admin/sources/discover", {
      key: sandbox.keys.admin,
      headers: { "X-Request-Id": "trace-feed-discovery-01" },
      body: { url: "https://publisher.example/", respectRobots: false, maxWellKnown: 5 },
    });
    expect(res.status).toBe(200);
    expect(res.json.version).toBe(FEED_DISCOVERY_VERSION);
    expect(res.json.homepageUrl).toBe("https://publisher.example/");
    expect(res.json.finalHomepageUrl).toBe("https://publisher.example/");
    expect(res.json.html.fetched).toBe(true);
    expect(res.json.html.candidates.map((c: any) => c.canonicalUrl)).toEqual(["https://publisher.example/feed", "https://publisher.example/atom.xml"]);
    expect(res.json.wellKnown.candidates).toHaveLength(1);
    expect(res.json.candidates.map((c: any) => c.canonicalUrl)).toEqual(["https://publisher.example/feed", "https://publisher.example/atom.xml"]);
    expect(res.json.suggestedDraft).toMatchObject({ enabled: false, licenceStatus: "metadata_only", excerptLimit: 160, imageRights: "none", robotsStatus: "unchecked" });
    expect(res.json.auditAction).toBe("source.discovery_run");
    expect(res.json.generatedAt).toBe(NOW.toISOString());
    // Probed first 4 well-known paths + /feed, then stopped on first valid feed; homepage fetched once.
    expect(res.json.wellKnown.probed).toHaveLength(5);
    expect(res.json.wellKnown.stoppedEarly).toBe(false); // /feed was the 5th of 5
    expect(calls.filter((u) => u === "https://publisher.example/")).toHaveLength(1);

    // Registry unchanged (suggestions only, never auto-enabled).
    const after = await sandbox.req("GET", "/api/v1/sources");
    expect(after.json.feeds.length).toBe(beforeFeedCount);
    expect(after.json.publishers.length).toBe(beforePubCount);
    expect(after.json.feeds.some((f: any) => f.url === "https://publisher.example/feed")).toBe(false);

    // Audit trail records the redacted run and candidate kinds.
    const audit = await sandbox.req("GET", "/api/v1/admin/audit/trace/trace-feed-discovery-01", { key: sandbox.keys.admin });
    expect(audit.status).toBe(200);
    const event = audit.json.items.find((e: any) => e.action === "source.discovery_run");
    expect(event).toBeTruthy();
    expect(event.meta).toMatchObject({ url: "https://publisher.example/", candidateCount: 2, htmlFetched: true, wellKnownProbed: 5, errorCount: 0 });
    expect(event.meta.candidateKinds).toEqual(["homepage_link:rss", "homepage_link:atom"]);
    expect(event.meta.wellKnownKinds).toEqual(["well_known:rss"]);

    // includeWellKnown=false -> only HTML links; includeHtml=false -> only well-known.
    const htmlOnly = await sandbox.req("POST", "/api/v1/admin/sources/discover", { key: sandbox.keys.admin, body: { url: "https://publisher.example/", includeWellKnown: false, respectRobots: false } });
    expect(htmlOnly.status).toBe(200);
    expect(htmlOnly.json.wellKnown.probed).toEqual([]);
    expect(htmlOnly.json.candidates).toHaveLength(2);
    const wellOnly = await sandbox.req("POST", "/api/v1/admin/sources/discover", { key: sandbox.keys.admin, body: { url: "https://publisher.example/", includeHtml: false, respectRobots: false, maxWellKnown: 5 } });
    expect(wellOnly.status).toBe(200);
    expect(wellOnly.json.html.fetched).toBe(false);
    expect(wellOnly.json.candidates).toHaveLength(1);
    expect(wellOnly.json.candidates[0]).toMatchObject({ source: "well_known", kind: "rss" });
    // maxWellKnown is clamped to 1..8.
    const clamped = await sandbox.req("POST", "/api/v1/admin/sources/discover", { key: sandbox.keys.admin, body: { url: "https://publisher.example/", includeHtml: false, respectRobots: false, maxWellKnown: 999 } });
    expect(clamped.status).toBe(200);
    expect(clamped.json.wellKnown.probed.length).toBeLessThanOrEqual(8);
  });

  it("documents discovery, sitemap crawler and changelog contract", () => {
    const discovery = readFileSync(path.join(root, "docs/ops/FEED_DISCOVERY.md"), "utf8");
    for (const term of ["PRJ-5502", "PRJ-5503", "feed-discovery-v1", "POST /api/v1/admin/sources/discover", "discoverFeedLinksFromHtml", "probeWellKnownFeeds", "WELL_KNOWN_FEED_PATHS", "maxPaths", "robots.txt", "stopAfterFirst", "suggestedDraft", "enabled: false", "metadata_only", "source.discovery_run", "never auto-enabled"]) expect(discovery).toContain(term);
    const sitemap = readFileSync(path.join(root, "docs/ops/SITEMAP_CRAWLER.md"), "utf8");
    for (const term of ["PRJ-5501", "sitemap-crawler-v1", "crawlSitemapIndex", "maxChildren", "maxDepth", "maxDocuments", "maxTotalItems", "childrenSkippedByCap", "max_depth_cap", "max_documents_cap", "capReached", "parseSitemapIndex", "parseNewsSitemap", "SafeFetcher", "fetchFeed", "Known gaps"]) expect(sitemap).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5502", "PRJ-5503", "PRJ-5501", "discoverFeedLinksFromHtml", "probeWellKnownFeeds", "crawlSitemapIndex", "source.discovery_run", "SITEMAP_CRAWLER.md"]) expect(changelog).toContain(term);
  });
});
