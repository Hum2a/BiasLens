import { expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

it("labels a headline that says more than its summary in the story and the evidence (PRJ-5675)", async () => {
  const box = await createSandbox();
  const { story, cluster } = (await box.req("GET", "/api/v1/stories?limit=1")).json.items[0];
  const stored = (await box.store.listStories()).find((s) => s.id === story.id)!;
  await box.store.upsertStoriesAndClusters([{ ...stored, title: "Council scraps free parking", excerpt: "The council could scrap free parking next month." }], []);
  const full = (await box.req("GET", `/api/v1/stories/${story.id}?mode=full`)).json;
  expect(full.headlineSupport).toMatchObject({ status: "goes_further", issues: [{ element: "scraps" }] });
  expect(full.labels.map((l: any) => l.id)).toContain("headline_goes_further");
  const evidence = (await box.req("GET", `/api/v1/clusters/${cluster.id}/evidence`)).json;
  expect(evidence.headlineSupport).toEqual(full.headlineSupport);
  const compact = (await box.req("GET", `/api/v1/stories/${story.id}`)).json;
  expect(compact.headlineSupport).toBeUndefined();
  expect(compact.labels.map((l: any) => l.id)).toContain("headline_goes_further");
});
