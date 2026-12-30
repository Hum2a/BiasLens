import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { D1Like } from "../src/d1";
import worker, { type WorkerEnv } from "../src/index";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const dir = new URL("../../../migrations/", import.meta.url);

/** One database that notes how each statement reached it, and holds back writes until told. */
function database() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const log: { via: string; sql: string }[] = [];
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  const open = (via: string): D1Like => ({
    prepare(sql: string) {
      let params: unknown[] = [];
      const note = () => log.push({ via, sql });
      const stmt = {
        bind(...args: unknown[]) { params = args; return stmt; },
        async first<T = unknown>() { note(); return (db.prepare(sql).get(...(params as never[])) ?? null) as T | null; },
        async all<T = unknown>() { note(); return { results: db.prepare(sql).all(...(params as never[])) as T[], meta: { rows_read: 1 } }; },
        async run() { note(); if (/usage_ledger|audit_events/.test(sql)) await held; return { success: true, meta: { changes: Number(db.prepare(sql).run(...(params as never[])).changes) } }; },
      };
      return stmt;
    },
    ...(via === "main" ? { withSession: (start: string) => open(start) } : {}),
  });
  return { d1: open("main"), log, db, release };
}

const list = (headers: Record<string, string> = {}) =>
  new Request("https://biaslens.test/api/v1/mcp", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });

describe("nearest copy of the database (PRJ-6049)", () => {
  it("reads public requests from any copy, and requests with a key from an up-to-date one", async () => {
    for (const [headers, via] of [[{}, "first-unconstrained"], [{ authorization: "Bearer nobody" }, "first-primary"]] as const) {
      const { d1, log, release } = database();
      release();
      await worker.fetch(list(headers), { DB: d1 } as unknown as WorkerEnv, {});
      expect(new Set(log.filter((l) => l.sql.startsWith("SELECT value_json")).map((l) => l.via))).toEqual(new Set([via]));
    }
  });

  it("replies before the audit record is written, and keeps the usage of a read for later", async () => {
    const { d1, db, release } = database();
    const work: Promise<unknown>[] = [];
    const res = await worker.fetch(list(), { DB: d1 } as unknown as WorkerEnv, { waitUntil: (p: Promise<unknown>) => work.push(p) });
    expect(res.status).toBe(200);
    const count = () => [db.prepare("SELECT count(*) AS n FROM usage_ledger").get(), db.prepare("SELECT count(*) AS n FROM audit_events").get()].map((r) => (r as { n: number }).n);
    expect(count()).toEqual([0, 0]);
    release();
    await Promise.all(work);
    // A request that only reads is counted with later ones (PRJ-6198).
    expect(count()).toEqual([0, 1]);
  });
});
