import { describe, expect, it } from "vitest";
import {
  FEED_DISCOVERY_VERSION,
  WELL_KNOWN_FEED_PATHS,
  discoverFeedLinksFromHtml,
  wellKnownFeedCandidates,
  detectFeedDocument,
  probeWellKnownFeeds,
  discoverFeedsFromHomepage,
  SITEMAP_CRAWLER_VERSION,
  crawlSitemapIndex,
  SafeFetcher,
  fetchFeed,
} from "../src/index";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";

const rssXml = (title = "Feed headline") => `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><item><title>${title}</title><link>https://news.example/a</link><guid>g-${title}</guid></item></channel></rss>`;
const atomXml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>Atom item</title><link href="https://news.example/atom-1"/><id>atom-1</id></entry></feed>`;
const jsonFeed = JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "JSON", items: [{ id: "j1", title: "JSON item", url: "https://news.example/j1" }] });

const res = (status: number, body: string | null, headers: Record<string, string> = {}) => new Response(body, { status, headers });

describe("Feed autodiscovery from homepage link tags (PRJ-5502)", () => {
  it("extracts RSS/Atom/JSON feed links, resolves relative URLs, dedupes canonical URLs and skips unsafe/unsupported links", () => {
    const html = `
      <!doctype html><html><head>
      <!-- <link rel="alternate" type="application/rss+xml" href="/commented-out.xml"> -->
      <link rel="alternate" type="application/rss+xml" title="Main &amp; RSS" href="/rss.xml?utm_source=home">
      <LINK REL="alternate" TYPE="application/atom+xml" HREF="feed.atom" TITLE="Atom">
      <link rel="alternate feed" type="application/feed+json" href="https://news.example/feed.json?b=2&amp;a=1">
      <link rel="alternate" type="application/rss+xml" href="/rss.xml?utm_source=home"> <!-- dup -->
      <link rel="alternate" type="application/rss+xml" href="/rss.xml?utm_source=other"> <!-- canonical dup -->
      <link rel="alternate" type="application/rss+xml" href="http://127.0.0.1/internal.xml">
      <link rel="alternate" type="application/rss+xml" href="javascript:alert(1)">
      <link rel="alternate" type="application/pdf" href="/doc.pdf">
      <link rel="alternate" type="application/xml" href="/generic.xml">
      <link rel="stylesheet" type="application/rss+xml" href="/not-alternate.xml">
      <link rel="alternate" type="application/rss+xml">
      </head></html>`;
    const found = discoverFeedLinksFromHtml(html, "https://news.example/world/");
    expect(found.version).toBe(FEED_DISCOVERY_VERSION);
    expect(found.baseUrl).toBe("https://news.example/world/");
    expect(found.candidates.map((c) => c.canonicalUrl)).toEqual([
      "https://news.example/rss.xml",
      "https://news.example/world/feed.atom",
      "https://news.example/feed.json?a=1&b=2",
      "https://news.example/generic.xml",
    ]);
    expect(found.candidates[0]).toMatchObject({ kind: "rss", mediaType: "application/rss+xml", title: "Main & RSS", source: "homepage_link" });
    expect(found.candidates[1]).toMatchObject({ kind: "atom", mediaType: "application/atom+xml", title: "Atom" });
    expect(found.candidates[2]).toMatchObject({ kind: "json", mediaType: "application/feed+json" });
    expect(found.candidates[3]).toMatchObject({ kind: "unknown", mediaType: "application/xml" });
    expect(found.skipped.map((s) => s.reason)).toEqual(expect.arrayContaining(["BLOCKED_URL:private_ip", "non_http_url"]));
    // No HTML or invalid base safe empty.
    expect(discoverFeedLinksFromHtml("", "https://news.example/").candidates).toEqual([]);
    expect(discoverFeedLinksFromHtml("<link rel=alternate type=application/rss+xml href=/rss>", "not a url")).toMatchObject({ candidates: [], skipped: [{ reason: "invalid_base_url" }] });
    // Unquoted attributes supported.
    expect(discoverFeedLinksFromHtml("<link rel=alternate type=application/rss+xml href=https://news.example/rss>", "https://news.example/").candidates[0].url).toBe("https://news.example/rss");
  });

  it("detects feed/sitemap documents and builds well-known candidate URLs", () => {
    expect(detectFeedDocument(rssXml())).toBe("rss");
    expect(detectFeedDocument(atomXml)).toBe("atom");
    expect(detectFeedDocument(jsonFeed, "application/feed+json")).toBe("json");
    expect(detectFeedDocument("<?xml version='1.0'?><urlset></urlset>", "application/xml")).toBe("sitemap");
    expect(detectFeedDocument("<sitemapindex></sitemapindex>", "application/xml")).toBe("sitemap");
    expect(detectFeedDocument("<html><body>hi</body></html>", "text/html")).toBeNull();
    expect(detectFeedDocument(JSON.stringify({ hello: "world" }), "application/json")).toBeNull();
    expect(detectFeedDocument("not json", "application/json")).toBeNull();
    expect(detectFeedDocument("")).toBeNull();
    expect(wellKnownFeedCandidates("https://news.example/world/?x=1")).toEqual(WELL_KNOWN_FEED_PATHS.slice(0, 6).map((p) => `https://news.example${p}`));
    expect(wellKnownFeedCandidates("https://news.example/", { maxPaths: 2 })).toEqual(["https://news.example/.well-known/feed.json", "https://news.example/.well-known/feed.xml"]);
    expect(wellKnownFeedCandidates("javascript:alert(1)")).toEqual([]);
    expect(wellKnownFeedCandidates("not a url")).toEqual([]);
  });
});

describe("Feed discovery via well-known paths with respectful probing (PRJ-5503)", () => {
  it("probes capped paths sequentially, honours robots, stops at first valid feed and records errors", async () => {
    const calls: string[] = [];
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => {
        calls.push(url);
        if (url.endsWith("/.well-known/feed.json") || url.endsWith("/.well-known/feed.xml")) {
          return res(404, "not found", { "content-type": "text/plain" });
        }
        if (url.endsWith("/.well-known/rss.xml")) return res(200, rssXml("Well-known"), { "content-type": "application/rss+xml" });
        if (url.endsWith("/.well-known/atom.xml")) return res(200, JSON.stringify({ hello: "world" }), { "content-type": "application/json" });
        return res(200, "<html></html>", { "content-type": "text/html" });
      },
    });
    const found = await probeWellKnownFeeds(fetcher, "https://news.example/home", { maxPaths: 4, respectRobots: false });
    expect(found.version).toBe(FEED_DISCOVERY_VERSION);
    expect(found.probed).toEqual([
      "https://news.example/.well-known/feed.json",
      "https://news.example/.well-known/feed.xml",
      "https://news.example/.well-known/rss.xml",
    ]);
    expect(found.errors).toEqual([]);
    expect(found.skipped.filter((s) => s.reason === "http_404").map((s) => s.url)).toEqual([
      "https://news.example/.well-known/feed.json",
      "https://news.example/.well-known/feed.xml",
    ]);
    expect(found.candidates).toHaveLength(1);
    expect(found.candidates[0]).toMatchObject({
      kind: "rss",
      source: "well_known",
      url: "https://news.example/.well-known/rss.xml",
      canonicalUrl: "https://news.example/.well-known/rss.xml",
      httpStatus: 200,
      title: "news.example/.well-known/rss.xml",
    });
    expect(found.stoppedEarly).toBe(true);
    expect(calls).toHaveLength(3);

    // Non-feed responses are skipped; stopAfterFirst=false can find multiple feeds.
    const multi = await probeWellKnownFeeds(fetcher, "https://news.example/home", { maxPaths: 4, respectRobots: false, stopAfterFirst: false });
    expect(multi.candidates).toHaveLength(1);
    expect(multi.stoppedEarly).toBe(false);
    expect(multi.skipped.some((s) => s.reason === "not_a_feed")).toBe(true);
  });

  it("honours robots.txt, skips disallowed paths and reports private DNS blocks without fetching", async () => {
    const calls: string[] = [];
    const robotsFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => {
        calls.push(url);
        if (url.endsWith("/robots.txt")) return res(200, "User-agent: *\nDisallow: /.well-known/\nAllow: /feed\n", { "content-type": "text/plain" });
        if (url.endsWith("/feed")) return res(200, atomXml, { "content-type": "application/atom+xml" });
        return res(404, "nope", { "content-type": "text/plain" });
      },
    });
    const found = await probeWellKnownFeeds(robotsFetcher, "https://news.example/", { maxPaths: 6 });
    expect(found.skipped.filter((s) => s.reason === "disallowed_by_robots").length).toBe(4);
    expect(found.candidates).toHaveLength(1);
    expect(found.candidates[0]).toMatchObject({ url: "https://news.example/feed", kind: "atom", source: "well_known" });
    expect(calls).toEqual(["https://news.example/robots.txt", "https://news.example/feed"]);

    // Private DNS resolution blocks feed requests (SSRF guard) and records an error.
    const calls2: string[] = [];
    const dnsFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      resolveHost: async () => ["10.0.0.8"],
      fetchImpl: async (url) => {
        calls2.push(url);
        return res(200, rssXml(), { "content-type": "application/rss+xml" });
      },
    });
    const blocked = await probeWellKnownFeeds(dnsFetcher, "https://internal.example/", { maxPaths: 2, respectRobots: false });
    expect(blocked.candidates).toEqual([]);
    expect(blocked.errors.every((e) => e.code === "BLOCKED_URL")).toBe(true);
    expect(calls2).toEqual([]);
  });
});

describe("Homepage discovery orchestration (PRJ-5502, PRJ-5503)", () => {
  it("returns homepage link candidates plus well-known candidates, deduped, disabled draft metadata and errors without throwing", async () => {
    const html = `<html><head>
      <link rel="alternate" type="application/rss+xml" title="Home RSS" href="/feed">
      <link rel="alternate" type="application/atom+xml" href="/atom.xml">
    </head></html>`;
    const calls: string[] = [];
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => {
        calls.push(url);
        if (url === "https://publisher.example/world/") return res(200, html, { "content-type": "text/html; charset=utf-8" });
        if (url.endsWith("/feed")) return res(200, rssXml(), { "content-type": "application/rss+xml" });
        return res(404, "missing", { "content-type": "text/plain" });
      },
    });
    const result = await discoverFeedsFromHomepage(fetcher, "https://publisher.example/world/", { respectRobots: false, maxWellKnown: 5 });
    expect(result.version).toBe(FEED_DISCOVERY_VERSION);
    expect(result.homepageUrl).toBe("https://publisher.example/world/");
    expect(result.finalHomepageUrl).toBe("https://publisher.example/world/");
    expect(result.html.fetched).toBe(true);
    expect(result.html.error).toBeNull();
    expect(result.html.candidates.map((c) => c.canonicalUrl)).toEqual(["https://publisher.example/feed", "https://publisher.example/atom.xml"]);
    expect(result.wellKnown.candidates).toHaveLength(1);
    // /feed appears in both HTML and well-known but is returned once.
    expect(result.candidates.map((c) => c.canonicalUrl)).toEqual(["https://publisher.example/feed", "https://publisher.example/atom.xml"]);
    expect(result.candidates[0].source).toBe("homepage_link");
    expect(result.wellKnown.probed).toContain("https://publisher.example/feed");
    expect(result.suggestedDraft).toMatchObject({ enabled: false, licenceStatus: "metadata_only", excerptLimit: 160, imageRights: "none", robotsStatus: "unchecked" });
    expect(result.note).toMatch(/never auto-enabled/i);
    // Well-known-only works without HTML fetch; HTML-only works without well-known probe.
    const htmlOnly = await discoverFeedsFromHomepage(fetcher, "https://publisher.example/world/", { includeWellKnown: false, respectRobots: false });
    expect(htmlOnly.wellKnown.probed).toEqual([]);
    expect(htmlOnly.candidates).toHaveLength(2);
    const wellOnly = await discoverFeedsFromHomepage(fetcher, "https://publisher.example/world/", { includeHtml: false, includeWellKnown: true, respectRobots: false, maxWellKnown: 5 });
    expect(wellOnly.html.fetched).toBe(false);
    expect(wellOnly.candidates).toHaveLength(1);
  });

  it("records robots/homepage fetch errors as structured errors and still probes allowed well-known paths", async () => {
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => {
        if (url.endsWith("/robots.txt")) return res(200, "User-agent: *\nDisallow: /\n", { "content-type": "text/plain" });
        return res(404, "missing", { "content-type": "text/plain" });
      },
    });
    const result = await discoverFeedsFromHomepage(fetcher, "https://closed.example/", { maxWellKnown: 2 });
    expect(result.html.fetched).toBe(false);
    expect(result.html.error).toMatchObject({ code: "ROBOTS_DISALLOWED" });
    expect(result.wellKnown.skipped.length).toBe(2);
    expect(result.candidates).toEqual([]);
    // HTTP error on HTML fetch when robots allow
    const errorFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => (url.endsWith("/robots.txt") ? res(404, "") : res(500, "boom", { "content-type": "text/plain" })),
    });
    const errored = await discoverFeedsFromHomepage(errorFetcher, "https://broken.example/", { maxWellKnown: 1 });
    expect(errored.html.error).toMatchObject({ code: "HTTP_ERROR" });
  });
});

const newsSitemap = (prefix: string, entries: string[]) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">${entries
  .map((e) => `<url><loc>https://news.example/${prefix}/${e}</loc><news:news><news:title>${prefix} ${e}</news:title><news:publication_date>2026-12-28T10:00:00Z</news:publication_date></news:news></url>`)
  .join("")}</urlset>`;
const indexXml = (children: string[]) => `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${children.map((c) => `<sitemap><loc>${c}</loc></sitemap>`).join("")}</sitemapindex>`;

function sitemapFetcher(opts: { failChild?: string } = {}) {
  const calls: string[] = [];
  const fetcher = new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: 0,
    fetchImpl: async (url) => {
      calls.push(url);
      if (opts.failChild && url.endsWith(opts.failChild)) return res(500, "boom", { "content-type": "text/plain" });
      if (url === "https://sitemap.example/index.xml") return res(200, indexXml(["https://sitemap.example/child-a.xml", "https://sitemap.example/child-b.xml", "https://sitemap.example/nested.xml", "https://sitemap.example/child-a.xml"]), { "content-type": "application/xml" });
      if (url === "https://sitemap.example/child-a.xml") return res(200, newsSitemap("a", ["1", "2", "1"]), { "content-type": "application/xml" });
      if (url === "https://sitemap.example/child-b.xml") return res(200, newsSitemap("b", ["1"]), { "content-type": "application/xml" });
      if (url === "https://sitemap.example/nested.xml") return res(200, indexXml(["https://sitemap.example/child-c.xml"]), { "content-type": "application/xml" });
      if (url === "https://sitemap.example/child-c.xml") return res(200, newsSitemap("c", ["1"]), { "content-type": "application/xml" });
      if (url === "https://sitemap.example/unsafe-index.xml") return res(200, indexXml(["http://127.0.0.1/secret.xml", "https://sitemap.example/child-b.xml"]), { "content-type": "application/xml" });
      return res(404, "missing", { "content-type": "text/plain" });
    },
  });
  return { fetcher, calls };
}

describe("Standard sitemap index crawler with caps (PRJ-5501)", () => {
  it("crawls nested indexes breadth-first, dedupes items and enforces child/depth/document/item caps", async () => {
    const { fetcher, calls } = sitemapFetcher();
    const full = await crawlSitemapIndex(fetcher, "https://sitemap.example/index.xml", { respectRobots: false });
    expect(full.version).toBe(SITEMAP_CRAWLER_VERSION);
    expect(full.items.map((i) => i.title)).toEqual(["a 1", "a 2", "b 1", "c 1"]);
    expect(full.stats).toMatchObject({
      documentsFetched: 5,
      indexesFetched: 2,
      sitemapsFetched: 3,
      childrenDiscovered: 4,
      childrenQueued: 4,
      childrenSkippedByCap: 0,
      items: 4,
      duplicates: 1,
      capReached: false,
    });
    expect(full.errors).toEqual([]);
    expect(calls).toHaveLength(5);

    // Child cap: root has 3 children but only 2 followed.
    const cappedChildren = await crawlSitemapIndex(fetcher, "https://sitemap.example/index.xml", { respectRobots: false, maxChildren: 2 });
    expect(cappedChildren.items.map((i) => i.title)).toEqual(["a 1", "a 2", "b 1"]);
    expect(cappedChildren.stats).toMatchObject({ documentsFetched: 3, childrenQueued: 2, childrenSkippedByCap: 1, capReached: true });
    // Depth cap 0: root index is not expanded.
    const cappedDepth = await crawlSitemapIndex(fetcher, "https://sitemap.example/index.xml", { respectRobots: false, maxDepth: 0 });
    expect(cappedDepth.items).toEqual([]);
    expect(cappedDepth.stats).toMatchObject({ documentsFetched: 1, indexesFetched: 1, childrenQueued: 0, capReached: true });
    expect(cappedDepth.skipped[0].reason).toBe("max_depth_cap");
    // Document cap: only root + first child fetched.
    const cappedDocs = await crawlSitemapIndex(fetcher, "https://sitemap.example/index.xml", { respectRobots: false, maxDocuments: 2 });
    expect(cappedDocs.items.map((i) => i.title)).toEqual(["a 1", "a 2"]);
    expect(cappedDocs.stats.documentsFetched).toBe(2);
    expect(cappedDocs.stats.capReached).toBe(true);
    expect(cappedDocs.skipped.some((s) => s.reason === "max_documents_cap")).toBe(true);
    // Item cap: stops at 2 unique items and marks cap reached because queue remains.
    const cappedItems = await crawlSitemapIndex(fetcher, "https://sitemap.example/index.xml", { respectRobots: false, maxTotalItems: 2 });
    expect(cappedItems.items.map((i) => i.title)).toEqual(["a 1", "a 2"]);
    expect(cappedItems.stats).toMatchObject({ items: 2, capReached: true });
    // Caps are clamped to safe bounds.
    const clamped = await crawlSitemapIndex(fetcher, "https://sitemap.example/index.xml", { respectRobots: false, maxChildren: 9999, maxDepth: 999, maxDocuments: 9999, maxTotalItems: 999999 });
    expect(clamped.caps).toEqual({ maxChildren: 50, maxDepth: 3, maxDocuments: 50, maxTotalItems: 5000 });
  });

  it("isolates fetch errors, honours robots, blocks unsafe URLs/children and integrates with fetchFeed sitemap kind", async () => {
    const { fetcher, calls } = sitemapFetcher({ failChild: "child-b.xml" });
    const withError = await crawlSitemapIndex(fetcher, "https://sitemap.example/index.xml", { respectRobots: false });
    expect(withError.items.map((i) => i.title)).toEqual(["a 1", "a 2", "c 1"]);
    expect(withError.errors).toHaveLength(1);
    expect(withError.errors[0]).toMatchObject({ url: "https://sitemap.example/child-b.xml", code: "HTTP_ERROR" });

    // Unsafe root is rejected before any fetch.
    let fetches = 0;
    const noFetch = new SafeFetcher({ perHostMinIntervalMs: 0, retries: 0, fetchImpl: async () => { fetches++; return res(200, "", {}); } });
    await expect(crawlSitemapIndex(noFetch, "http://127.0.0.1/sitemap.xml", { respectRobots: false })).rejects.toMatchObject({ code: "BLOCKED_URL" });
    await expect(crawlSitemapIndex(noFetch, "javascript:alert(1)", { respectRobots: false })).rejects.toMatchObject({ code: "BLOCKED_URL" });
    await expect(crawlSitemapIndex(noFetch, "not a url", { respectRobots: false })).rejects.toMatchObject({ code: "INVALID_URL" });
    expect(fetches).toBe(0);

    // Unsafe child URL (private IP) is blocked before fetch and recorded as an error.
    let privateFetches = 0;
    const unsafeChildFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => {
        if (url.includes("127.0.0.1")) privateFetches++;
        if (url.endsWith("unsafe-index.xml")) return res(200, indexXml(["http://127.0.0.1/secret.xml", "https://sitemap.example/child-b.xml"]), { "content-type": "application/xml" });
        if (url.endsWith("child-b.xml")) return res(200, newsSitemap("b", ["1"]), { "content-type": "application/xml" });
        return res(404, "missing", { "content-type": "text/plain" });
      },
    });
    const unsafeChild = await crawlSitemapIndex(unsafeChildFetcher, "https://sitemap.example/unsafe-index.xml", { respectRobots: false });
    expect(privateFetches).toBe(0);
    expect(unsafeChild.errors.some((e) => e.code === "BLOCKED_URL" && e.url.includes("127.0.0.1"))).toBe(true);
    expect(unsafeChild.items.map((i) => i.title)).toEqual(["b 1"]);

    // Robots disallows child sitemap.
    const robotsCalls: string[] = [];
    const robotsFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => {
        robotsCalls.push(url);
        if (url.endsWith("/robots.txt")) return res(200, "User-agent: *\nDisallow: /child-b.xml\n", { "content-type": "text/plain" });
        if (url === "https://sitemap.example/index.xml") return res(200, indexXml(["https://sitemap.example/child-a.xml", "https://sitemap.example/child-b.xml"]), { "content-type": "application/xml" });
        if (url.endsWith("child-a.xml")) return res(200, newsSitemap("a", ["1"]), { "content-type": "application/xml" });
        if (url.endsWith("child-b.xml")) return res(200, newsSitemap("b", ["1"]), { "content-type": "application/xml" });
        return res(404, "missing", { "content-type": "text/plain" });
      },
    });
    const withRobots = await crawlSitemapIndex(robotsFetcher, "https://sitemap.example/index.xml", {});
    expect(withRobots.items.map((i) => i.title)).toEqual(["a 1"]);
    expect(withRobots.skipped.some((s) => s.url.endsWith("child-b.xml") && s.reason === "disallowed_by_robots")).toBe(true);
    expect(robotsCalls).not.toContain("https://sitemap.example/child-b.xml");

    // fetchFeed sitemap kind expands index children via crawler (with adapter caps).
    const baseFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-top-rss")!;
    const sitemapFeed = { ...baseFeed, id: "test-sitemap", kind: "sitemap" as const, url: "https://sitemap.example/index.xml" };
    const feedResult = await fetchFeed(sitemapFeed, SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === sitemapFeed.sourceId), sitemapFetcher().fetcher, { respectRobots: false, now: () => 1_700_000_000_000 });
    expect(feedResult.status).toBe("ok");
    expect(feedResult.items.map((i) => i.title)).toEqual(["a 1", "a 2", "b 1", "c 1"]);
    expect(feedResult.urlChanged).toBe(false);
  });
});
