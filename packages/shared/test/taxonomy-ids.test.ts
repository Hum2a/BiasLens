import { describe, expect, it } from "vitest";
import { TAXONOMY_MERGES, TAXONOMY_TERMS, TOPIC_DEFINITIONS, TOPIC_SUBTOPICS, findTerm, hasTopic, idsUnder, topicCoverage } from "../src";

const id = (s: string) => findTerm("topic", s)?.id ?? null;

describe("taxonomy ids (PRJ-6061)", () => {
  it("covers every topic and subtopic once, and each has a parent that exists", () => {
    const ids = TAXONOMY_TERMS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [topic, subs] of Object.entries(TOPIC_SUBTOPICS)) for (const key of [topic, ...Object.keys(subs).map((s) => `${topic}.${s}`)]) expect(ids).toContain(`topic:${key}`);
    for (const t of TAXONOMY_TERMS) if (t.parentId) expect(ids).toContain(t.parentId);
    for (const topic of Object.keys(TOPIC_DEFINITIONS)) expect(Object.keys(TAXONOMY_TERMS.find((t) => t.id === `topic:${topic}`)!.names)).toEqual(["en", "cy", "fr", "es"]);
  });

  it("gives an alias to one term only", () => {
    const owners = new Map<string, string>();
    for (const t of TAXONOMY_TERMS) for (const a of t.aliases) {
      expect(owners.get(`${t.kind}:${a}`), a).toBeUndefined();
      owners.set(`${t.kind}:${a}`, t.id);
      expect(findTerm(t.kind, a)?.id, a).toBe(t.id);
    }
  });

  it("finds a term by id, key, name in any language, or other name", () => {
    for (const s of ["topic:sport.football", "sport.football", "Football", "soccer", " SOCCER "]) expect(id(s), s).toBe("topic:sport.football");
    expect([id("technology"), id("Santé"), id("sante"), id("Chwaraeon"), id("gaming"), id("cost of living")]).toEqual(["topic:tech", "topic:health", "topic:health", "topic:sport", "topic:culture.gaming", "topic:business.cost_of_living"]);
    expect(findTerm("region", "UK")?.id).toBe("region:GB");
    expect(findTerm("region", "France")?.id).toBe("region:FR");
    expect(findTerm("language", "Welsh")?.id).toBe("language:cy");
    for (const s of ["", "constructor", "__proto__", "topic:", "topic:nope"]) expect(id(s), s).toBeNull();
  });

  it("merges point at live terms and never loop", () => {
    for (const [from, to] of Object.entries(TAXONOMY_MERGES)) {
      expect(TAXONOMY_TERMS.some((t) => t.id === from), from).toBe(true);
      expect(TAXONOMY_MERGES[to], `${from} should point straight at the final term`).toBeUndefined();
      expect(id(from)).toBe(to);
    }
  });

  it("keeps every story when two terms are merged", () => {
    const stories = [
      { topics: ["culture"], labels: [{ topic: "culture", subtopics: ["gaming"] }] },
      { topics: ["tech"], labels: [{ topic: "tech", subtopics: ["platforms"] }] },
      { topics: ["sport"], labels: [{ topic: "sport", subtopics: ["football"] }] },
    ];
    const before = JSON.stringify(stories);
    const found = (wanted: string, merges = {}) => stories.filter((s) => hasTopic(s, wanted, merges)).length;
    const merged = { "topic:culture.gaming": "topic:tech.platforms" };
    expect([found("gaming"), found("tech.platforms")]).toEqual([1, 1]);
    expect([found("gaming", merged), found("tech.platforms", merged)]).toEqual([2, 2]);
    // The story is still in culture, because that is how it was filed.
    expect(found("culture", merged)).toBe(1);
    expect(found("tech", merged)).toBe(2);
    expect(JSON.stringify(stories)).toBe(before);
    expect(idsUnder("topic:culture", merged).has("topic:culture.gaming")).toBe(false);
  });

  it("finds health research filed under science", () => {
    const s = { topics: ["science"], labels: [{ topic: "science", subtopics: ["health_science"] }] };
    expect([hasTopic(s, "health"), hasTopic(s, "science"), hasTopic(s, "sport")]).toEqual([true, true, false]);
  });

  it("measures how many stories have no topic", () => {
    const c = topicCoverage([{ sourceId: "a", topics: ["general"] }, { sourceId: "a", topics: ["sport"] }, { sourceId: "b", topics: ["sport", "world"] }, { sourceId: "b", topics: [] }]);
    expect(c).toMatchObject({ stories: 4, unclassified: 2, unclassifiedRate: 0.5, bySource: [{ sourceId: "a", unclassifiedRate: 0.5 }, { sourceId: "b", unclassified: 1 }] });
    expect(c.byTopic[0]).toEqual({ id: "topic:sport", stories: 2 });
    expect(topicCoverage([]).unclassifiedRate).toBeNull();
  });
});
