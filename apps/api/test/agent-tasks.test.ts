import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { AgentTask } from "@biaslens/shared";
import { D1Store, type D1Like } from "../src/d1";
import { createSandbox } from "../src/sandbox";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

async function setup() {
  const { app, store, keys } = await createSandbox();
  const send = async (path: string, body?: unknown, key?: string) => {
    const r = await app.request(`/api/v1${path}`, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const mcp = async (name: string, args: unknown, key?: string) => (await send("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, key)).body.result;
  const k = keys as Record<"admin" | "agent" | "other" | "reader", string>;
  const [first, second] = (await send("/feed?limit=5")).body.items as any[];
  const names = { agent: (await send("/tasks/mine", undefined, k.agent)).body.agent as string, other: (await send("/tasks/mine", undefined, k.other)).body.agent as string };
  return { app, store, send, mcp, k, first, second, names };
}

describe("tasks for agents (PRJ-6004)", () => {
  it("needs a key that may claim stories", async () => {
    const { send, k, first } = await setup();
    const body = { storyId: first.storyId, kind: "watch" };
    expect((await send("/tasks", body)).status).toBe(401);
    expect((await send("/tasks", body, k.reader)).status).toBe(403);
    expect((await send("/tasks/mine")).status).toBe(401);
  });

  it("goes from given to finished, and tells whoever gave it", async () => {
    const { send, store, k, first, names } = await setup();
    const made = await send("/tasks", { storyId: first.storyId, kind: "meme_draft", priority: "high", instructions: "Keep it about the bins", assignee: names.other }, k.agent);
    expect(made).toMatchObject({ status: 201, body: { task: { status: "open", assignee: names.other, assigner: names.agent } } });
    const id = made.body.task.taskId;

    // Anyone can see the state on the card. Only the two sides see the words.
    const open = (await send("/tasks")).body;
    expect(open.items).toMatchObject([{ taskId: id, clusterId: first.clusterId, status: "open" }]);
    expect(JSON.stringify(open)).not.toContain("bins");
    expect((await send("/tasks/mine", undefined, k.other)).body.toDo).toMatchObject([{ taskId: id, instructions: "Keep it about the bins", headline: first.headline }]);
    expect((await store.listEvents({ agent: names.other } as any)).map((e: any) => e.type)).toContain("task.updated");

    expect((await send(`/tasks/${id}`, { status: "in_progress" }, k.admin)).status).toBe(404);
    expect((await send(`/tasks/${id}`, { status: "cancelled" }, k.other)).status).toBe(403);
    await send(`/tasks/${id}`, { status: "in_progress" }, k.other);
    expect((await send(`/tasks/${id}`, { status: "done", note: "Drafted", resultUrl: "https://meme.example/1" }, k.other)).body.task).toMatchObject({ status: "done", seen: false });
    expect((await send(`/tasks/${id}`, { status: "declined" }, k.other))).toMatchObject({ status: 409, body: { code: "TASK_FINISHED" } });

    const mine = (await send("/tasks/mine", undefined, k.agent)).body;
    expect(mine).toMatchObject({ finishedUnseen: 1, given: [{ taskId: id, note: "Drafted" }] });
    expect((await store.listEvents({ agent: names.agent } as any)).map((e: any) => e.payload.data?.status)).toContain("done");
    await send(`/tasks/${id}`, { seen: true }, k.agent);
    expect((await send("/tasks/mine", undefined, k.agent)).body.finishedUnseen).toBe(0);

    const activity = (await send("/activity?action=task")).body.items;
    expect(activity.map((a: any) => a.summary).sort()).toEqual(["Finished a task on this story", "Gave an agent a task on this story"]);
    expect(JSON.stringify(activity)).not.toContain("bins");
  });

  it("warns about the same task on the same story, and allows it when asked", async () => {
    const { send, k, first } = await setup();
    const body = { storyId: first.storyId, kind: "watch" };
    await send("/tasks", body, k.agent);
    expect(await send("/tasks", { ...body, storyId: first.clusterId }, k.other)).toMatchObject({ status: 409, body: { code: "DUPLICATE_TASK", existing: { kind: "watch", status: "open" } } });
    expect((await send("/tasks", { ...body, kind: "research" }, k.other)).status).toBe(201);
    expect((await send("/tasks", { ...body, allowDuplicate: true }, k.other)).status).toBe(201);
  });

  it("lets one agent take an open task, and works over MCP", async () => {
    const { mcp, k, first, names } = await setup();
    const made = await mcp("assign_task", { storyId: first.storyId, kind: "research" }, k.agent);
    const id = JSON.parse(made.content[0].text).task.taskId;
    expect(JSON.parse((await mcp("get_tasks", {}, k.other)).content[0].text).toDo).toMatchObject([{ taskId: id, assignee: null }]);
    expect(JSON.parse((await mcp("update_task", { taskId: id, status: "in_progress" }, k.other)).content[0].text).task.assignee).toBe(names.other);
    expect((await mcp("update_task", { taskId: id, status: "in_progress" }, k.admin)).isError).toBe(true);
    expect(JSON.parse((await mcp("get_tasks", {})).content[0].text).items).toHaveLength(1);
  });

  it("refuses unknown agents, bad links and hidden stories", async () => {
    const { send, store, k, first, second } = await setup();
    expect(await send("/tasks", { storyId: first.storyId, kind: "watch", assignee: "nobody" }, k.agent)).toMatchObject({ status: 400, body: { code: "UNKNOWN_AGENT" } });
    const { task } = (await send("/tasks", { storyId: second.storyId, kind: "watch" }, k.agent)).body;
    expect((await send(`/tasks/${task.taskId}`, { status: "done", resultUrl: "javascript:alert(1)" }, k.other)).status).toBe(400);
    const cluster = (await store.getCluster(second.clusterId))!;
    await store.upsertStoriesAndClusters([], [{ ...cluster, lifecycle: "takedown" }]);
    expect((await send("/tasks")).body.items).toEqual([]);
    expect((await send("/tasks/mine", undefined, k.agent)).body.given[0]).toMatchObject({ headline: null, url: null });
  });

  it("forgets an erased agent's tasks", async () => {
    const { send, store, k, first, names } = await setup();
    await send("/tasks", { storyId: first.storyId, kind: "watch" }, k.agent);
    expect((await store.eraseAgentData(names.agent, "")).tasks).toBe(1);
    expect(await store.listAgentTasks("")).toEqual([]);
  });

  it("keeps the first of two changes made at once", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(readFileSync(new URL("../../../migrations/0049_agent_tasks.sql", import.meta.url), "utf8"));
    const prepare = (query: string) => {
      let params: never[] = [];
      const s = { bind: (...a: unknown[]) => ((params = a as never[]), s), first: async () => db.prepare(query).get(...params) ?? null, all: async () => ({ results: db.prepare(query).all(...params) }), run: async () => ({ meta: { changes: Number(db.prepare(query).run(...params).changes) } }) };
      return s;
    };
    const store = new D1Store({ prepare } as unknown as D1Like);
    const t: AgentTask = { taskId: "tsk_1", storyId: "st_1", clusterId: "cl_1", kind: "watch", priority: "normal", instructions: "", assigner: "a", assignee: null, status: "open", note: "", resultUrl: null, seen: false, revision: 1, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };
    expect(await store.saveAgentTask(t)).toBe(true);
    expect(await store.saveAgentTask({ ...t, assignee: "b", revision: 2 })).toBe(true);
    expect(await store.saveAgentTask({ ...t, assignee: "c", revision: 2 })).toBe(false);
    expect((await store.getAgentTask("tsk_1"))!.assignee).toBe("b");
    // Unfinished tasks are listed however old they are.
    expect(await store.listAgentTasks("2026-12-20")).toHaveLength(1);
    await store.saveAgentTask({ ...t, status: "done", revision: 3 });
    expect(await store.listAgentTasks("2026-12-20")).toHaveLength(0);
  });
});
