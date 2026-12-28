import { describe, expect, it } from "vitest";
import { USER_AGENT } from "@biaslens/shared";
import { SafeFetcher } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";

const NOW = new Date("2026-12-28T12:30:00Z");

describe("Fetcher user-agent identity and contact page (PRJ-5511)", () => {
  it("publishes a stable crawler User-Agent pointing at the /bot contact page", () => {
    expect(USER_AGENT).toBe("BiasLensBot/1.0 (+https://biaslens.humza.website/bot)");
    expect(USER_AGENT).toMatch(/^BiasLensBot\/\d+\.\d+ \(\+https:\/\/biaslens\.humza\.website\/bot\)$/);
  });

  it("serves the /bot crawler information page with UA, contact and no-paywall statement", async () => {
    const store = new MemoryStore();
    const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW });
    const res = await app.request("/bot");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain(USER_AGENT);
    expect(html).toContain("mailto:biaslens@humza.website");
    expect(html).toContain("biaslens@humza.website");
    expect(html).toContain("never fetches article pages");
    expect(html).toContain("robots.txt");
    expect(html).toContain("BOT_CONTACT.md");
    expect(html).toContain('<html lang="en">');
    // HTML-escaped custom contact from env
    const custom = createApp({ store, env: { RATE_LIMIT_DISABLED: "1", LEGAL_CONTACT: "crawl+ops@example.org" }, now: () => NOW });
    const customHtml = await (await custom.request("/bot")).text();
    expect(customHtml).toContain("crawl+ops@example.org");
    expect(customHtml).not.toContain("biaslens@humza.website");
  });

  it("serves robots.txt and security.txt consistent with the contact flow", async () => {
    const store = new MemoryStore();
    const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW });
    const robots = await app.request("/robots.txt");
    expect(robots.status).toBe(200);
    const robotsTxt = await robots.text();
    expect(robotsTxt).toContain("User-agent: *");
    expect(robotsTxt).toContain("Disallow: /api/v1/admin/");
    expect(robotsTxt).toContain("Sitemap: https://biaslens.humza.website/sitemap.xml");
    const sec = await app.request("/security.txt");
    expect(sec.status).toBe(200);
    const secTxt = await sec.text();
    expect(secTxt).toContain("Contact: mailto:biaslens@humza.website");
    expect(secTxt).toContain("Preferred-Languages: en");
    const wellKnown = await app.request("/.well-known/security.txt");
    expect(wellKnown.status).toBe(301);
    expect(wellKnown.headers.get("location")).toContain("/security.txt");
    const doc = await import("node:fs").then((fs) => fs.readFileSync(new URL("../../../docs/ops/BOT_CONTACT.md", import.meta.url), "utf8"));
    expect(doc).toContain(USER_AGENT);
    expect(doc).toContain("biaslens@humza.website");
  });

  it("SafeFetcher sends the BiasLensBot User-Agent (and allows an explicit override) on every request", async () => {
    const seen: Record<string, string>[] = [];
    const fetchImpl = async (_input: string | URL | Request, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return new Response('<?xml version="1.0"?><rss version="2.0"><channel><title>t</title><item><title>One</title><link>https://feeds.bbci.co.uk/news/1</link></item></channel></rss>', {
        status: 200,
        headers: { "content-type": "application/rss+xml" },
      });
    };
    const fetcher = new SafeFetcher({ fetchImpl, perHostMinIntervalMs: 0, now: () => NOW.getTime(), useTimeout: false });
    const res = await fetcher.fetchText("https://feeds.bbci.co.uk/news/world/rss.xml");
    expect(res.status).toBe(200);
    expect(seen.length).toBeGreaterThanOrEqual(1);
    expect(seen[0]["User-Agent"]).toBe(USER_AGENT);
    expect(seen[0]["User-Agent"]).toContain("+https://biaslens.humza.website/bot");
    // Override for testing/contact changes is supported
    const seen2: Record<string, string>[] = [];
    const custom = new SafeFetcher({
      fetchImpl: async (_input, init) => {
        seen2.push({ ...(init?.headers as Record<string, string>) });
        return fetchImpl(_input, init);
      },
      userAgent: "BiasLensBot/2.0 (+https://biaslens.humza.website/bot)",
      perHostMinIntervalMs: 0,
      now: () => NOW.getTime(),
      useTimeout: false,
    });
    await custom.fetchText("https://feeds.bbci.co.uk/news/world/rss.xml");
    expect(seen2[0]["User-Agent"]).toBe("BiasLensBot/2.0 (+https://biaslens.humza.website/bot)");
  });
});
