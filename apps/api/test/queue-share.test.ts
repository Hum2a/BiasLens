import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

async function setup() {
  let nowMs = Date.parse("2026-12-28T12:00:00Z");
  const now = () => new Date(nowMs);
  const owner = await makeApiKeyRecord({ agent: "owner-agent", scopes: ["stories:read", "stories:claim"], key: "bl_live_owner_queue_secret_01" });
  const other = await makeApiKeyRecord({ agent: "other-agent", scopes: ["stories:read"], key: "bl_live_other_queue_secret_02" });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_queue_secret_03" });
  const keys = { owner: owner.plaintext!, other: other.plaintext!, admin: admin.plaintext! };
  const store = new MemoryStore({ apiKeys: [owner.record, other.record, admin.record] });
  const app = createApp({
    store,
    env: { RATE_LIMIT_DISABLED: "1" },
    now,
    apiKeys: [owner.record, other.record, admin.record],
    registry: undefined,
  });
  const req = async (method: string, p: string, o: { key?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (o.key) headers.Authorization = `Bearer ${o.key}`;
    let body: string | undefined;
    if (o.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(o.body);
    }
    const res = await app.request(p, { method, headers, body });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  };
  const advance = (ms: number) => {
    nowMs += ms;
  };
  return { req, keys, store, advance };
}

const board = {
  cl_a: { clusterId: "cl_a", column: "candidate", assignee: "unassigned", title: "Cat mayor story", sourceName: "BBC News", memeability: 80, risk: 20, note: "contrast angle" },
  cl_b: { clusterId: "cl_b", column: "drafting", assignee: "agent", title: "Budget row", sourceName: "The Guardian", memeability: 60, risk: 65 },
};

describe("Queue sharing and agent handoff view (PRJ-5996)", () => {
  it("refuses to overwrite a card someone else changed, and returns their version (PRJ-6031)", async () => {
    const { req, keys, advance } = await setup();
    const share = await req("POST", "/api/v1/queues/share", { key: keys.owner, body: { title: "Shared", permission: "assignable", board, expiresInHours: 4 } });
    expect(share.status).toBe(201);
    const url = `/api/v1/queues/share/${share.json.token}`;
    const opened = (await req("GET", url)).json.board.cl_a.updatedAt;
    advance(60_000);
    expect((await req("POST", `${url}/complete`, { body: { clusterId: "cl_a", status: "drafting", expectedUpdatedAt: opened } })).status).toBe(200);
    const late = await req("POST", `${url}/complete`, { body: { clusterId: "cl_a", status: "dropped", dropReason: "Too sad", expectedUpdatedAt: opened } });
    expect([late.status, late.json.code, late.json.current.column]).toEqual([409, "CARD_CHANGED", "drafting"]);
    const again = await req("POST", `${url}/complete`, { body: { clusterId: "cl_a", status: "dropped", dropReason: "Too sad", expectedUpdatedAt: late.json.current.updatedAt } });
    expect([again.status, (await req("GET", url)).json.board.cl_a.column]).toEqual([200, "dropped"]);
  });

  it("creates read-only links, blocks completion with 403, labels permissions, and allows revoke", async () => {
    const { req, keys } = await setup();
    expect((await req("POST", "/api/v1/queues/share", { body: { title: "x", board } })).status).toBe(401);
    const bad = await req("POST", "/api/v1/queues/share", { key: keys.owner, body: { title: "", board } });
    expect(bad.status).toBe(400);

    const created = await req("POST", "/api/v1/queues/share", { key: keys.owner, body: { title: "Read only handoff", permission: "read_only", instructions: "View only please", board, expiresInHours: 4 } });
    expect(created.status).toBe(201);
    expect(created.json.shareId).toMatch(/^qs_/);
    expect(created.json.token).toMatch(/^qsh_/);
    expect(created.json.permission).toBe("read_only");
    expect(created.json.permissionsLabel).toContain("Read-only");
    expect(created.json.url).toContain("/?queue=qsh_");
    expect(created.json.expiresAt).toBe("2026-12-28T16:00:00.000Z");

    // Public view works without auth; permissions labelled; packet + instructions present; no owner secret leaked
    const pub = await req("GET", `/api/v1/queues/share/${created.json.token}`);
    expect(pub.status).toBe(200);
    expect(pub.json.title).toBe("Read only handoff");
    expect(pub.json.permission).toBe("read_only");
    expect(pub.json.permissionsLabel).toContain("Read-only");
    expect(pub.json.allowedActions).toEqual([]);
    expect(pub.json.instructions).toBe("View only please");
    expect(pub.json.board.cl_a.title).toBe("Cat mayor story");
    expect(pub.json.status).toBe("active");
    expect(pub.json.completionCount).toBe(0);
    expect(pub.text).not.toContain(keys.owner);
    expect(pub.text).not.toContain("owner-agent");

    // Read-only link cannot complete
    const blocked = await req("POST", `/api/v1/queues/share/${created.json.token}/complete`, { body: { clusterId: "cl_a", status: "posted", postedUrl: "https://meme.humza.website/p/1" } });
    expect(blocked.status).toBe(403);
    expect(blocked.json.code).toBe("SHARE_READ_ONLY");
    const afterBlocked = await req("GET", `/api/v1/queues/share/${created.json.token}`);
    expect(afterBlocked.json.board.cl_a.column).toBe("candidate");

    // Owner list includes token + url; other agent cannot see/revoke (404)
    const list = await req("GET", "/api/v1/queues/shares", { key: keys.owner });
    expect(list.status).toBe(200);
    expect(list.json.count).toBe(1);
    expect(list.json.items[0].shareId).toBe(created.json.shareId);
    expect(list.json.items[0].url).toContain(created.json.token);
    expect(list.json.items[0].permission).toBe("read_only");
    expect((await req("GET", "/api/v1/queues/shares", { key: keys.other })).json.count).toBe(0);
    expect((await req("GET", `/api/v1/queues/shares/${created.json.shareId}`, { key: keys.other })).status).toBe(404);
    expect((await req("POST", `/api/v1/queues/shares/${created.json.shareId}/revoke`, { key: keys.other, body: {} })).status).toBe(404);

    // Revoke stops the link immediately (GET + completion return 410 QUEUE_SHARE_REVOKED)
    const revoked = await req("POST", `/api/v1/queues/shares/${created.json.shareId}/revoke`, { key: keys.owner, body: {} });
    expect(revoked.status).toBe(200);
    expect(revoked.json.status).toBe("revoked");
    expect(revoked.json.revokedAt).toBe("2026-12-28T12:00:00.000Z");
    const gone = await req("GET", `/api/v1/queues/share/${created.json.token}`);
    expect(gone.status).toBe(410);
    expect(gone.json.code).toBe("QUEUE_SHARE_REVOKED");
    const goneComplete = await req("POST", `/api/v1/queues/share/${created.json.token}/complete`, { body: { clusterId: "cl_a", status: "drafting" } });
    expect(goneComplete.status).toBe(410);
    expect(goneComplete.json.code).toBe("QUEUE_SHARE_REVOKED");
    const events = await req("GET", `/api/v1/queues/shares/${created.json.shareId}`, { key: keys.owner });
    expect(events.json.events.map((e: any) => e.type)).toEqual(["created", "revoked"]);
  });

  it("assignable links receive validated agent completions that update the owner board with live event state", async () => {
    const { req, keys, advance } = await setup();
    const created = await req("POST", "/api/v1/queues/share", { key: keys.owner, body: { title: "Assignable handoff", permission: "assignable", instructions: "Mark posted with link", board } });
    expect(created.status).toBe(201);
    const token = created.json.token;
    const pub = await req("GET", `/api/v1/queues/share/${token}`);
    expect(pub.json.permissionsLabel).toContain("Assignable");
    expect(pub.json.allowedActions).toEqual(["complete"]);

    // Validation: unknown card, posted without URL, dropped without reason
    expect((await req("POST", `/api/v1/queues/share/${token}/complete`, { body: { clusterId: "cl_missing", status: "drafting" } })).status).toBe(404);
    const noUrl = await req("POST", `/api/v1/queues/share/${token}/complete`, { body: { clusterId: "cl_a", status: "posted" } });
    expect(noUrl.status).toBe(400);
    expect(noUrl.text).toContain("postedUrl");
    const badUrl = await req("POST", `/api/v1/queues/share/${token}/complete`, { body: { clusterId: "cl_a", status: "posted", postedUrl: "javascript:alert(1)" } });
    expect(badUrl.status).toBe(400);
    const noReason = await req("POST", `/api/v1/queues/share/${token}/complete`, { body: { clusterId: "cl_b", status: "dropped" } });
    expect(noReason.status).toBe(400);
    expect(noReason.text).toContain("dropReason");

    // Drafting completion updates card + assignee + event
    advance(1000);
    const drafting = await req("POST", `/api/v1/queues/share/${token}/complete`, { body: { clusterId: "cl_a", status: "drafting", assignee: "agent", actorName: "agent-2", note: "picked contrast angle" } });
    expect(drafting.status).toBe(200);
    expect(drafting.json.board.cl_a.column).toBe("drafting");
    expect(drafting.json.board.cl_a.assignee).toBe("agent");
    expect(drafting.json.lastCompletionAt).toBe("2026-12-28T12:00:01.000Z");
    expect(drafting.json.event.type).toBe("completion");
    expect(drafting.json.event.actor).toBe("agent-2");
    expect(drafting.json.event.payload).toMatchObject({ status: "drafting", note: "picked contrast angle", assignee: "agent" });

    // Posted completion requires + stores valid link, clears dropReason
    advance(2000);
    const posted = await req("POST", `/api/v1/queues/share/${token}/complete`, { body: { clusterId: "cl_a", status: "posted", postedUrl: "https://meme.humza.website/p/42", actorName: "agent-2" } });
    expect(posted.status).toBe(200);
    expect(posted.json.board.cl_a).toMatchObject({ column: "posted", postedUrl: "https://meme.humza.website/p/42", dropReason: null });
    expect(posted.json.completionCount).toBe(2);
    expect(posted.json.events.filter((e: any) => e.type === "completion").map((e: any) => e.payload.status)).toEqual(["drafting", "posted"]);

    // Dropped completion stores reason
    const dropped = await req("POST", `/api/v1/queues/share/${token}/complete`, { body: { clusterId: "cl_b", status: "dropped", dropReason: "stale", actorName: "agent-3" } });
    expect(dropped.status).toBe(200);
    expect(dropped.json.board.cl_b).toMatchObject({ column: "dropped", dropReason: "stale" });
    expect(dropped.json.completionCount).toBe(3);

    // Owner handoff view shows the same live board + event log for syncing
    const ownerView = await req("GET", `/api/v1/queues/shares/${created.json.shareId}`, { key: keys.owner });
    expect(ownerView.status).toBe(200);
    expect(ownerView.json.board.cl_a.column).toBe("posted");
    expect(ownerView.json.board.cl_a.postedUrl).toBe("https://meme.humza.website/p/42");
    expect(ownerView.json.board.cl_b.column).toBe("dropped");
    expect(ownerView.json.board.cl_b.dropReason).toBe("stale");
    expect(ownerView.json.events.filter((e: any) => e.type === "completion").length).toBe(3);
    expect(ownerView.json.lastCompletionAt).toBe("2026-12-28T12:00:03.000Z");
    expect(ownerView.json.permissionsLabel).toContain("Assignable");

    // Public poll reflects latest completion state
    const latest = await req("GET", `/api/v1/queues/share/${token}`);
    expect(latest.json.board.cl_a.column).toBe("posted");
    expect(latest.json.completionCount).toBe(3);
  });

  it("expired links stop working with 410 QUEUE_SHARE_EXPIRED", async () => {
    const { req, keys, advance } = await setup();
    const created = await req("POST", "/api/v1/queues/share", { key: keys.owner, body: { title: "Short lived", permission: "assignable", board, expiresInHours: 1 } });
    expect(created.status).toBe(201);
    advance(3_600_001);
    const expired = await req("GET", `/api/v1/queues/share/${created.json.token}`);
    expect(expired.status).toBe(410);
    expect(expired.json.code).toBe("QUEUE_SHARE_EXPIRED");
    const complete = await req("POST", `/api/v1/queues/share/${created.json.token}/complete`, { body: { clusterId: "cl_a", status: "drafting" } });
    expect(complete.status).toBe(410);
    // owner still sees it as expired
    const owner = await req("GET", `/api/v1/queues/shares/${created.json.shareId}`, { key: keys.owner });
    expect(owner.json.status).toBe("expired");
  });
});
