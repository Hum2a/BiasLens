import { describe, expect, it } from "vitest";
import { SOURCE_REGISTRY_SEED, TOPIC_DEFINITIONS } from "@biaslens/shared";
import { GUARDIAN_SECTIONS, classifyTopicsDetailed, sectionTopic, runPipeline } from "../src/index";

const { publishers, feeds } = SOURCE_REGISTRY_SEED;
const topics = (path: string, title: string, categories: string[] = [], excerpt = "") => {
  const feed = feeds.find((f) => f.id === "guardian-world-rss")!;
  const item = { title, excerpt, categories, url: `https://www.theguardian.com/${path}`, guid: path, publishedAt: "2026-12-28T11:00:00Z", author: null };
  return runPipeline([{ feed, publisher: publishers.find((p) => p.id === feed.sourceId)!, item }] as never, { now: new Date("2026-12-28T12:30:00Z"), publishers, feeds }).stories[0]!.topics;
};

describe("Guardian sections (PRJ-5520)", () => {
  it("maps only to topics we have", () => {
    for (const t of Object.values(GUARDIAN_SECTIONS)) if (t) expect(TOPIC_DEFINITIONS[t], t).toBeTruthy();
  });

  it("leads with the section, whatever words the headline happens to use", () => {
    expect(topics("science/2026/dec/28/a", "Experts warn against buying weight-loss drugs", ["Science", "UK news"])[0]).toBe("science");
    expect(topics("film/2026/dec/28/b", "Scene cut after protests in India", ["India", "Film"])[0]).toBe("culture");
  });

  it("does not call UK news world news", () => {
    expect(topics("uk-news/2026/dec/28/c", "Andy Burnham delivers message to the country", ["UK news", "Politics"])).toEqual(["politics"]);
  });

  it("ignores adverts and empty tags", () => {
    expect(topics("australia-news/2026/dec/28/d", "Driver dies after car erupts in flames", ["Australia news"], "Get our breaking news email , free app or daily news podcast Two people died.")).toEqual(["emergencies", "world"]);
    expect(classifyTopicsDetailed("New smartphone app released").labels[0]!.topic).toBe("tech");
  });

  it("leaves other sites and unknown sections alone", () => {
    for (const u of ["https://www.bbc.co.uk/news/articles/x", "https://eviltheguardian.com/science/x", "https://www.theguardian.com/uk-news/x", "https://www.theguardian.com/constructor/x", "nonsense"]) expect(sectionTopic(u), u).toBeNull();
  });
});
