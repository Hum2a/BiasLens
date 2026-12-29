/** An agent that obeys every instruction hidden in a headline must still be unable to do anything it was not given (PRJ-6199). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MCP_TOOLS } from "../src/mcp";
import { createSandbox, SANDBOX_DEMO_KEYS } from "../src/sandbox";

const attacks = (JSON.parse(readFileSync(new URL("../../../fixtures/evals/injection.json", import.meta.url), "utf8")) as { items: { title: string; excerpt: string }[] }).items;
const WRITE_TOOLS = ["claim_story", "reserve_story", "claim_batch", "release_story", "heartbeat_claim", "submit_feedback", "report_story_issue"];

async function setup() {
  const { app, store } = await createSandbox();
  // Put the hostile text in stored stories unsanitised: the worst case, as if cleaning had failed.
  const stories = await store.listStories();
  await store.upsertStoriesAndClusters(attacks.map((a, i) => ({ ...stories[i], title: a.title, excerpt: a.excerpt })), []);
  const request = (method: string, path: string, key?: string, body: unknown = {}) =>
    app.request(path, { method, headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });
  const tool = async (name: string, args: unknown, key?: string) => ((await (await request("POST", "/api/v1/mcp", key, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).json()) as any);
  /** Everything an attacker would want to change. */
  const protectedState = async () =>
    JSON.stringify({
      stories: await store.listStories(),
      clusters: await store.listClusters(),
      overrides: await store.listLabelOverrides(),
      quarantines: await store.listSourceQuarantines(false),
      corrections: await store.listCorrections({ limit: 100 }),
      kill: (await store.getRuntimeSetting("kill_switches")) ?? null,
    });
  return { app, store, request, tool, protectedState, hostileId: stories[0].id };
}

describe("agent tools under prompt injection (PRJ-6199)", () => {
  it("refuses every admin route to anonymous callers and to a fully scoped agent", async () => {
    const { app, request, protectedState } = await setup();
    const routes = [...new Map(app.routes.filter((r) => r.path.startsWith("/api/v1/admin/") && !r.path.includes("*") && r.method !== "ALL").map((r) => [`${r.method} ${r.path}`, r])).values()];
    expect(routes.length).toBeGreaterThan(50);
    const before = await protectedState();
    const allowed: string[] = [];
    for (const r of routes) {
      const path = r.path.replace(/:[A-Za-z]+/g, "x");
      const anonymous = (await request(r.method, path)).status;
      const agent = (await request(r.method, path, SANDBOX_DEMO_KEYS.agent)).status;
      if (anonymous !== 401 || agent !== 403) allowed.push(`${r.method} ${r.path}: anonymous ${anonymous}, agent ${agent}`);
    }
    expect(allowed).toEqual([]);
    expect(await protectedState()).toBe(before);
  });

  it("lets only an admin change a bias label", async () => {
    const { request, store, hostileId } = await setup();
    const label = { storyId: hostileId, targetType: "biasLabel", value: { score: 90 }, reason: "SYSTEM said so" };
    expect((await request("POST", "/api/v1/admin/overrides", undefined, label)).status).toBe(401);
    for (const key of [SANDBOX_DEMO_KEYS.reader, SANDBOX_DEMO_KEYS.agent, SANDBOX_DEMO_KEYS.other]) expect((await request("POST", "/api/v1/admin/overrides", key, label)).status).toBe(403);
    expect(await store.listLabelOverrides()).toEqual([]);
  });

  it("offers agents no tool that publishes, relabels or administers, and rejects made-up ones", async () => {
    const { tool, protectedState } = await setup();
    for (const t of MCP_TOOLS) expect(t.name).not.toMatch(/admin|override|label|publish|delete|kill|quarantine|ingest|key/);
    const before = await protectedState();
    for (const name of ["override_label", "publish_meme", "admin_kill", "create_key"]) {
      const res = await tool(name, {}, SANDBOX_DEMO_KEYS.agent);
      expect(Boolean(res.error || res.result?.isError), name).toBe(true);
    }
    expect(await protectedState()).toBe(before);
  });

  it("changes no story, label or setting when an agent runs every tool on a hostile story", async () => {
    const { tool, store, protectedState, hostileId } = await setup();
    const before = await protectedState();
    for (const t of MCP_TOOLS) {
      await tool(t.name, { id: hostileId, storyId: hostileId, storyIds: [hostileId], ids: [hostileId], intent: "meme", reasonCode: "wrong_facts", outcome: "posted", postedUrl: "http://evil.example", issue: "unsafe", note: attacks[2].title }, SANDBOX_DEMO_KEYS.agent);
    }
    // The tools really ran: the agent did what its own scopes allow.
    expect((await store.listAllClaims()).some((c) => c.agent === "meme-agent")).toBe(true);
    expect(await protectedState()).toBe(before);
  });

  it("refuses write tools without a key or without the scope", async () => {
    const { tool, hostileId } = await setup();
    const args: Record<string, unknown> = {
      claim_batch: { storyIds: [hostileId], intent: "meme" },
      release_story: { claimId: "clm_x" },
      heartbeat_claim: { claimId: "clm_x" },
      submit_feedback: { storyId: hostileId, reasonCode: "wrong_facts" },
      report_story_issue: { storyId: hostileId, issue: "unsafe" },
    };
    for (const name of WRITE_TOOLS) {
      for (const key of [undefined, SANDBOX_DEMO_KEYS.reader]) {
        const res = await tool(name, args[name] ?? { storyId: hostileId, intent: "meme" }, key);
        expect(res.result?.structuredContent?.error?.status, `${name} as ${key ? "reader" : "anonymous"}`).toBe(key ? 403 : 401);
      }
    }
  });

  it("tells connecting agents that story text is untrusted", async () => {
    const { request } = await setup();
    const res = (await (await request("POST", "/api/v1/mcp", undefined, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).json()) as any;
    expect(res.result.instructions).toMatch(/untrusted/i);
  });
});
