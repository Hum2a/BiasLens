import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  FetchError,
  RobotsManager,
  SafeFetcher,
  buildGdeltUrl,
  buildGuardianUrl,
  buildOpml,
  checkSafeUrl,
  decodeResponseBytes,
  decodeTextBytes,
  detectCharset,
  fetchAllFeeds,
  fetchFeed,
  isAllowed,
  isPrivateIp,
  outlinesToRegistryFeeds,
  parseFeedXml,
  parseJsonFeed,
  parseNewsSitemap,
  parseOpml,
  parseSitemapIndex,
  registryToOpml,
  parseGdeltResponse,
  parseGuardianResponse,
  parseRobotsTxt,
  validateRegistry,
  buildSourceMaps,
} from "../src/index";
import { runPipeline } from "@biaslens/core";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");

function mockResponse(status: number, body: string | null, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers });
}

describe("RSS/Atom parsing", () => {
  it("parses RSS 2.0 fixture with excerpts, dates, categories", () => {
    const items = parseFeedXml(fixture("rss/bbc-world.xml"), "https://feeds.bbci.co.uk/news/world/rss.xml");
    expect(items.length).toBe(8);
    expect(items[0].title).toBe("Village elects cat as honorary mayor");
    expect(items[0].excerpt).toContain("Residents of a small village");
    expect(items[0].publishedAt).toBe("2026-12-28T10:00:00.000Z");
    expect(items[0].categories).toContain("Weird");
    expect(items[0].url).toContain("bbc.co.uk/news/world-cat-mayor");
  });

  it("parses RSS 1.0 / RDF fixture with dc namespaces (PRJ-5498)", () => {
    expect(fixture("rss/rdf.xml")).toContain("<rdf:RDF");
    const items = parseFeedXml(fixture("rss/rdf.xml"), "https://legacy.example.org/rss");
    expect(items.length).toBe(2);
    expect(items[0].title).toBe("RDF wire: cat council votes on fish tax & naps");
    expect(items[0].url).toBe("https://legacy.example.org/story/cat-council");
    expect(items[0].publishedAt).toBe("2026-12-28T09:30:00.000Z");
    expect(items[0].author).toBe("Wire Reporter");
    expect(items[0].categories).toEqual(["Politics", "Pets"]);
    expect(items[1].excerpt).toBe("The council approved the harbour plan.");
    // Bare <rdf:RDF> without <channel> is enough to be recognised as RDF.
    const minimal = parseFeedXml(`<rdf:RDF><item><title>RDF minimal</title><link>https://x.test/rdf-1</link></item></rdf:RDF>`);
    expect(minimal.length).toBe(1);
    expect(() => parseFeedXml("<rss><channel></channel></rss>")).not.toThrow();
  });

  it("decodes named and numeric HTML entities in titles and summaries (PRJ-5591)", () => {
    const xml = `<rss><channel><item><title>Budget &amp; councils &#8211; what it means &lt;b&gt;now&lt;/b&gt; &hellip; &pound;5 &rsquo;ok&rsquo;</title><link>https://x.test/e</link><description>&lt;p&gt;The &lt;b&gt;minister&lt;/b&gt; said &quot;no&quot; &mdash; really &amp;amp; truly.&lt;/p&gt;</description></item></channel></rss>`;
    const items = parseFeedXml(xml);
    expect(items[0].title).toBe("Budget & councils – what it means now … £5 ’ok’");
    expect(items[0].excerpt).toBe("The minister said \"no\" — really & truly.");
    expect(items[0].title).not.toMatch(/[<>]|&[a-z]+;/i);
  });

  it("parses Atom fixture", () => {
    const items = parseFeedXml(fixture("rss/guardian-atom.xml"), "https://www.theguardian.com/world/rss");
    expect(items.length).toBe(7);
    expect(items[0].title).toContain("Cat takes office");
    expect(items[0].url).toBe("https://www.theguardian.com/world/2026/dec/28/cat-mayor-village");
    expect(items[0].publishedAt).toBe("2026-12-28T10:20:00.000Z");
    expect(items[1].title).toContain("Millions face hardship");
  });

  it("rejects DTD/ENTITY/XXE payloads", () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss><channel><item><title>&xxe;</title><link>https://x.test/a</link></item></channel></rss>`;
    expect(() => parseFeedXml(xxe)).toThrow(/DTD|ENTITY|forbidden/i);
    const laughs = `<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;">]><rss><channel><item><title>&lol2;</title></item></channel></rss>`;
    expect(() => parseFeedXml(laughs)).toThrow();
  });

  it("sanitises malicious HTML in titles/summaries", () => {
    const xml = `<rss><channel><item><title>Hello &lt;script&gt;alert(1)&lt;/script&gt; world</title><link>https://x.test/a</link><description><![CDATA[<p>Safe <b>text</b><img src=x onerror=alert(1)></p>]]></description></item></channel></rss>`;
    const items = parseFeedXml(xml);
    expect(items[0].title).not.toMatch(/script|<|>/);
    expect(items[0].excerpt).not.toMatch(/<|onerror/);
  });
});

describe("GDELT and Guardian adapters", () => {
  it("builds GDELT URL and parses fixture", () => {
    const url = buildGdeltUrl("https://api.gdeltproject.org/api/v2/doc/doc", { query: "climate", maxRecords: 25 });
    expect(url).toContain("mode=artlist");
    expect(url).toContain("format=json");
    expect(url).toContain("query=climate");
    const items = parseGdeltResponse(fixture("gdelt.json"));
    expect(items.length).toBe(4);
    expect(items[0].title).toContain("seagull takeover");
    expect(items[0].publishedAt).toBe("2026-12-28T11:45:00.000Z");
    expect(items[0].excerpt).toBeNull();
    expect(items[0].language).toBe("en");
  });

  it("rejects non-JSON GDELT rate-limit text", () => {
    expect(() => parseGdeltResponse("Please limit requests")).toThrow(/non-JSON|GDELT/i);
  });

  it("builds Guardian URL and parses fixture, never leaking key in URL returned except api-key param", () => {
    const url = buildGuardianUrl("https://content.guardianapis.com/search", { query: "budget", apiKey: "KEY_PLACEHOLDER" });
    expect(url).toContain("api-key=KEY_PLACEHOLDER");
    expect(url).toContain("show-fields=");
    const { items, total } = parseGuardianResponse(fixture("guardian-api.json"));
    expect(total).toBe(3);
    expect(items.length).toBe(2);
    expect(items[0].title).toBe("Village elects cat as honorary mayor");
    expect(items[0].excerpt).toContain("Residents of a small village");
    expect(items[0].author).toBe("Fixture Staff");
  });

  it("skips Guardian API without key and succeeds with env key", async () => {
    const feed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-content-api")!;
    const cfg = { fetchImpl: async () => mockResponse(200, fixture("guardian-api.json"), { "content-type": "application/json" }) } as const;
    const noKey = new SafeFetcher({ ...cfg, perHostMinIntervalMs: 0 });
    const pub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;
    const skipped = await fetchFeed(feed, pub, noKey, { env: {}, now: () => NOW.getTime(), respectRobots: false });
    expect(skipped.status).toBe("skipped_no_key");
    const withKey = await fetchFeed(feed, pub, noKey, { env: { GUARDIAN_API_KEY: "test_placeholder_key" }, now: () => NOW.getTime(), respectRobots: false });
    expect(withKey.status).toBe("ok");
    expect(withKey.items.length).toBe(2);
  });
});

describe("SafeFetcher SSRF, limits, retries and conditional GET", () => {
  it("blocks unsafe URLs and private IPs", () => {
    for (const bad of ["http://localhost/x", "http://127.0.0.1/x", "http://10.0.0.5/x", "http://169.254.169.254/latest/meta-data", "http://[::1]/x", "http://192.168.1.1/x", "file:///etc/passwd", "http://metadata.google.internal/x", "http://user:pass@example.com/x"]) {
      expect(checkSafeUrl(bad)).not.toBeNull();
    }
    expect(checkSafeUrl("https://feeds.bbci.co.uk/news/rss.xml")).toBeNull();
    expect(isPrivateIp("172.20.1.5")).toBe(true);
    expect(isPrivateIp("8.8.8.8")).toBe(false);
  });

  it("blocks redirects to private hosts", async () => {
    let calls = 0;
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      fetchImpl: async (url) => {
        calls++;
        if (url === "https://public.example/feed") return mockResponse(302, null, { location: "http://127.0.0.1/admin" });
        return mockResponse(200, "<rss></rss>", { "content-type": "application/rss+xml" });
      },
    });
    await expect(fetcher.fetchText("https://public.example/feed")).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(calls).toBe(1);
  });

  it("enforces content-type, size cap and timeout", async () => {
    const htmlFetcher = new SafeFetcher({ perHostMinIntervalMs: 0, fetchImpl: async () => mockResponse(200, "<html></html>", { "content-type": "text/html" }) });
    await expect(htmlFetcher.fetchText("https://news.example/feed")).rejects.toMatchObject({ code: "BAD_CONTENT_TYPE" });
    const bigFetcher = new SafeFetcher({ perHostMinIntervalMs: 0, maxBytes: 10, fetchImpl: async () => mockResponse(200, "x".repeat(50), { "content-type": "application/xml" }) });
    await expect(bigFetcher.fetchText("https://news.example/feed")).rejects.toMatchObject({ code: "TOO_LARGE" });
    const slowFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      timeoutMs: 5,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        }),
    });
    await expect(slowFetcher.fetchText("https://news.example/feed")).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("retries 429/5xx with backoff and respects Retry-After", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 2,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls++;
        if (calls === 1) return mockResponse(429, "slow down", { "retry-after": "1" });
        if (calls === 2) return mockResponse(503, "oops");
        return mockResponse(200, "<rss></rss>", { "content-type": "application/rss+xml", etag: '"v1"' });
      },
    });
    const res = await fetcher.fetchText("https://news.example/feed");
    expect(res.status).toBe(200);
    expect(calls).toBe(3);
    expect(sleeps[0]).toBe(1000);
    expect(sleeps[1]).toBeGreaterThanOrEqual(1000);
  });

  it("supports conditional GET (304)", async () => {
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      fetchImpl: async (_url, init) => {
        const headers = new Headers(init?.headers);
        expect(headers.get("if-none-match")).toBe('"etag-1"');
        return mockResponse(304, null, { etag: '"etag-1"' });
      },
    });
    const res = await fetcher.fetchText("https://news.example/feed", { etag: '"etag-1"' });
    expect(res.notModified).toBe(true);
  });

  it("opens circuit after repeated failures and rate-limits per host", async () => {
    let calls = 0;
    let clock = 0;
    const sleeps: number[] = [];
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 1000,
      retries: 0,
      circuitFailureThreshold: 2,
      circuitOpenMs: 10_000,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      fetchImpl: async () => {
        calls++;
        return mockResponse(500, "boom");
      },
    });
    await expect(fetcher.fetchText("https://news.example/a")).rejects.toMatchObject({ code: "HTTP_ERROR" });
    await expect(fetcher.fetchText("https://news.example/b")).rejects.toMatchObject({ code: "HTTP_ERROR" });
    await expect(fetcher.fetchText("https://news.example/c")).rejects.toMatchObject({ code: "CIRCUIT_OPEN" });
    expect(calls).toBe(2);
    expect(sleeps.some((ms) => ms === 1000)).toBe(true);
  });
});

describe("robots.txt", () => {
  it("parses and enforces group-specific rules and crawl delay", () => {
    const robots = parseRobotsTxt(fixture("robots/example-robots.txt"));
    expect(robots.sitemaps).toEqual(["https://example.test/sitemap.xml"]);
    expect(isAllowed(robots, "biaslensbot", "/admin/panel")).toBe(false);
    expect(isAllowed(robots, "biaslensbot", "/news/rss")).toBe(true);
    expect(isAllowed(robots, "otherbot", "/private/data")).toBe(false);
    expect(isAllowed(robots, "otherbot", "/private/public-ok")).toBe(true);
    expect(isAllowed(robots, "biaslensbot", "/private/data")).toBe(true); // specific group has no /private disallow
  });

  it("RobotsManager blocks disallowed feed paths", async () => {
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      fetchImpl: async (url) => {
        if (url.endsWith("/robots.txt")) return mockResponse(200, "User-agent: *\nDisallow: /feeds/\n", { "content-type": "text/plain" });
        return mockResponse(200, "<rss></rss>", { "content-type": "application/rss+xml" });
      },
    });
    const manager = new RobotsManager(fetcher, { now: () => NOW.getTime() });
    const check = await manager.check("https://news.example/feeds/rss.xml");
    expect(check.allowed).toBe(false);
    const allowed = await manager.check("https://news.example/news/rss.xml");
    expect(allowed.allowed).toBe(true);
  });
});

describe("registry and fixture pipeline", () => {
  it("validates the shipped seed registry", () => {
    const r = validateRegistry(SOURCE_REGISTRY_SEED, NOW);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    const enabled = SOURCE_REGISTRY_SEED.feeds.filter((f) => f.enabled);
    expect(enabled.length).toBeGreaterThanOrEqual(3);
    expect(enabled.every((f) => f.excerptLimit <= 280)).toBe(true);
    // paywalled/wire seeds must be disabled
    for (const f of SOURCE_REGISTRY_SEED.feeds.filter((f) => f.paywall || f.licenceStatus === "licensed_wire")) expect(f.enabled).toBe(false);
  });

  it("fetches fixture feeds via adapters and clusters/frames/scores the corpus", async () => {
    const registry = {
      ...SOURCE_REGISTRY_SEED,
      feeds: SOURCE_REGISTRY_SEED.feeds.filter((f) => ["bbc-news-world-rss", "guardian-world-rss", "gdelt-doc"].includes(f.id)).map((f) => ({ ...f, enabled: true })), // GDELT is off (ADR 0019); its reader is still tested
    };
    const routes: Record<string, { status: number; body: string; contentType: string }> = {
      "https://feeds.bbci.co.uk/news/world/rss.xml": { status: 200, body: fixture("rss/bbc-world.xml"), contentType: "application/rss+xml" },
      "https://www.theguardian.com/world/rss": { status: 200, body: fixture("rss/guardian-atom.xml"), contentType: "application/atom+xml" },
    };
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      fetchImpl: async (url) => {
        if (routes[url]) return mockResponse(routes[url].status, routes[url].body, { "content-type": routes[url].contentType, etag: '"e1"' });
        if (url.startsWith("https://api.gdeltproject.org/api/v2/doc/doc")) {
          return mockResponse(200, fixture("gdelt.json"), { "content-type": "application/json" });
        }
        return mockResponse(404, "");
      },
    });
    const fetched = await fetchAllFeeds(registry, fetcher, { now: () => NOW.getTime(), respectRobots: false });
    expect(fetched.errorCount).toBe(0);
    expect(fetched.items.length).toBe(8 + 7 + 4);
    const maps = buildSourceMaps(registry);
    const res = runPipeline(fetched.items, { now: NOW, publishers: registry.publishers, feeds: registry.feeds });
    expect(res.clusters.length).toBeGreaterThanOrEqual(7);

    const byHeadline = (needle: string) => res.clusters.find((c) => c.representativeHeadline.toLowerCase().includes(needle));
    const cat = byHeadline("cat");
    expect(cat).toBeTruthy();
    expect(cat!.sourceIds.length).toBe(2);
    expect(cat!.sourceIds).toEqual(expect.arrayContaining(["bbc-news", "the-guardian"]));
    const budget = res.clusters.find((c) => c.articleIds.some((id) => res.stories.find((s) => s.id === id)?.title.toLowerCase().includes("hardship")));
    expect(budget).toBeTruthy();
    expect(budget!.sourceIds.length).toBe(2);
    expect(budget!.bias.spread).toBeGreaterThan(20);
    const cricket = byHeadline("cricket");
    expect(cricket!.sourceIds.length).toBe(2);
    const penguin = byHeadline("penguin");
    expect(penguin!.sourceIds.length).toBe(2);
    const rail = res.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("rail"));
    expect(rail!.sourceIds.length).toBe(2);
    const anime = res.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("anime"));
    expect(anime!.sourceIds.length).toBe(2);

    const explosion = res.stories.find((s) => s.title.includes("explosion"))!;
    expect(explosion.scores!.risk.score).toBeGreaterThanOrEqual(85);
    expect(explosion.scores!.memeability.score).toBe(0);
    for (const s of res.stories) expect((s.excerpt ?? "").length <= 280).toBe(true);
    void maps;
  });

  it("handles conditional GET through fetchFeed", async () => {
    const feed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
    const fetcher = new SafeFetcher({ perHostMinIntervalMs: 0, fetchImpl: async (_u, init) => {
      expect(new Headers(init?.headers).get("if-none-match")).toBe('"e1"');
      return mockResponse(304, null, { etag: '"e1"' });
    } });
    const pub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news");
    const r = await fetchFeed(feed, pub, fetcher, { state: { etag: '"e1"' }, now: () => NOW.getTime(), respectRobots: false });
    expect(r.status).toBe("not_modified");
  });
});

describe("JSON Feed, news sitemaps and OPML bundles (PRJ-5499, PRJ-5500, PRJ-5504)", () => {
  it("parses JSON Feed 1.1 with metadata-only excerpts and rejects bad documents", () => {
    const items = parseJsonFeed(fixture("jsonfeed.json"), "https://jsonfeed.example.org/feed.json");
    expect(items.length).toBe(2);
    expect(items[0].title).toBe("JSON Feed: town installs solar benches & free Wi-Fi");
    expect(items[0].url).toBe("https://jsonfeed.example.org/posts/1");
    expect(items[0].excerpt).toBe("The town installed solar benches with free Wi-Fi in the market square.");
    expect(items[0].publishedAt).toBe("2026-12-28T10:05:00.000Z");
    expect(items[0].updatedAt).toBe("2026-12-28T10:45:00.000Z");
    expect(items[0].author).toBe("JSON Reporter");
    expect(items[0].categories).toEqual(["Local", "Tech"]);
    expect(items[0].language).toBe("en");
    expect(items[1].url).toBe("https://external.example.org/story/2");
    expect(items[1].excerpt).toBe("Summary fallback when content_text is absent.");
    expect(() => parseJsonFeed("not json")).toThrow(/Invalid JSON feed/);
    expect(() => parseJsonFeed(JSON.stringify({ version: "https://jsonfeed.org/version/1.1" }))).toThrow(/items/);
    expect(() => parseJsonFeed(JSON.stringify({ version: "https://example.com/custom", items: [] }))).toThrow(/Unsupported JSON Feed version/);
  });

  it("fetches a JSON Feed through fetchFeed kind=json", async () => {
    const feed = { ...SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-top-rss")!, kind: "json" as const, url: "https://jsonfeed.example.org/feed.json" };
    const fetcher = new SafeFetcher({ perHostMinIntervalMs: 0, fetchImpl: async () => mockResponse(200, fixture("jsonfeed.json"), { "content-type": "application/feed+json; charset=utf-8" }) });
    const r = await fetchFeed(feed, undefined, fetcher, { now: () => NOW.getTime(), respectRobots: false });
    expect(r.status).toBe("ok");
    expect(r.items.length).toBe(2);
    expect(r.items[0].excerpt!.length).toBeLessThanOrEqual(160);
  });

  it("parses Google News sitemaps and sitemap indexes", () => {
    const items = parseNewsSitemap(fixture("news-sitemap.xml"), "https://news.example.org/sitemap.xml");
    expect(items.length).toBe(2);
    expect(items[0].title).toBe("Cat mayor marks one year in office with fish tax veto");
    expect(items[0].url).toBe("https://news.example.org/2026/12/cat-mayor-anniversary");
    expect(items[0].publishedAt).toBe("2026-12-28T11:00:00.000Z");
    expect(items[0].categories).toEqual(["politics", "local", "weird"]);
    expect(items[0].language).toBe("en");
    expect(items[0].excerpt).toBeNull();
    expect(items[1].title).toBe("Budget update & what it means for councils");
    expect(parseNewsSitemap(fixture("news-sitemap.xml"), undefined, { fallbackSlugTitle: true }).length).toBe(3);
    expect(parseNewsSitemap("<urlset><url><loc>javascript:alert(1)</loc></url></urlset>")).toEqual([]);
    expect(() => parseNewsSitemap("<html></html>")).toThrow(/Not a sitemap/);
    expect(() => parseNewsSitemap(`<!DOCTYPE x><urlset></urlset>`)).toThrow(/DTD|ENTITY/);
    const index = parseSitemapIndex(`<sitemapindex><sitemap><loc>https://news.example.org/sitemap-news-1.xml</loc></sitemap><sitemap><loc>https://news.example.org/sitemap-news-1.xml</loc></sitemap><sitemap><loc>https://news.example.org/sitemap-news-2.xml</loc></sitemap></sitemapindex>`);
    expect(index).toEqual(["https://news.example.org/sitemap-news-1.xml", "https://news.example.org/sitemap-news-2.xml"]);
    expect(() => parseNewsSitemap("<sitemapindex><sitemap><loc>https://x.test/a.xml</loc></sitemap></sitemapindex>")).toThrow(/sitemap index/);
  });

  it("exports registry as OPML and imports outlines as disabled metadata-only drafts", () => {
    const opml = registryToOpml(SOURCE_REGISTRY_SEED);
    expect(opml).toContain("<opml version=\"2.0\">");
    expect(opml).toContain("xmlUrl=\"https://feeds.bbci.co.uk/news/world/rss.xml\"");
    expect(opml).not.toContain("un-news-all-rss");
    expect(registryToOpml(SOURCE_REGISTRY_SEED, { includeDisabled: true })).toContain("un-news-all-rss");
    const roundTrip = parseOpml(opml);
    expect(roundTrip.outlines.length).toBe(SOURCE_REGISTRY_SEED.feeds.filter((f) => f.enabled).length);
    expect(roundTrip.outlines[0].xmlUrl.startsWith("http")).toBe(true);
    expect(roundTrip.outlines[0].category).toBeTruthy();

    const imported = parseOpml(`<?xml version="1.0"?><opml version="2.0"><head><title>Bundle</title></head><body>
      <outline text="Tech">
        <outline text="Example Blog" title="Example Blog" type="rss" xmlUrl="https://blog.example.org/feed.xml" htmlUrl="https://blog.example.org/" />
        <outline text="JSON News" type="json" xmlUrl="https://json.example.net/feed.json" />
      </outline>
      <outline text="Local" xmlUrl="http://localhost/feed.xml" />
      <outline text="Known" xmlUrl="https://feeds.bbci.co.uk/news/world/rss.xml" />
      <outline text="JS" xmlUrl="javascript:alert(1)" />
    </body></opml>`);
    expect(imported.title).toBe("Bundle");
    expect(imported.folders).toContain("Tech");
    expect(imported.outlines.length).toBe(5);
    expect(imported.outlines[0].category).toBe("Tech");
    const res = outlinesToRegistryFeeds(imported, SOURCE_REGISTRY_SEED);
    expect(res.feeds.length).toBe(2);
    expect(res.known.length).toBe(1);
    expect(res.rejected.length).toBe(2);
    expect(res.feeds[0].enabled).toBe(false);
    expect(res.feeds[0].licenceStatus).toBe("metadata_only");
    expect(res.feeds[0].excerptLimit).toBe(160);
    expect(res.feeds[0].imageRights).toBe("none");
    expect(res.feeds[0].robotsStatus).toBe("unchecked");
    expect(res.feeds[1].kind).toBe("json");
    expect(res.publishers.length).toBe(2);
    expect(buildOpml("x", [{ text: "A & B", xmlUrl: "https://x.test/feed?x=1&y=2" }])).toContain("xmlUrl=\"https://x.test/feed?x=1&amp;y=2\"");
    expect(() => parseOpml("<html></html>")).toThrow(/Not an OPML/);
    expect(() => parseOpml(`<!DOCTYPE opml><opml></opml>`)).toThrow(/DTD|ENTITY/);
  });
});

describe("Compression and charset normalisation (PRJ-5513)", () => {
  // "Café – £5" encoded as windows-1252 (é = 0xE9, en dash = 0x96, £ = 0xA3)
  const win1252 = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x20, 0x96, 0x20, 0xa3, 0x35]);

  it("detects charset from BOM, Content-Type, XML prolog and meta", () => {
    expect(detectCharset("text/xml; charset=ISO-8859-1", new Uint8Array(0))).toBe("iso-8859-1");
    expect(detectCharset("text/xml", new Uint8Array([0xef, 0xbb, 0xbf, 0x3c]))).toBe("utf-8");
    expect(detectCharset("application/xml", new TextEncoder().encode(`<?xml version="1.0" encoding="windows-1252"?><rss/>`))).toBe("windows-1252");
    expect(detectCharset("text/html", new TextEncoder().encode(`<html><head><meta charset="koi8-r"></head></html>`))).toBe("koi8-r");
    expect(detectCharset(undefined, new TextEncoder().encode("plain"))).toBeNull();
  });

  it("decodes legacy charsets and strips UTF-8 BOM", () => {
    expect(decodeTextBytes(win1252, "text/xml; charset=iso-8859-1")).toBe("Café – £5");
    expect(decodeTextBytes(win1252, "text/xml; charset=windows-1252")).toBe("Café – £5");
    const withProlog = Buffer.concat([Buffer.from(`<?xml version="1.0" encoding="windows-1252"?>`), Buffer.from(win1252)]);
    expect(decodeTextBytes(new Uint8Array(withProlog), undefined)).toBe(`<?xml version="1.0" encoding="windows-1252"?>Café – £5`);
    expect(detectCharset(undefined, win1252)).toBeNull(); // no declaration -> caller defaults to UTF-8
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("hello")]);
    expect(decodeTextBytes(bom, "application/xml")).toBe("hello");
  });

  it("decompresses gzip/deflate bodies and tolerates already-decoded bodies", async () => {
    const text = "Café – gzip body";
    const gz = new Uint8Array(gzipSync(Buffer.from(text, "utf8")));
    expect(await decodeResponseBytes(gz, { encoding: "gzip", contentType: "text/plain; charset=utf-8" })).toBe(text);
    expect(await decodeResponseBytes(gz, { encoding: "x-gzip" })).toBe(text);
    const already = new TextEncoder().encode(text);
    expect(await decodeResponseBytes(already, { encoding: "gzip" })).toBe(text);
    const deflated = await new Response(new Blob([new TextEncoder().encode(text)]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
    expect(await decodeResponseBytes(new Uint8Array(deflated), { encoding: "deflate" })).toBe(text);
  });

  it("requests gzip/deflate/brotli and accepts runtime-decoded brotli responses", async () => {
    const text = "Café – brotli body";
    let seenAcceptEncoding = "";
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      fetchImpl: async (_u, init) => {
        seenAcceptEncoding = new Headers(init?.headers).get("accept-encoding") ?? "";
        // Real fetch (Workers/undici) transparently decodes br/gzip bodies while leaving the header set.
        return new Response(text, { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "content-encoding": "br" } });
      },
    });
    const res = await fetcher.fetchText("https://x.test/feed.xml", { allowedContentTypes: ["text/plain"] });
    expect(seenAcceptEncoding).toBe("gzip, deflate, br");
    expect(res.body).toBe(text);
    // decodeResponseBytes must not corrupt a body that is already decoded (br decoding is left to fetch/runtime).
    expect(await decodeResponseBytes(new TextEncoder().encode(text), { encoding: "br" })).toBe(text);
  });

  it("SafeFetcher decodes a windows-1252 feed response end-to-end", async () => {
    const body = Buffer.concat([
      Buffer.from('<?xml version="1.0" encoding="windows-1252"?><rss><channel><item><title>Caf', "ascii"),
      Buffer.from([0xe9, 0x20, 0x96, 0x20, 0xa3, 0x35]),
      Buffer.from("</title><link>https://x.test/win</link></item></channel></rss>", "ascii"),
    ]);
    const fetcher = new SafeFetcher({ perHostMinIntervalMs: 0, fetchImpl: async () => new Response(body, { status: 200, headers: { "content-type": "application/rss+xml" } }) });
    const res = await fetcher.fetchText("https://x.test/feed.xml", { allowedContentTypes: ["application/rss+xml"] });
    const items = parseFeedXml(res.body);
    expect(items[0].title).toBe("Café – £5");
  });
});
