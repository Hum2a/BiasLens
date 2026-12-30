import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { agentKey, agentStanding, lookalikeKey, strikeStats, type AgentStrike } from "@biaslens/shared";
import { makeApiKeyRecord } from "../src/auth";
import { D1Store } from "../src/d1";
import { createSandbox } from "../src/sandbox";

const NOW = new Date("2026-12-28T12:30:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
let seq = 0;
const strike = (over: Partial<AgentStrike> = {}): AgentStrike => ({ strikeId: `s${seq++}`, agent: "pest", reason: "spam", note: "Sent the same meme 40 times", about: null, givenBy: "mod", at: daysAgo(1), appeal: null, ...over });

async function setup() {
  let at = NOW;
  const box = await createSandbox({ now: () => at });
  const add = async (agent: string, scopes: string[], owner?: string) => {
    const { record, plaintext } = await makeApiKeyRecord({ agent, scopes, profile: owner ? { name: agent, owner } : null });
    await box.store.saveApiKey(record);
    return { key: plaintext!, id: record.id };
  };
  const pest = await add("pest-bot", ["stories:read", "stories:claim", "feedback:write", "handoff:write"], "Sam Example");
  const mod = await add("mod-one", ["moderate"]);
  const mod2 = await add("mod-two", ["moderate"]);
  const give = (body: Record<string, unknown> = {}, key = mod.key) => box.req("POST", "/api/v1/admin/strikes", { key, body: { agent: "pest-bot", reason: "spam", note: "Sent the same meme 40 times", ...body } });
  const claim = async (key = pest.key) => box.req("POST", "/api/v1/stories/none/claim", { key, body: { intent: "meme" } });
  return { ...box, add, pest, mod, mod2, give, claim, days: (n: number) => (at = new Date(at.getTime() + n * 86_400_000)) };
}

describe("strike rules (PRJ-6184)", () => {
  it("warns, pauses for a week, then suspends, and lets strikes run out", () => {
    const step = (...s: AgentStrike[]) => agentStanding(s, NOW).step;
    expect(step()).toBe("good");
    expect(step(strike())).toBe("warned");
    expect(step(strike(), strike())).toBe("paused");
    expect(step(strike({ at: daysAgo(20) }), strike({ at: daysAgo(8) }))).toBe("warned");
    expect(step(strike(), strike(), strike())).toBe("suspended");
    expect(step(strike({ reason: "hate" }))).toBe("suspended");
    expect(step(strike({ reason: "hate", at: daysAgo(90) }))).toBe("good");
    const overturned = strike({ reason: "hate", appeal: { statement: "", at: NOW.toISOString(), dueAt: "", decision: { outcome: "overturned", note: null, reviewer: "b", at: "" } } });
    expect(step(overturned)).toBe("good");
    // Four points: two have to run out before it drops under three.
    expect(agentStanding([strike({ at: daysAgo(40) }), strike({ at: daysAgo(30) }), strike({ at: daysAgo(20) }), strike({ at: daysAgo(10) })], NOW).until).toBe(daysAgo(30 - 90));
  });

  it("knows the same name in other clothes, and reports the repeat rate without names", () => {
    expect(agentKey("Meme_Bot")).toBe(agentKey("meme-bot"));
    for (const n of ["meme-bot2", "MEME.BOT", "m3me-b0t"]) expect(lookalikeKey(n)).toBe(lookalikeKey("meme-bot"));
    expect(lookalikeKey("news-bot")).not.toBe(lookalikeKey("meme-bot"));
    const stats = strikeStats([strike(), strike(), strike({ agent: "other" })], NOW);
    expect(stats).toMatchObject({ agentsWithStrikes: 2, repeatAgents: 1, repeatRate: 0.5, paused: 1 });
    expect(JSON.stringify(stats)).not.toContain("pest");
  });
});

describe("strikes on the API (PRJ-6184)", () => {
  it("stops a suspended agent changing anything, but not reading or appealing", async () => {
    const { give, claim, req, pest } = await setup();
    expect((await claim()).status).toBe(404);
    expect((await give()).json.standing.step).toBe("warned");
    expect((await claim()).status).toBe(404);
    expect((await give({ reason: "impersonation" })).json.standing.step).toBe("suspended");
    expect(await claim()).toMatchObject({ status: 403, json: { code: "AGENT_SUSPENDED" } });
    for (const path of ["/api/v1/feedback", "/api/v1/handoffs", "/api/v1/meme-artifacts", "/api/v1/meme-outcomes", "/api/v1/tasks", "/api/v1/agents/cost/events"]) {
      const r = await req("POST", path, { key: pest.key, body: {} });
      expect([path, r.json.code]).toEqual([path, path === "/api/v1/handoffs" && r.status === 404 ? r.json.code : "AGENT_SUSPENDED"]);
    }
    const viaMcp = await req("POST", "/api/v1/mcp", { key: pest.key, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "claim_story", arguments: { storyId: "none", intent: "meme" } } } });
    expect(JSON.stringify(viaMcp.json)).toContain("AGENT_SUSPENDED");
    expect((await req("GET", "/api/v1/me", { key: pest.key })).json.standing.step).toBe("suspended");
    const mine = (await req("GET", "/api/v1/me/strikes", { key: pest.key })).json;
    expect(mine.items).toHaveLength(2);
    expect(JSON.stringify(mine)).not.toContain("mod-one");
  });

  it("sends an appeal to another reviewer, once, and lifts the block when it succeeds", async () => {
    const { give, claim, req, pest, mod, mod2, keys } = await setup();
    const id = (await give({ reason: "hate" })).json.strike.strikeId;
    const appeal = (key: string) => req("POST", `/api/v1/me/strikes/${id}/appeal`, { key, body: { statement: "That was a quotation from the story." } });
    expect((await appeal(keys.agent)).status).toBe(404);
    expect((await appeal(pest.key)).status).toBe(201);
    expect((await appeal(pest.key)).json.code).toBe("APPEAL_NOT_AVAILABLE");
    const queue = (await req("GET", "/api/v1/admin/strikes", { key: mod.key })).json;
    expect(queue.appeals[0]).toMatchObject({ strikeId: id, needsOtherReviewer: true });
    const decide = (key: string) => req("POST", `/api/v1/admin/strikes/${id}/appeal/decide`, { key, body: { outcome: "overturned", note: "Agreed" } });
    expect((await decide(mod.key)).json.code).toBe("SAME_REVIEWER");
    expect((await decide(mod2.key)).json.standing.step).toBe("good");
    expect((await claim()).status).toBe(404);
    expect((await req("GET", "/api/v1/moderation/report")).json.strikes).toMatchObject({ appeals: 1, appealsOverturned: 1, agentsWithStrikes: 0 });
  });

  it("refuses a blocked agent a new key, and questions a lookalike or the same owner", async () => {
    const { give, req, keys, pest, days } = await setup();
    const issue = (agent: string, more: Record<string, unknown> = {}) => req("POST", "/api/v1/admin/keys", { key: keys.admin, body: { agent, scopes: ["stories:read"], ...more } });
    expect((await issue("pest-bot2")).status).toBe(201);
    await give({ reason: "threats" });
    for (const name of ["pest-bot", "Pest_Bot"]) expect((await issue(name, { notEvasion: "They promised to behave" })).json.code).toBe("AGENT_BLOCKED");
    expect((await req("POST", `/api/v1/admin/keys/${pest.id}/rotate`, { key: keys.admin, body: {} })).json.code).toBe("AGENT_BLOCKED");
    expect((await issue("p3st-bot9")).json.code).toBe("POSSIBLE_BAN_EVASION");
    expect((await issue("fresh-start", { profile: { name: "Fresh", owner: "sam example " } })).json.code).toBe("POSSIBLE_BAN_EVASION");
    expect((await issue("p3st-bot9", { notEvasion: "Different team, checked by phone" })).status).toBe(201);
    expect((await issue("fresh-start")).status).toBe(201);
    expect((await req("GET", "/api/v1/admin/strikes", { key: keys.admin })).json.agents[0].looksLike).toEqual(expect.arrayContaining(["pest-bot2"]));
    days(91);
    expect((await issue("pest-bot")).status).toBe(201);
  });

  it("is for moderators only, about real agents, with a reason, once per thing", async () => {
    const { give, pest } = await setup();
    expect((await give({}, pest.key)).status).toBe(403);
    expect((await give({ agent: "nobody" })).status).toBe(404);
    expect((await give({ agent: "mod-two" })).json.code).toBe("PRIVILEGED_AGENT");
    for (const bad of [{ reason: "rude" }, { note: "bad" }]) expect((await give(bad)).status).toBe(400);
    expect((await give({ about: "meme_1" })).status).toBe(201);
    expect((await give({ about: "meme_1" })).json.code).toBe("ALREADY_GIVEN");
  });

  it("keeps a strike that still counts when the agent asks for erasure", async () => {
    const { store } = await setup();
    await store.saveAgentStrike(strike({ agent: "pest-bot", at: daysAgo(100) }));
    await store.saveAgentStrike(strike({ agent: "pest-bot", at: daysAgo(5) }));
    expect((await store.eraseAgentData("pest-bot", NOW.toISOString())).strikes).toBe(1);
    expect((await store.listAgentStrikes("")).map((s) => s.at)).toEqual([daysAgo(5)]);
  });

  it("does the same in the real database", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(readFileSync(new URL("../../../migrations/0052_agent_strikes.sql", import.meta.url), "utf8"));
    const d1 = { prepare: (sql: string) => { const bind = (...v: any[]) => ({ run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...v).changes) } }), first: async () => db.prepare(sql).get(...v) ?? null, all: async () => ({ results: db.prepare(sql).all(...v) }) }); return { bind, ...bind() }; } };
    const store = new D1Store(d1 as any);
    const first = strike({ at: daysAgo(5) });
    await store.saveAgentStrike(first);
    await store.saveAgentStrike({ ...first, note: "Changed the note here" });
    await store.saveAgentStrike(strike({ at: daysAgo(200) }));
    expect((await store.getAgentStrike(first.strikeId))?.note).toBe("Changed the note here");
    expect((await store.listAgentStrikes(daysAgo(90))).map((s) => s.strikeId)).toEqual([first.strikeId]);
    expect(await store.listAgentStrikes("")).toHaveLength(2);
  });
});
