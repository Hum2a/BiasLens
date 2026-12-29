import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

describe("story list", () => {
  it("shows reservations without a lookup per story", async () => {
    const sandbox = await createSandbox();
    const list = () => sandbox.req("GET", "/api/v1/stories?limit=20", { key: sandbox.keys.agent });
    const id = (await list()).json.items[1].story.id;
    expect((await sandbox.req("POST", `/api/v1/stories/${id}/claim`, { key: sandbox.keys.agent, body: { intent: "meme" } })).status).toBeLessThan(300);

    let lookups = 0;
    const original = sandbox.store.getActiveClaimForStory.bind(sandbox.store);
    sandbox.store.getActiveClaimForStory = async (storyId) => { lookups++; return original(storyId); };
    const { items } = (await list()).json;
    expect(items.length).toBeGreaterThan(1);
    expect(lookups).toBe(0);
    expect(items.find((i: any) => i.story.id === id).claim).toMatchObject({ agent: "meme-agent" });
    expect(items.filter((i: any) => i.claim)).toHaveLength(1);
  });
});
