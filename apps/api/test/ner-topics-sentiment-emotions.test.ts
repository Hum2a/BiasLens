import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  StorySchema,
  TOPIC_DEFINITIONS,
  TOPIC_SUBTOPICS,
  TOPIC_TAXONOMY,
  TOPIC_TAXONOMY_VERSION,
  type Feed,
  type FeedItem,
  type Publisher,
} from "@biaslens/shared";
import {
  classifyTopics,
  classifyTopicsDetailed,
  computeEmotions,
  computeSentimentDivergence,
  extractNamedEntities,
  normalizeArticle,
  runPipeline,
  scoreStory,
} from "@biaslens/core";
import { parseFeedXml } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixtureJson = (p: string) => JSON.parse(readFileSync(path.join(root, "fixtures", p), "utf8"));
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;

function fixturePipeline() {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

async function harness(store: MemoryStore) {
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW });
  const req = async (method: string, p: string) => {
    const res = await app.request(p, { method });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  };
  return { req };
}

describe("Named entity extraction for people, organisations and places (PRJ-5688)", () => {
  it("meets the NER F1 bar on labelled headlines and every span matches source text", () => {
    const data = fixtureJson("evals/ner-eval.json") as {
      samples: { id: string; headline: string; excerpt: string | null; gold: { name: string; type: string; field: "headline" | "excerpt"; text: string }[] }[];
    };
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const s of data.samples) {
      const res = extractNamedEntities(s.headline, s.excerpt);
      expect(res.version).toBe("ner-v1");
      const fields: Record<string, string> = { headline: s.headline, excerpt: s.excerpt ?? "" };
      const pred = new Set<string>();
      for (const e of res.entities) {
        expect(["person", "org", "place", "other"]).toContain(e.type);
        expect(e.confidence).toBeGreaterThanOrEqual(0.5);
        expect(e.confidence).toBeLessThanOrEqual(1);
        expect(e.mentions.length).toBeGreaterThan(0);
        for (const m of e.mentions) {
          expect(m.start).toBeGreaterThanOrEqual(0);
          expect(m.end).toBeGreaterThan(m.start);
          expect(fields[m.field].slice(m.start, m.end)).toBe(m.text); // span verifies against source text
          pred.add(`${m.field}:${m.start}:${m.end}:${e.type}`);
        }
      }
      const gold = new Set<string>();
      for (const g of s.gold) {
        const idx = fields[g.field].indexOf(g.text);
        expect(idx, `${s.id} gold text ${g.text}`).toBeGreaterThanOrEqual(0);
        gold.add(`${g.field}:${idx}:${idx + g.text.length}:${g.type}`);
      }
      for (const p of pred) {
        if (gold.has(p)) tp++;
        else fp++;
      }
      for (const g of gold) if (!pred.has(g)) fn++;
    }
    const precision = tp / Math.max(1, tp + fp);
    const recall = tp / Math.max(1, tp + fn);
    const f1 = (2 * precision * recall) / Math.max(1e-9, precision + recall);
    expect({ tp, fp, fn, precision, recall, f1 }).toMatchObject({ fp: 0, fn: 0 });
    expect(precision).toBeGreaterThanOrEqual(0.8);
    expect(recall).toBeGreaterThanOrEqual(0.8);
    expect(f1).toBeGreaterThanOrEqual(0.8);
  });

  it("normalises entities with spans into stories and exposes them in dossier, feed and brief", async () => {
    const story = normalizeArticle(
      {
        item: { title: "Prime Minister Keir Starmer meets NHS leaders in London", url: "https://www.bbc.co.uk/news/ner", excerpt: "The BBC reports the talks covered hospital waiting lists.", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: "ner-api-1", author: "Staff", categories: [], language: "en" },
        feed: bbcFeed,
        publisher: bbcPub,
      },
      { now: NOW },
    )!;
    expect(StorySchema.safeParse(story).success).toBe(true);
    const types = story.entities!.map((e) => `${e.name}:${e.type}`);
    expect(types).toEqual(expect.arrayContaining(["NHS:org", "London:place", "BBC:org"]));
    expect(story.entities!.some((e) => e.type === "person" && e.name.includes("Keir Starmer"))).toBe(true);
    const cluster = {
      id: "cl_ner1",
      representativeHeadline: story.title,
      representativeArticleId: story.id,
      articleIds: [story.id],
      sourceIds: [story.sourceId],
      firstSeenAt: NOW.toISOString(),
      lastSeenAt: NOW.toISOString(),
      topics: story.topics,
      bias: { median: 0, min: 0, max: 0, spread: 0, bySource: {} },
      scores: { virality: 40, memeability: 40, freshness: 80, risk: 5, diversity: 20 },
      lifecycle: "settled" as const,
      confidence: 0.8,
      summary: `BBC News report: ${story.title}`,
      topicCounts: [{ topic: "politics", count: 1 }],
    };
    story.clusterId = cluster.id;
    const store = new MemoryStore({ stories: [story], clusters: [cluster], apiKeys: [] });
    const { req } = await harness(store);
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.entities.length).toBeGreaterThan(0);
    expect(doss.json.story.entities.find((e: any) => e.name === "NHS").type).toBe("org");
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].entities.length).toBeGreaterThan(0);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt`);
    expect(Array.isArray(brief.json.brief.entities)).toBe(true);
    expect(brief.json.brief.entities.length).toBeGreaterThan(0);
  });
});

describe("Topic taxonomy and multi-label topic classification (PRJ-5686, PRJ-5687)", () => {
  it("publishes taxonomy v1 definitions/examples/versioning and covers every top-level label", () => {
    expect(TOPIC_TAXONOMY_VERSION).toBe("taxonomy-v1");
    const doc = readFileSync(path.join(root, "docs/architecture/TAXONOMY.md"), "utf8");
    expect(doc).toContain("taxonomy-v1");
    expect(doc).toContain("backfill");
    expect(doc).toContain("version bump");
    for (const label of Object.keys(TOPIC_TAXONOMY)) {
      const def = TOPIC_DEFINITIONS[label];
      expect(def, label).toBeTruthy();
      expect(def.description.length).toBeGreaterThan(20);
      expect(def.examples.length).toBeGreaterThanOrEqual(2);
      expect(doc).toContain(`\`${label}\``);
      expect(TOPIC_SUBTOPICS[label]).toBeTruthy();
    }
    expect(Object.keys(TOPIC_DEFINITIONS).sort()).toEqual([...Object.keys(TOPIC_TAXONOMY), "general"].sort());
  });

  it("meets per-label F1 floors on the labelled multi-label fixture", () => {
    const data = fixtureJson("evals/topic-eval.json") as { samples: { id: string; text: string; expected: string[] }[] };
    const labelsSeen = new Set<string>();
    for (const s of data.samples) for (const l of s.expected) labelsSeen.add(l);
    const stats: Record<string, { tp: number; fp: number; fn: number }> = Object.fromEntries([...labelsSeen].map((l) => [l, { tp: 0, fp: 0, fn: 0 }]));
    for (const s of data.samples) {
      const res = classifyTopicsDetailed(s.text, { max: 4 });
      expect(res.version).toBe("topics-v1");
      expect(res.taxonomyVersion).toBe("taxonomy-v1");
      for (const l of res.labels) {
        expect(l.confidence).toBeGreaterThanOrEqual(0.3);
        expect(l.confidence).toBeLessThanOrEqual(0.95);
        expect(l.score).toBeGreaterThanOrEqual(0);
      }
      const pred = new Set(res.labels.map((l) => l.topic).filter((t) => t !== "general"));
      const exp = new Set(s.expected);
      for (const l of labelsSeen) {
        if (pred.has(l) && exp.has(l)) stats[l].tp++;
        else if (pred.has(l)) stats[l].fp++;
        else if (exp.has(l)) stats[l].fn++;
      }
    }
    for (const [label, st] of Object.entries(stats)) {
      const p = st.tp / Math.max(1, st.tp + st.fp);
      const r = st.tp / Math.max(1, st.tp + st.fn);
      const f1 = (2 * p * r) / Math.max(1e-9, p + r);
      expect(f1, `${label} F1 (tp=${st.tp} fp=${st.fp} fn=${st.fn})`).toBeGreaterThanOrEqual(0.75);
    }
    // Output remains ordered/deterministic and wrapper still returns a topic list
    expect(classifyTopics("Chancellor unveils budget with tax cuts")).toEqual(["politics", "business"]);
    expect(classifyTopicsDetailed("nothing matches here zzz").labels[0]).toMatchObject({ topic: "general", confidence: 0.3 });
  });

  it("aggregates member labels with counts at cluster level and exposes the bundle", async () => {
    const pipeline = fixturePipeline();
    for (const c of pipeline.clusters) {
      expect(Array.isArray(c.topicCounts)).toBe(true);
      const total = c.topicCounts!.reduce((n, t) => n + t.count, 0);
      expect(total).toBeGreaterThan(0);
      expect(total).toBeLessThanOrEqual(c.articleIds.length * 2);
    }
    for (const s of pipeline.stories) {
      expect(s.topicLabels).toBeTruthy();
      expect(s.topicLabels!.version).toBe("topics-v1");
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.topicLabels.labels.length).toBeGreaterThan(0);
    expect(Array.isArray(doss.json.cluster.topicCounts)).toBe(true);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].topicLabels).toBeTruthy();
    expect(Array.isArray(feed.json.items[0].topicCounts)).toBe(true);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt`);
    expect(brief.json.brief.topicLabels.version).toBe("topics-v1");
    expect(Array.isArray(brief.json.brief.topicCounts)).toBe(true);
    // explicit cluster aggregation test: 2 member stories sharing politics
    const c = pipeline.clusters.find((cl) => cl.articleIds.length >= 2);
    if (c) {
      const expecting = new Map<string, number>();
      for (const id of c.articleIds) {
        const s = pipeline.stories.find((x) => x.id === id)!;
        for (const t of new Set(s.topicLabels!.labels.map((l) => l.topic))) {
          expecting.set(t, (expecting.get(t) ?? 0) + 1);
        }
      }
      for (const tc of c.topicCounts!) expect(tc.count).toBe(expecting.get(tc.topic));
    }
  });
});

describe("Headline versus body sentiment divergence (PRJ-5680)", () => {
  it("scores headline and excerpt separately and flags divergence fixtures correctly", () => {
    const data = fixtureJson("evals/sentiment-divergence.json") as {
      cases: { id: string; title: string; excerpt: string | null; expected: { flagged: boolean; direction: string } }[];
    };
    let correct = 0;
    for (const c of data.cases) {
      const res = computeSentimentDivergence(c.title, c.excerpt);
      expect(res.version).toBe("sentiment-divergence-v1");
      expect(typeof res.headline.score).toBe("number");
      expect(typeof res.body.score).toBe("number");
      expect(res.headline.intensity).toBeGreaterThanOrEqual(0);
      expect(res.body.intensity).toBeGreaterThanOrEqual(0);
      expect(res.caveat).toContain("metadata-only");
      expect(res.direction).toBe(c.expected.direction);
      expect(res.flagged, c.id).toBe(c.expected.flagged);
      if (c.expected.flagged) expect(res.divergence).toBeGreaterThanOrEqual(35);
      if (res.direction === "unknown") expect(c.excerpt).toBeNull();
      correct++;
    }
    expect(correct / data.cases.length).toBeGreaterThanOrEqual(0.875);
    // explicit fixture: angry headline + neutral body flagged
    const angry = computeSentimentDivergence("Furious MPs blast disastrous budget shambles", "The chancellor published the budget document on Tuesday.");
    expect(angry.headline.label).toBe("negative");
    expect(angry.body.label).toBe("neutral");
    expect(angry.flagged).toBe(true);
    expect(angry.direction).toBe("headline_more_negative");
  });

  it("attaches sentiment divergence to normalised stories, feed items and briefs", async () => {
    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      expect(s.sentiment).toBeTruthy();
      expect(s.sentiment!.version).toBe("sentiment-divergence-v1");
      expect(StorySchema.safeParse(s).success).toBe(true);
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.json.story.sentiment.headline).toBeTruthy();
    expect(doss.json.story.sentiment.body).toBeTruthy();
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.json.items[0].sentiment.version).toBe("sentiment-divergence-v1");
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt`);
    expect(brief.json.brief.sentiment.divergence).toBeGreaterThanOrEqual(0);
    expect(brief.json.sentiment.version).toBe("sentiment-divergence-v1");
  });
});

describe("Separating event emotional charge from framing charge (PRJ-5752)", () => {
  it("reports detector precision/recall on the calibration fixture and subscales on every headline", () => {
    const data = fixtureJson("evals/emotion-framing.json") as {
      cases: { id: string; title: string; excerpt: string; framing: boolean; event: boolean }[];
    };
    let fTp = 0, fFp = 0, fFn = 0, eTp = 0, eFp = 0, eFn = 0;
    for (const c of data.cases) {
      const p = computeEmotions(c.title, c.excerpt);
      expect(typeof p.eventCharge).toBe("number");
      expect(typeof p.framingCharge).toBe("number");
      expect(typeof p.framingAmplification).toBe("number");
      expect(p.eventVsFraming?.version).toBe("emotions-framing-v1");
      for (const v of [p.eventCharge, p.framingCharge]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(100);
      }
      const predFraming = (p.framingCharge ?? 0) >= 30;
      const predEvent = (p.eventCharge ?? 0) >= 20;
      if (predFraming && c.framing) fTp++;
      else if (predFraming) fFp++;
      else if (c.framing) fFn++;
      if (predEvent && c.event) eTp++;
      else if (predEvent) eFp++;
      else if (c.event) eFn++;
    }
    const pr = (tp: number, fp: number, fn: number) => {
      const precision = tp / Math.max(1, tp + fp);
      const recall = tp / Math.max(1, tp + fn);
      return { precision, recall, f1: (2 * precision * recall) / Math.max(1e-9, precision + recall) };
    };
    const framing = pr(fTp, fFp, fFn);
    const event = pr(eTp, eFp, eFn);
    expect(framing.precision, JSON.stringify(framing)).toBeGreaterThanOrEqual(0.85);
    expect(framing.recall).toBeGreaterThanOrEqual(0.85);
    expect(event.precision, JSON.stringify(event)).toBeGreaterThanOrEqual(0.85);
    expect(event.recall).toBeGreaterThanOrEqual(0.85);
    // High-framing/low-event case has positive amplification
    const hype = computeEmotions("Shocking moment as furious crowd erupts in outrage", "Watch what really happened next.");
    expect(hype.framingCharge!).toBeGreaterThan(hype.eventCharge!);
    expect(hype.framingAmplification!).toBeGreaterThan(0);
  });

  it("caps event/framing subscales under factual uncertainty and exposes subscales through scoring", () => {
    const strong = "Outrage fury scandal: shocking disgraceful betrayal by furious whistleblowers";
    const body = "You won't believe what really happened next as chaos and disaster killed three.";
    const normal = computeEmotions(strong, body, { factualUncertaintyHigh: false });
    expect(normal.framingCharge!).toBeGreaterThan(50);
    expect(normal.eventVsFraming!.cappedForUncertainty).toBe(false);
    const capped = computeEmotions(strong, body, { factualUncertaintyHigh: true });
    expect(capped.eventVsFraming!.cappedForUncertainty).toBe(true);
    expect(capped.framingCharge!).toBeLessThanOrEqual(50);
    expect(capped.eventCharge!).toBeLessThanOrEqual(50);
    expect(capped.eventVsFraming!.framing.exaggeration).toBeLessThanOrEqual(50);
    expect(capped.eventVsFraming!.framing.curiosityGap).toBeLessThanOrEqual(50);
    expect(capped.eventVsFraming!.framing.moralEmotional).toBeLessThanOrEqual(50);
    // Scoring wires the subscales and caps on uncertainty flags (alleged/accused -> defamation_legal)
    const now = new Date("2026-12-28T12:30:00Z");
    const plain = scoreStory({ title: strong, excerpt: body, sourceId: "bbc-news", publishedAt: "2026-12-28T11:00:00Z", fetchedAt: "2026-12-28T12:00:00Z", topics: ["politics"], language: "en" }, now);
    expect(plain.emotions!.framingCharge).toBeGreaterThan(50);
    expect(plain.emotions!.eventCharge).toBeGreaterThanOrEqual(0);
    const uncertain = scoreStory({ title: `Alleged ${strong}`, excerpt: body, sourceId: "bbc-news", publishedAt: "2026-12-28T11:00:00Z", fetchedAt: "2026-12-28T12:00:00Z", topics: ["politics"], language: "en" }, now);
    expect(uncertain.emotions!.cappedForUncertainty).toBe(true);
    expect(uncertain.emotions!.framingCharge).toBeLessThanOrEqual(50);
    expect(uncertain.emotions!.eventVsFraming!.cappedForUncertainty).toBe(true);
    const fresh = normalizeArticle(
      { item: { title: strong, excerpt: body, url: "https://www.bbc.co.uk/news/framing", publishedAt: "2026-12-28T11:00:00Z", updatedAt: null, guid: "fr1", author: "Staff", categories: [], language: "en" }, feed: bbcFeed, publisher: bbcPub },
      { now },
    )!;
    expect(fresh).toBeTruthy();
  });
});
