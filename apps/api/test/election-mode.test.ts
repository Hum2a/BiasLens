import { describe, expect, it } from "vitest";
import { createSandbox, SANDBOX_DEMO_KEYS } from "../src/sandbox";

const NOW = Date.parse("2026-12-28T12:30:00.000Z");
const WINDOW = { name: "Test election", endsAt: "2027-01-10T00:00:00.000Z" };

async function setup() {
  let clock = NOW;
  const { app, store } = await createSandbox({ now: () => new Date(clock) });
  const call = async (method: string, path: string, body?: unknown, key: string | null = SANDBOX_DEMO_KEYS.admin) => {
    const res = await app.request(path, { method, headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const feed = async () => (await call("GET", "/api/v1/feed", undefined, null)).body;
  // Turn the top story into a false voting claim.
  const top = (await feed()).items[0];
  const story = (await store.listStories()).find((s) => s.id === top.storyId)!;
  const plant = () => store.upsertStoriesAndClusters([{ ...story, title: "Polling day moved to Friday, viral post claims" }], []);
  return { call, feed, plant, clusterId: top.clusterId as string, storyId: top.storyId as string, advance: (minutes: number) => (clock += minutes * 60_000) };
}

describe("election mode (PRJ-6185)", () => {
  it("drill: a false voting claim is labelled at once, reviewed first, never memed, and removed within the hour", async () => {
    const { call, feed, plant, clusterId, storyId, advance } = await setup();
    await plant();
    expect((await call("POST", "/api/v1/admin/election-mode", WINDOW)).body.active).toBe(true);

    const live = await feed();
    expect(live.election.officialLinks.length).toBeGreaterThan(0);
    expect(live.items.find((i: any) => i.clusterId === clusterId).electionNotice.topic).toBe("voting_info");

    const queue = (await call("GET", "/api/v1/admin/review")).body.flaggedClusters;
    expect(queue[0].clusterId).toBe(clusterId);
    expect(queue[0].sla.targetMinutes).toBeLessThanOrEqual(30);

    const brief = await call("GET", `/api/v1/stories/${storyId}/brief`, undefined, SANDBOX_DEMO_KEYS.agent);
    expect([brief.status, brief.body.code]).toEqual([422, "ELECTION_FREEZE"]);
    const handoff = await call("POST", "/api/v1/handoff", { storyId }, SANDBOX_DEMO_KEYS.agent);
    expect([handoff.status, handoff.body.code]).toEqual([422, "ELECTION_FREEZE"]);
    for (const preset of ["balanced", "meme-hunt", "safe-viral"]) {
      const pick = await call("POST", "/api/v1/pick", { preset, allowRisky: true }, SANDBOX_DEMO_KEYS.agent);
      expect(pick.body.story?.id, preset).not.toBe(storyId);
    }

    advance(25);
    const removed = await call("POST", `/api/v1/admin/review/${clusterId}`, { action: "quarantine", reason: "False polling date" });
    expect(removed.status).toBe(200);
    expect((await feed()).items.map((i: any) => i.clusterId)).not.toContain(clusterId);
  });

  it("changes nothing while it is off, and ends by itself", async () => {
    const { call, feed, plant, clusterId, storyId, advance } = await setup();
    await plant();
    const quiet = await feed();
    expect(quiet.election).toBeUndefined();
    expect(quiet.items.find((i: any) => i.clusterId === clusterId)).not.toHaveProperty("electionNotice");
    expect((await call("GET", `/api/v1/stories/${storyId}/brief`, undefined, SANDBOX_DEMO_KEYS.agent)).status).toBe(200);

    await call("POST", "/api/v1/admin/election-mode", { ...WINDOW, endsAt: "2026-12-28T13:00:00.000Z" });
    expect((await call("GET", "/api/v1/election-mode", undefined, null)).body.active).toBe(true);
    advance(31);
    expect((await call("GET", "/api/v1/election-mode", undefined, null)).body.active).toBe(false);
  });

  it("can be switched off early, needs an admin, and rejects bad settings", async () => {
    const { call } = await setup();
    const path = "/api/v1/admin/election-mode";
    expect((await call("POST", path, WINDOW, SANDBOX_DEMO_KEYS.agent)).status).toBe(403);
    for (const bad of [{ name: "No end" }, { ...WINDOW, endsAt: "2026-01-01T00:00:00Z" }, { ...WINDOW, endsAt: "2028-01-01T00:00:00Z" }, { ...WINDOW, officialLinks: [{ label: "x", url: "javascript:alert(1)" }] }, { ...WINDOW, officialLinks: [] }, { endsAt: WINDOW.endsAt }]) {
      expect((await call("POST", path, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    await call("POST", path, WINDOW);
    expect((await call("POST", path, { enabled: false })).body.active).toBe(false);
  });
});
