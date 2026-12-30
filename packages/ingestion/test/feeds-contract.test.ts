import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { parseFeedXml, parseGdeltResponse, parseGuardianResponse, validateRegistry } from "../src/index";
import { SOURCE_REGISTRY_SEED, TERMS_REFUSALS, termsRefusal } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");

describe("source feed contract tests (PRJ-6150)", () => {
  const enabled = SOURCE_REGISTRY_SEED.feeds.filter((f) => f.enabled);
  it("has at least one contract fixture for every enabled feed kind", () => {
    const kinds = new Set(enabled.map((f) => f.kind));
    expect(kinds.has("rss")).toBe(true);
    expect(kinds.has("gdelt")).toBe(false); // off, see ADR 0019
    expect(kinds.has("guardian")).toBe(true);
  });

  for (const feed of enabled) {
    it(`parses a fixture for enabled feed ${feed.id} (${feed.kind})`, () => {
      let items;
      const official = `rss/official/${feed.id}.xml`;
      if (existsSync(path.join(root, "fixtures", official))) items = parseFeedXml(fixture(official), feed.url);
      else if (feed.sourceId === "bbc-news") items = parseFeedXml(feed.id === "bbc-news-world-rss" ? fixture("rss/bbc-world.xml") : fixture("rss/generic-rss.xml"), feed.url);
      else if (feed.kind === "rss" && feed.sourceId === "the-guardian") items = parseFeedXml(fixture("rss/guardian-atom.xml"), feed.url);
      else if (feed.kind === "guardian") items = parseGuardianResponse(fixture("guardian-api.json")).items;
      else if (feed.kind === "gdelt") items = parseGdeltResponse(fixture("gdelt.json"));
      else if (feed.kind === "rss") items = parseFeedXml(fixture("rss/generic-rss.xml"), feed.url);
      else throw new Error(`no fixture mapping for ${feed.id}`);
      expect(items.length).toBeGreaterThan(0);
      for (const it of items) {
        expect(it.title.length).toBeGreaterThan(0);
        expect(it.url).toMatch(/^https?:\/\//);
        expect((it.excerpt ?? "").length).toBeLessThanOrEqual(280);
      }
    });
  }
});

describe("official sources (PRJ-5560, PRJ-5561, PRJ-5562, PRJ-5566)", () => {
  const official = SOURCE_REGISTRY_SEED.publishers.filter((p) => p.ownershipType === "government");
  const feeds = SOURCE_REGISTRY_SEED.feeds.filter((f) => official.some((p) => p.id === f.sourceId));
  it("records where the terms are and never uses pictures", () => {
    expect(feeds.length).toBe(official.length);
    for (const f of feeds) {
      expect(f.tosUrl, f.id).toMatch(/^https:/);
      expect(f.imageRights, f.id).toBe("none");
      if (f.enabled) expect([f.licenceStatus, f.tosCheckedAt], f.id).toEqual(["open_feed", "2026-12-30"]);
    }
  });
  it("leaves a source off when its terms could not be read", () => {
    for (const f of feeds.filter((x) => x.licenceStatus === "unknown")) expect(f.enabled, f.id).toBe(false);
  });
  for (const f of feeds.filter((x) => x.enabled)) {
    it(`reads a real sample of ${f.id}`, () => {
      const items = parseFeedXml(fixture(`rss/official/${f.id}.xml`), f.url);
      expect(items).toHaveLength(2);
      for (const i of items) {
        expect(new Date(i.publishedAt!).toISOString()).toMatch(/^2026-1[0-2]-/);
        expect(i.excerpt ?? "").not.toMatch(/<[a-z]|&(nbsp|lt|amp);/i);
      }
    });
  }
});

describe("sources whose terms were read on 30 December 2026", () => {
  for (const id of ["global-voices-rss", "eff-updates-rss", "pew-research-rss"]) {
    it(`reads a real sample of ${id}`, () => {
      const items = parseFeedXml(fixture(`rss/official/${id}.xml`), "https://example.com");
      expect(items).toHaveLength(2);
      for (const i of items) {
        expect(new Date(i.publishedAt!).toISOString()).toMatch(/^2026-/);
        expect(i.excerpt ?? "").not.toMatch(/<[a-z]|&(nbsp|lt|amp);/i);
      }
    });
  }
  it("never lets a refused outlet be turned on", () => {
    expect(SOURCE_REGISTRY_SEED.feeds.filter((f) => f.enabled && termsRefusal(new URL(f.url).hostname))).toEqual([]);
    const feed = { ...SOURCE_REGISTRY_SEED.feeds.find((f) => f.enabled)!, id: "refused", url: "https://feeds.euronews.com/rss" };
    expect(validateRegistry({ ...SOURCE_REGISTRY_SEED, feeds: [feed] }, NOW).errors.join()).toContain("Euronews");
    expect(termsRefusal("noteuronews.com")).toBeNull();
    for (const r of TERMS_REFUSALS) expect(r.tosUrl).toMatch(/^https:/);
  });
});

describe("licence expiry workflow (PRJ-5491)", () => {
  const base = SOURCE_REGISTRY_SEED.feeds.find((f) => f.enabled)!;
  it("fails validation when an enabled feed licence is expired", () => {
    const registry = { ...SOURCE_REGISTRY_SEED, feeds: [{ ...base, id: "expired-enabled", licenceExpiresAt: "2026-12-01T00:00:00.000Z" }] };
    const res = validateRegistry(registry, NOW);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("expired"))).toBe(true);
  });
  it("warns for enabled feed expiring within 14 days", () => {
    const registry = { ...SOURCE_REGISTRY_SEED, feeds: [{ ...base, id: "expiring-soon", licenceExpiresAt: "2027-01-05T00:00:00.000Z" }] };
    const res = validateRegistry(registry, NOW);
    expect(res.ok).toBe(true);
    expect(res.warnings.some((w) => w.includes("expires within 14 days"))).toBe(true);
  });
  it("warns (not error) for expired disabled feed and keeps polling off", () => {
    const disabled = SOURCE_REGISTRY_SEED.feeds.find((f) => !f.enabled)!;
    const registry = { ...SOURCE_REGISTRY_SEED, feeds: [{ ...disabled, licenceExpiresAt: "2026-12-01T00:00:00.000Z" }] };
    const res = validateRegistry(registry, NOW);
    expect(res.ok).toBe(true);
    expect(res.warnings.some((w) => w.includes("keep disabled"))).toBe(true);
  });
});
