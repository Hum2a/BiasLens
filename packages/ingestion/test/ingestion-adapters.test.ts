import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  INCREMENTAL_SITEMAP_VERSION,
  crawlSitemapIncremental,
  HTML_HEADLINE_VERSION,
  HTML_HEADLINE_SELECTOR_VERSION,
  HTML_FALLBACK_EXCERPT_LIMIT,
  extractHtmlHeadlines,
  fetchHtmlHeadlines,
  NEWS_PROVIDER_VERSION,
  NEWS_PROVIDER_ADR,
  DEFAULT_NEWS_PROVIDER_POLICIES,
  getDefaultProviderPolicy,
  validateProviderPolicy,
  enforceProviderRedistribution,
  createProviderAdapter,
  ProviderPolicyError,
  SafeFetcher,
  type HtmlHeadlineSourcePolicy,
  type NewsProviderPolicy,
} from "../src/index";

const res = (status: number, body: string | null, headers: Record<string, string> = {}) => new Response(body, { status, headers });
const NOW = new Date("2026-12-29T12:00:00Z");

const sitemapIndex = (children: { loc: string; lastmod?: string }[]) =>
  `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${children
    .map((c) => `<sitemap><loc>${c.loc}</loc>${c.lastmod ? `<lastmod>${c.lastmod}</lastmod>` : ""}</sitemap>`)
    .join("")}</sitemapindex>`;

const newsSitemap = (items: { loc: string; title?: string; date?: string }[]) =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">${items
    .map(
      (i) =>
        `<url><loc>${i.loc}</loc>${i.title ? `<news:title>${i.title}</news:title>` : ""}${i.date ? `<news:publication_date>${i.date}</news:publication_date>` : ""}</url>`,
    )
    .join("")}</urlset>`;

describe("Incremental sitemap adapter with lastmod skip, caps, stale/dedupe and lineage (PRJ-6071)", () => {
  it("skips unchanged child sitemaps, fetches changed ones, drops stale/duplicate URLs, caps per run and records lineage/extraction queue", async () => {
    expect(INCREMENTAL_SITEMAP_VERSION).toBe("incremental-sitemap-v1");
    const indexUrl = "https://news.example/sitemap-index.xml";
    const child1 = "https://news.example/sitemap-1.xml";
    const child2 = "https://news.example/sitemap-2.xml";
    const calls: { url: string; etag?: string }[] = [];
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        calls.push({ url, etag: headers["If-None-Match"] });
        if (url === indexUrl) {
          if (headers["If-None-Match"] === '"idx-v1"') return res(304, null, { etag: '"idx-v1"' });
          return res(200, sitemapIndex([{ loc: child1, lastmod: "2026-12-28T00:00:00Z" }, { loc: child2, lastmod: "2026-12-29T06:00:00Z" }]), {
            "content-type": "application/xml",
            etag: '"idx-v1"',
            "last-modified": "Tue, 29 Dec 2026 06:00:00 GMT",
          });
        }
        if (url === child1) return res(200, newsSitemap([{ loc: "https://news.example/old-child", title: "Should not fetch", date: "2026-12-29T05:00:00Z" }]), { "content-type": "application/xml" });
        if (url === child2) {
          return res(
            200,
            newsSitemap([
              { loc: "https://news.example/fresh-1", title: "Fresh one", date: "2026-12-29T10:00:00Z" },
              { loc: "https://news.example/fresh-1", title: "Fresh duplicate", date: "2026-12-29T10:05:00Z" },
              { loc: "https://news.example/already-stored", title: "Stored", date: "2026-12-29T09:00:00Z" },
              { loc: "https://news.example/stale", title: "Stale", date: "2026-12-20T10:00:00Z" },
              { loc: "https://news.example/fresh-2", title: "Fresh two", date: "2026-12-29T11:00:00Z" },
            ]),
            { "content-type": "application/xml" },
          );
        }
        return res(404, "missing");
      },
    });

    const run = await crawlSitemapIncremental(fetcher, indexUrl, {
      sourceId: "news.example",
      runId: "run-1",
      now: () => NOW.getTime(),
      state: { childLastmod: { [child1]: "2026-12-28T00:00:00Z" } },
      existingUrls: ["https://news.example/already-stored"],
      staleAfterHours: 48,
      maxTotalItems: 10,
      htmlExtractionPermittedFor: (url) => url.endsWith("fresh-1"),
    });
    expect(run.version).toBe(INCREMENTAL_SITEMAP_VERSION);
    expect(run.stats).toMatchObject({
      rootStatus: "ok",
      childrenDiscovered: 2,
      childrenSkippedUnchanged: 1,
      childDocsFetched: 1,
      childErrors: 0,
      items: 2,
      staleSkipped: 1,
      duplicates: 2,
      extractionQueued: 1,
      extractionNotPermitted: 1,
      capReached: false,
      lineageRecords: 2,
    });
    expect(run.items.map((i) => i.url)).toEqual(["https://news.example/fresh-1", "https://news.example/fresh-2"]);
    expect(run.items[0].lineage).toMatchObject({ sourceId: "news.example", runId: "run-1", sitemapUrl: child2, childLastmod: "2026-12-29T06:00:00.000Z", extractedVia: "sitemap" });
    expect(run.extractionQueue.map((e) => e.url)).toEqual(["https://news.example/fresh-1"]);
    expect(run.skipped.map((s) => s.reason)).toEqual(expect.arrayContaining(["unchanged_lastmod", "duplicate", "stale"]));
    expect(run.state.etag).toBe('"idx-v1"');
    expect(run.state.childLastmod?.[child2]).toBe("2026-12-29T06:00:00.000Z");
    expect(calls.some((c) => c.url === child1)).toBe(false);

    // Second run: conditional GET gives 304 and no child fetches.
    const callsBefore = calls.length;
    const second = await crawlSitemapIncremental(fetcher, indexUrl, { sourceId: "news.example", runId: "run-2", now: () => NOW.getTime(), state: run.state });
    expect(second.stats.rootStatus).toBe("not_modified");
    expect(second.items).toEqual([]);
    const postCalls = calls.slice(callsBefore);
    expect(postCalls.filter((c) => c.url === indexUrl)).toEqual([{ url: indexUrl, etag: '"idx-v1"' }]);
    expect(postCalls.some((c) => c.url === child1 || c.url === child2)).toBe(false);

    // Per-run child cap records skipped-by-cap and capReached.
    const capFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => {
        if (url === indexUrl) return res(200, sitemapIndex([{ loc: child1, lastmod: "2026-12-29T00:00:00Z" }, { loc: child2, lastmod: "2026-12-29T01:00:00Z" }]), { "content-type": "application/xml" });
        return res(200, newsSitemap([{ loc: "https://news.example/capped", title: "Capped", date: "2026-12-29T10:00:00Z" }]), { "content-type": "application/xml" });
      },
    });
    const capped = await crawlSitemapIncremental(capFetcher, indexUrl, { sourceId: "news.example", maxChildren: 1, now: () => NOW.getTime(), maxTotalItems: 5 });
    expect(capped.stats.childrenSkippedByCap).toBe(1);
    expect(capped.stats.capReached).toBe(true);
    expect(capped.stats.childDocsFetched).toBe(1);
    expect(capped.items).toHaveLength(1);
  });
});

const allowedSource = (over: Partial<HtmlHeadlineSourcePolicy> = {}): HtmlHeadlineSourcePolicy => ({
  sourceId: "news.example",
  htmlFallbackEnabled: true,
  robotsAllowed: true,
  paywall: false,
  licenceStatus: "open_feed",
  tosAllowsHtmlExtraction: true,
  excerptLimit: 160,
  ...over,
});

const htmlFixture = `<!doctype html><html><head>
<title>Example</title>
<meta name="description" content="${"Long metadata summary ".repeat(20)}">
<script>var secretBody = "script body should be ignored";</script>
</head><body><nav><a href="/nav">Nav</a></nav>
<article><h2><a href="/news/first?utm_source=home">First &amp; headline</a></h2><time datetime="2026-12-29T09:00:00Z">today</time><p>Full article body must never be extracted.</p><img src="https://news.example/img.jpg"></article>
<article><h2><a href="https://news.example/news/second">Second headline</a></h2></article>
<article><h2><a href="http://127.0.0.1/internal">Unsafe link</a></h2></article>
</body></html>`;

describe("HTML headline extraction fallback with copyright boundaries (PRJ-6072)", () => {
  it("extracts metadata-only headlines/links for allowed sources, caps excerpts and skips unsafe links", () => {
    expect(HTML_HEADLINE_VERSION).toBe("html-headlines-v1");
    expect(HTML_FALLBACK_EXCERPT_LIMIT).toBe(160);
    const result = extractHtmlHeadlines({ html: htmlFixture, pageUrl: "https://news.example/", source: allowedSource(), extractedAt: NOW.toISOString() });
    expect(result.status).toBe("ok");
    expect(result.selectorVersion).toBe(HTML_HEADLINE_SELECTOR_VERSION);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({ title: "First & headline", url: "https://news.example/news/first?utm_source=home", publishedAt: "2026-12-29T09:00:00.000Z" });
    expect(result.items[1]).toMatchObject({ title: "Second headline", url: "https://news.example/news/second" });
    expect(result.items[0].excerpt?.length).toBeLessThanOrEqual(160);
    expect(result.items[0].excerpt?.length).toBeGreaterThanOrEqual(150);
    expect(result.items[0].lineage).toMatchObject({ sourceId: "news.example", pageUrl: "https://news.example/", selectorVersion: HTML_HEADLINE_SELECTOR_VERSION, extractedVia: "html_fallback" });
    expect(result.skippedUnsafeLinks).toBe(1);
    const serialized = JSON.stringify(result.items);
    expect(serialized).not.toContain("Full article body");
    expect(serialized).not.toContain("img.jpg");
    expect(serialized).not.toContain("secretBody");
  });

  it("refuses disallowed sources and alerts on selector drift instead of publishing garbage", () => {
    const base = { html: htmlFixture, pageUrl: "https://news.example/", extractedAt: NOW.toISOString() };
    expect(extractHtmlHeadlines({ ...base, source: allowedSource({ killSwitch: true }) })).toMatchObject({ status: "refused", reason: "kill_switch", items: [] });
    expect(extractHtmlHeadlines({ ...base, source: allowedSource({ htmlFallbackEnabled: false }) })).toMatchObject({ status: "refused", reason: "html_fallback_disabled" });
    expect(extractHtmlHeadlines({ ...base, source: allowedSource({ paywall: true }) })).toMatchObject({ status: "refused", reason: "paywall_refused" });
    expect(extractHtmlHeadlines({ ...base, source: allowedSource({ robotsAllowed: false }) })).toMatchObject({ status: "refused", reason: "robots_disallowed" });
    expect(extractHtmlHeadlines({ ...base, source: allowedSource({ licenceStatus: "unknown" }) })).toMatchObject({ status: "refused", reason: "licence_not_clear" });
    expect(extractHtmlHeadlines({ ...base, source: allowedSource({ tosAllowsHtmlExtraction: false }) })).toMatchObject({ status: "refused", reason: "tos_not_permitted" });

    const changed = extractHtmlHeadlines({ html: "<html><body><div class='story'><span>New layout</span></div></body></html>", pageUrl: "https://news.example/", source: allowedSource() });
    expect(changed).toMatchObject({ status: "drift", reason: "selector_drift", items: [], extractedCount: 0 });
    expect(changed.alert).toMatchObject({ type: "selector_drift", published: false, action: "quarantined_no_publish", extracted: 0 });
    const sharpDrop = extractHtmlHeadlines({ html: htmlFixture, pageUrl: "https://news.example/", source: allowedSource(), previousItemCount: 10 });
    expect(sharpDrop).toMatchObject({ status: "drift", items: [] });
    expect(sharpDrop.alert?.previousCount).toBe(10);
  });

  it("fetches respectfully through SafeFetcher + robots and refuses robots-disallowed pages", async () => {
    const fetched: string[] = [];
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url) => {
        fetched.push(url);
        if (url.endsWith("/robots.txt")) return res(200, "User-agent: *\nDisallow: /private\n", { "content-type": "text/plain" });
        if (url.endsWith("/private")) return res(200, htmlFixture, { "content-type": "text/html" });
        if (url.endsWith("/news")) return res(200, htmlFixture, { "content-type": "text/html" });
        return res(404, "missing", { "content-type": "text/plain" });
      },
    });
    const ok = await fetchHtmlHeadlines({ fetcher, pageUrl: "https://news.example/news", source: allowedSource(), now: () => NOW.getTime() });
    expect(ok.status).toBe("ok");
    expect(ok.items).toHaveLength(2);
    expect(fetched.some((u) => u.endsWith("/news"))).toBe(true);
    const before = fetched.length;
    const refused = await fetchHtmlHeadlines({ fetcher, pageUrl: "https://news.example/private", source: allowedSource(), now: () => NOW.getTime() });
    expect(refused).toMatchObject({ status: "refused", reason: "robots_disallowed", items: [] });
    expect(fetched.slice(before)).not.toContain("https://news.example/private");
  });
});

describe("Third-party news API provider adapter contract and ADR (PRJ-6073)", () => {
  const fixtureItem = {
    title: "Fixture headline",
    url: "https://provider.example/item-1",
    excerpt: "x".repeat(500),
    publishedAt: "2026-12-29T10:00:00Z",
    image: { url: "https://provider.example/img.jpg", source: "enclosure" as const, altText: "fixture" },
    categories: ["politics"],
  };

  it("records ADR option A+B first and validates provider licence/cache/attribution/redistribution constraints", () => {
    expect(NEWS_PROVIDER_VERSION).toBe("news-provider-adapter-v1");
    expect(NEWS_PROVIDER_ADR).toMatchObject({ decision: "A_direct_plus_B_open", selectedOptions: ["A", "B"] });
    expect(NEWS_PROVIDER_ADR.options.map((o) => [o.id, o.selected])).toEqual([["A", true], ["B", true], ["C", false]]);
    const direct = getDefaultProviderPolicy("direct_feeds")!;
    const open = getDefaultProviderPolicy("gdelt_open")!;
    const commercial = getDefaultProviderPolicy("commercial_news_api")!;
    expect(validateProviderPolicy(direct)).toMatchObject({ ok: true, errors: [] });
    expect(validateProviderPolicy(open)).toMatchObject({ ok: true, errors: [] });
    expect(validateProviderPolicy(commercial).ok).toBe(false);
    expect(validateProviderPolicy(commercial).errors).toEqual(expect.arrayContaining(["attribution_text_missing"]));

    const enabledPaid = { ...commercial, enabled: true };
    expect(validateProviderPolicy(enabledPaid).errors).toEqual(expect.arrayContaining(["commercial_provider_licence_unknown", "paid_provider_approval_missing"]));
    const approved: NewsProviderPolicy = {
      ...commercial,
      enabled: true,
      licenceStatus: "licensed",
      paidApprovalGranted: true,
      monthlyBudgetUsd: 50,
      attribution: { required: true, text: "Provider attribution" },
      cache: { allowed: true, maxTtlMinutes: 60, storeRaw: true },
      redistribution: { allowHeadline: true, allowLink: true, allowExcerpt: true, maxExcerptChars: 280, allowImages: false, allowFullText: false },
    };
    expect(validateProviderPolicy(approved)).toMatchObject({ ok: true, errors: [] });
    expect(validateProviderPolicy({ ...approved, redistribution: { ...approved.redistribution, allowFullText: true } }).errors).toContain("full_text_redistribution_forbidden");
    expect(validateProviderPolicy({ ...approved, attribution: { required: true, text: "" } }).errors).toContain("attribution_text_missing");
    expect(validateProviderPolicy({ ...approved, cache: { allowed: false, maxTtlMinutes: 30, storeRaw: true } }).errors).toEqual(expect.arrayContaining(["cache_ttl_set_while_cache_disabled", "raw_cache_without_cache_permission"]));
    expect(
      validateProviderPolicy({ ...approved, licenceStatus: "metadata_only", redistribution: { ...approved.redistribution, maxExcerptChars: 280 } }).errors,
    ).toContain("metadata_only_excerpt_exceeds_160");
    expect(DEFAULT_NEWS_PROVIDER_POLICIES).toHaveLength(3);
  });

  it("runs a fixture provider through the adapter and cannot redistribute beyond configured terms", async () => {
    const direct = getDefaultProviderPolicy("direct_feeds")!;
    const adapter = createProviderAdapter(direct, { parse: () => [fixtureItem], now: () => NOW });
    const out = await adapter.fetch({ anything: true });
    expect(out).toMatchObject({ version: NEWS_PROVIDER_VERSION, providerId: "direct_feeds", rawCount: 1, dropped: 0, excerptsTruncated: 1, imagesStripped: 1, fetchedAt: NOW.toISOString(), attributionText: direct.attribution.text });
    expect(out.items).toHaveLength(1);
    expect(out.items[0].excerpt).toHaveLength(280);
    expect(out.items[0].image).toBeUndefined();

    const metadataOnly = getDefaultProviderPolicy("gdelt_open")!;
    const metaOut = await enforceProviderRedistribution([fixtureItem], metadataOnly);
    expect(metaOut.items[0].excerpt).toHaveLength(160);

    const noLink = { ...direct, redistribution: { ...direct.redistribution, allowHeadline: false, allowLink: false, allowExcerpt: false } };
    expect(validateProviderPolicy(noLink).ok).toBe(true);
    expect((await enforceProviderRedistribution([fixtureItem], noLink)).items).toEqual([]);

    const disabled = { ...direct, enabled: false };
    const disabledAdapter = createProviderAdapter(disabled, { parse: () => [fixtureItem] });
    const disabledOut = await disabledAdapter.fetch({});
    expect(disabledOut).toMatchObject({ items: [], rawCount: 1, dropped: 1, droppedReasons: ["provider_disabled"] });

    expect(() => createProviderAdapter({ ...direct, redistribution: { ...direct.redistribution, allowFullText: true } }, { parse: () => [] })).toThrow(ProviderPolicyError);
    expect(() => createProviderAdapter(getDefaultProviderPolicy("commercial_news_api")!, { parse: () => [] })).toThrow(/policy blocked/);
  });

  it("documents all four tickets in docs and changelog", () => {
    const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
    expect(read("docs/ops/INCREMENTAL_SITEMAP_ADAPTER.md")).toContain("incremental-sitemap-v1");
    expect(read("docs/ops/HTML_HEADLINE_FALLBACK.md")).toContain("html-headlines-v1");
    expect(read("docs/adr/0007-news-provider-adapters.md")).toContain("news-provider-adapter-v1");
    expect(read("docs/ops/LANGUAGE_TRANSLATION_BOUNDARIES.md")).toContain("language-boundaries-v1");
    const changelog = read("CHANGELOG.md");
    for (const key of ["PRJ-6071", "PRJ-6072", "PRJ-6073", "PRJ-6078"]) expect(changelog).toContain(key);
  });
});
