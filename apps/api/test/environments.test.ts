import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { buildSeedSql } from "../src/seed-sql";
import { MemoryStore } from "../src/store";

const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8").replace(/\r\n/g, "\n").replace(/^\s*#.*\n/gm, "");
const start = toml.indexOf("[env.");
const production = toml.slice(0, start);
/** Every section of one environment, from its first heading to the next environment's. */
const section = (name: string) => toml.slice(start).split(/(?=^\[env\.\w+\]$)/m).filter((s) => s.startsWith(`[env.${name}]`)).join("");

describe("staging and preview cannot reach production (PRJ-6048)", () => {
  // Names, ids and buckets that belong to production.
  const productionIds = [...production.matchAll(/^(?:database_id|id|bucket_name|database_name|name) = "([^"]+)"/gm)].map((m) => m[1]);

  it("knows production's resources", () => {
    expect(productionIds).toHaveLength(5);
    expect([...toml.matchAll(/^\[env\.(\w+)\]$/gm)].map((m) => m[1])).toEqual(["staging", "preview"]);
  });

  it.each(["staging", "preview"])("%s has its own database, no cron, no route and no fetching", (name) => {
    const env = section(name);
    for (const id of productionIds) expect(env).not.toContain(`"${id}"`);
    expect(env).toContain(`name = "biaslens-${name}"`);
    expect(env).toContain(`database_name = "biaslens-db-${name}"`);
    // Routes and crons are inherited from production unless they are emptied here.
    expect(env).toMatch(/^routes = \[\]$/m);
    expect(env).toMatch(/^crons = \[\]$/m);
    expect(env).toMatch(/^INGESTION_ENABLED = "false"$/m);
    expect(env).toMatch(/^AI_SPEND_APPROVED = "false"$/m);
    expect(env).not.toMatch(/hyperdrive|r2_buckets|queues/);
  });

  it("uses different databases for staging and preview", () => {
    const id = (name: string) => section(name).match(/database_id = "(.+)"/)![1];
    expect(id("staging")).not.toBe(id("preview"));
  });

  it("asks search engines to stay out of everything but production", async () => {
    const robots = async (env: Record<string, string>) => (await createApp({ store: new MemoryStore(), env }).request("/robots.txt")).text();
    expect(await robots({ ENVIRONMENT: "staging" })).toBe("User-agent: *\nDisallow: /\n");
    expect(await robots({ ENVIRONMENT: "production" })).toContain("Allow: /\n");
    expect(await robots({})).toContain("Allow: /\n");
  });
});

describe("sample stories for staging and preview (PRJ-6048)", () => {
  it("loads into a migrated database, twice, with recent dates", async () => {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const { readdirSync } = await import("node:fs");
    const db = new DatabaseSync(":memory:");
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
    const now = new Date("2027-03-01T12:00:00.000Z");
    const { sql, rows } = await buildSeedSql(now);
    expect(rows).toBeGreaterThan(10);
    const count = () => (db.prepare("SELECT count(*) AS n FROM articles").get() as { n: number }).n;
    db.exec(`BEGIN;${sql}COMMIT;`);
    const first = count();
    expect(first).toBeGreaterThan(5);
    db.exec(`BEGIN;${sql}COMMIT;`);
    expect(count()).toBe(first);
    const newest = (db.prepare("SELECT max(fetched_at) AS at FROM articles").get() as { at: string }).at;
    expect(Math.abs(Date.parse(newest) - now.getTime())).toBeLessThan(86_400_000);
  });
});
