import { expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

it("returns agreed and disputed points in the full story and the evidence answer (PRJ-5645)", async () => {
  const box = await createSandbox();
  const { story, cluster } = (await box.req("GET", "/api/v1/stories?limit=1")).json.items[0];
  const full = (await box.req("GET", `/api/v1/stories/${story.id}?mode=full`)).json.consensus;
  const evidence = (await box.req("GET", `/api/v1/clusters/${cluster.id}/evidence`)).json.consensus;
  expect(full).toMatchObject({ version: "consensus-v1", agreed: expect.any(Array), disputed: expect.any(Array) });
  expect(evidence).toEqual(full);
  expect((await box.req("GET", `/api/v1/stories/${story.id}`)).json.consensus).toBeUndefined();
});
