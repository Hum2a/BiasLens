import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import worker, { type WorkerEnv } from "../src/index";
import * as runner from "../src/ingestion-runner";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

const ADMIN_KEY = "bl_test_admin_kill_switch_0001";
const AGENT_KEY = "bl_test_agent_kill_switch_0001";

/** Goes through the deployed entry point, which builds a new service for every request. */
function setup(extra: Record<string, string> = {}) {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const prepare = (sql: string) => {
    let params: any[] = [];
    const stmt = {
      reads: /^\s*SELECT/i.test(sql), // D1 batches return the rows of a SELECT.
      bind: (...a: any[]) => ((params = a), stmt),
      first: async () => db.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params), meta: {} }),
      run: async () => ({ success: true, meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
    };
    return stmt;
  };
  const env = {
    DB: { prepare, batch: async (list: any[]) => Promise.all(list.map((s) => (s.reads ? s.all() : s.run()))) },
    API_KEYS_JSON: JSON.stringify([
      { agent: "ops", scopes: ["admin", "stories:read"], key: ADMIN_KEY },
      { agent: "scout", scopes: ["stories:read", "stories:claim"], key: AGENT_KEY },
    ]),
    WEEKLY_DIGEST_ENABLED: "false",
    ...extra,
  } as unknown as WorkerEnv;
  const call = async (method: string, path: string, key?: string, body?: unknown) => {
    const res = await worker.fetch(
      new Request(`https://biaslens.test${path}`, { method, headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }),
      env,
      {},
    );
    return { status: res.status, json: (await res.json()) as any };
  };
  return { db, env, call };
}

describe("kill switches on the deployed Worker", () => {
  it("keep working on later requests, and can be turned back on", async () => {
    const { db, call } = setup();
    expect((await call("POST", "/api/v1/stories/st_x/claim", AGENT_KEY, {})).json.code).toBe("NOT_FOUND");
    expect((await call("POST", "/api/v1/admin/kill", AGENT_KEY, { mcpWrites: false })).status).toBe(403);

    expect((await call("POST", "/api/v1/admin/kill", ADMIN_KEY, { mcpWrites: false, blockedPresets: ["shitpost"], disabledEffects: ["shimmer"] })).status).toBe(200);
    expect((await call("POST", "/api/v1/stories/st_x/claim", AGENT_KEY, {})).json.code).toBe("KILL_SWITCH");
    expect((await call("GET", "/api/v1/feed?preset=shitpost")).json.code).toBe("KILL_SWITCH");
    expect((await call("GET", "/api/v1/health")).json.killSwitches).toEqual({ ingestionEnabled: true, mcpWritesEnabled: false, blockedPresets: ["shitpost"], disabledEffects: ["shimmer"] });

    // Changing one switch leaves the others alone.
    await call("POST", "/api/v1/admin/kill", ADMIN_KEY, { blockedPresets: [] });
    expect((await call("POST", "/api/v1/stories/st_x/claim", AGENT_KEY, {})).json.code).toBe("KILL_SWITCH");
    await call("POST", "/api/v1/admin/kill", ADMIN_KEY, { mcpWrites: true });
    expect((await call("POST", "/api/v1/stories/st_x/claim", AGENT_KEY, {})).json.code).toBe("NOT_FOUND");
    expect((db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'kill_switch.changed' AND actor = 'ops'").get() as any).n).toBe(3);
  });

  it("stop the scheduled ingestion", async () => {
    const { env, call } = setup();
    const run = vi.spyOn(runner, "runBudgetedIngestion").mockResolvedValue({ status: "skipped" } as never);
    await worker.scheduled({}, env, {});
    expect(run).toHaveBeenCalledTimes(1);
    await call("POST", "/api/v1/admin/kill", ADMIN_KEY, { ingestion: false });
    await worker.scheduled({}, env, {});
    expect(run).toHaveBeenCalledTimes(1);
    run.mockRestore();
  });

  it("cannot override a switch that is off in the deployed settings", async () => {
    const { call } = setup({ MCP_WRITES_ENABLED: "false" });
    const res = await call("POST", "/api/v1/admin/kill", ADMIN_KEY, { mcpWrites: true });
    expect(res.json.killSwitches.mcpWritesEnabled).toBe(false);
    expect((await call("POST", "/api/v1/stories/st_x/claim", AGENT_KEY, {})).json.code).toBe("KILL_SWITCH");
  });

  it("still work when the free-tier budget is used up", async () => {
    const { call } = setup();
    const gate = await import("../src/usage-gate");
    const spy = vi.spyOn(gate, "evaluateGate").mockResolvedValue({ allowed: false, reasons: ["test"] } as never);
    expect((await call("POST", "/api/v1/stories/st_x/claim", AGENT_KEY, {})).json.code).toBe("FREE_TIER_BUDGET");
    expect((await call("POST", "/api/v1/admin/kill", ADMIN_KEY, { mcpWrites: false })).status).toBe(200);
    const refused = async (path: string, key = ADMIN_KEY, method = "POST") => (await call(method, `/api/v1/${path}`, key, {})).json?.code === "FREE_TIER_BUDGET";
    for (const path of ["stories/batch", "rank", "pick", "captions/validate", "reports", "reports/r1/appeal", "outlet-appeals", "stories/st_x/report", "admin/reports/r1/decide", "admin/corrections", "admin/dsar", "admin/sources/bbc-news/quarantine", "queues/shares/s1/revoke"]) expect(await refused(path), path).toBe(false);
    expect(await refused("admin/keys/k1", ADMIN_KEY, "DELETE")).toBe(false);
    for (const path of ["stories/st_x/claim", "feedback", "admin/ingest", "admin/keys", "meme-outcomes", "handoff"]) expect(await refused(path), path).toBe(true);
    spy.mockRestore();
  });

  it("fall back to the deployed settings if the table is missing", async () => {
    const { db, call } = setup();
    db.exec("DROP TABLE IF EXISTS runtime_settings");
    expect((await call("GET", "/api/v1/health")).json.killSwitches.mcpWritesEnabled).toBe(true);
    // A switch that could not be saved must not report success.
    expect((await call("POST", "/api/v1/admin/kill", ADMIN_KEY, { mcpWrites: false })).status).toBe(500);
  });
});
