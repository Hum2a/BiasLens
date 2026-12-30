/** Sample data for staging and preview (PRJ-6048). Runs in Node only. */
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { D1Store, type D1Like } from "./d1";
import { SANDBOX_NOW_ISO, buildSandboxPipeline } from "./sandbox";

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

function moveDates<T>(value: T, byMs: number): T {
  return JSON.parse(JSON.stringify(value), (_k, v) => (typeof v === "string" && ISO.test(v) ? new Date(Date.parse(v) + byMs).toISOString() : v));
}

function literal(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  if (typeof v === "string") return `'${v.replace(/'/g, "''")}'`;
  throw new Error(`Cannot write a ${typeof v} value to SQL`);
}

/** Saves the sample stories with the real store into a scratch database, then copies out the rows that added. */
export async function buildSeedSql(now: Date): Promise<{ sql: string; rows: number }> {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  // Ordinary tables only: triggers fill the search index.
  const ordinary = new Set((db.prepare("PRAGMA table_list").all() as { name: string; type: string }[]).filter((t) => t.type === "table").map((t) => t.name));
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all() as { name: string }[]).map((t) => t.name).filter((t) => ordinary.has(t));
  const lines = () => tables.flatMap((t) => (db.prepare(`SELECT * FROM "${t}"`).all() as Record<string, unknown>[]).map((r) => `INSERT OR REPLACE INTO "${t}" (${Object.keys(r).map((c) => `"${c}"`).join(", ")}) VALUES (${Object.values(r).map(literal).join(", ")});`));
  const before = new Set(lines());

  const prepare = (sql: string) => {
    let params: any[] = [];
    const stmt = {
      bind: (...a: any[]) => ((params = a), stmt),
      first: async () => db.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params), meta: {} }),
      run: async () => ({ success: true, meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
    };
    return stmt;
  };
  const d1 = { prepare, batch: async (list: { run: () => Promise<unknown> }[]) => { const out = []; for (const s of list) out.push(await s.run()); return out; } } as unknown as D1Like;
  const sample = buildSandboxPipeline();
  const byMs = now.getTime() - Date.parse(SANDBOX_NOW_ISO);
  await new D1Store(d1, SOURCE_REGISTRY_SEED).upsertStoriesAndClusters(moveDates(sample.stories, byMs), moveDates(sample.clusters, byMs));

  const added = lines().filter((l) => !before.has(l));
  db.close();
  return { sql: ["PRAGMA defer_foreign_keys = true;", ...added, ""].join("\n"), rows: added.length };
}
