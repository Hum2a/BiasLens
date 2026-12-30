import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkBackupSql } from "../src/backup-sql";
import { buildSeedSql } from "../src/seed-sql";

const NOW = new Date("2027-01-02T04:20:00.000Z");
const dir = new URL("../../../migrations/", import.meta.url);
const files = readdirSync(dir).filter((n) => n.endsWith(".sql")).sort();
const schema = files.map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
const applied = `CREATE TABLE d1_migrations (name TEXT); ${files.map((f) => `INSERT INTO d1_migrations VALUES ('${f}');`).join("")}`;
const data = async (at = NOW) => (await buildSeedSql(at)).sql.replace(/^PRAGMA.*\n/, "");
const check = (sql: string) => checkBackupSql(sql, { now: NOW, maxAgeHours: 24 });

describe("backup check (PRJ-6140)", () => {
  it("accepts a complete, recent backup", async () => {
    expect(check(`${schema}\n${applied}\n${await data()}`)).toMatchObject({ ok: true, problems: [], counts: { articles: 18, story_clusters: 12 } });
  });

  it("rejects one that is empty, cut short, old or missing a migration", async () => {
    const full = `${schema}\n${applied}\n${await data()}`;
    expect(check(`${schema}\n${applied}`).problems.join()).toContain("articles is empty");
    expect(check("").ok).toBe(false);
    expect(check(full.slice(0, -40)).problems.join()).toContain("does not load");
    expect(check(`${schema}\n${applied}\n${await data(new Date("2026-12-30T00:00:00.000Z"))}`).problems.join()).toContain("newest story is from");
    const older = full.replace(/INSERT INTO d1_migrations VALUES \('0040[^;]+;/, "");
    expect(checkBackupSql(older, { now: NOW, maxAgeHours: Infinity, restoring: true })).toMatchObject({ ok: true, migrationsToApply: ["0040_content_reports.sql"] });
    expect(check(full.replace(/INSERT INTO d1_migrations VALUES \('0040[^;]+;/, "")).problems).toEqual(["migrations not applied: 0040_content_reports.sql"]);
  });

  it("never repeats stored data in its messages", () => {
    expect(JSON.stringify(check("INSERT INTO api_keys VALUES ('secret-value')"))).not.toContain("secret-value");
  });

  it("the database has no virtual table, because D1 cannot export one", () => {
    const made = [...schema.matchAll(/CREATE VIRTUAL TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
    for (const t of made) expect(schema).toContain(`DROP TABLE IF EXISTS ${t}`);
  });
});
