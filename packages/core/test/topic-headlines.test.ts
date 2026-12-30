import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TOPIC_DEFINITIONS } from "@biaslens/shared";
import { OUTLET_SECTIONS, TOPIC_TERMS, classifyTopicsDetailed, sectionTopic } from "../src/index";

const { samples } = JSON.parse(readFileSync(new URL("../../../fixtures/evals/topic-headlines.json", import.meta.url), "utf8")) as { samples: { text: string; main: string[] }[] };
const main = (text: string, url?: string) => classifyTopicsDetailed(text, { section: url ? sectionTopic(url) : null }).labels[0]!.topic;

describe("Main topic of a headline (PRJ-6061)", () => {
  it("gives at least nine in ten written headlines the topic a reader would", () => {
    const wrong = samples.filter((s) => !s.main.includes(main(s.text))).map((s) => `${main(s.text)}: ${s.text}`);
    expect(wrong.length / samples.length, wrong.join("\n")).toBeLessThanOrEqual(0.1);
  });

  it("has words for every topic and points sections only at topics we have", () => {
    expect(Object.keys(TOPIC_TERMS).sort()).toEqual(Object.keys(TOPIC_DEFINITIONS).filter((t) => t !== "general").sort());
    for (const sections of Object.values(OUTLET_SECTIONS)) for (const t of Object.values(sections)) expect(TOPIC_DEFINITIONS[t], t).toBeTruthy();
  });

  it("uses the most exact section of a link, and only on the outlet's own site", () => {
    const at = (u: string) => sectionTopic(u)?.topic ?? null;
    expect(at("https://www.independent.co.uk/news/world/americas/us-politics/x-b1.html")).toBe("politics");
    expect(at("https://www.independent.co.uk/news/world/europe/x-b1.html")).toBe("world");
    expect(at("https://www.bbc.co.uk/sport/football/articles/abc")).toBe("sport");
    for (const u of ["https://www.bbc.co.uk/news/articles/abc", "https://notbbc.co.uk/sport/x", "https://www.standard.co.uk/news/london/x", "https://www.thehindu.com/constructor/x", "nonsense"]) expect(at(u), u).toBeNull();
  });

  it("lets a clear headline outrank a section that only names a place", () => {
    expect(main("Driver dies after car crash on harbour bridge", "https://www.theguardian.com/australia-news/2026/dec/30/a")).toBe("emergencies");
    expect(main("What happened next in the capital", "https://www.theguardian.com/us-news/2026/dec/30/b")).toBe("world");
  });

  it("does not add a second topic for one loose word", () => {
    expect(classifyTopicsDetailed("Striker scores hat-trick as fans in France celebrate Premier League win").labels.map((l) => l.topic)).toEqual(["sport"]);
    expect(classifyTopicsDetailed("Anime studio confirms sequel season after hit series finale").labels.map((l) => l.topic)).toEqual(["culture"]);
  });
});
