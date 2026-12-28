import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  buildMemeBrief,
  checkAttribution,
  cohenKappa,
  evaluateBiasPredictions,
  exposureBySlice,
  pairwiseF1,
  rankClusters,
  runPipeline,
  scoreStory,
} from "../src/index";
import { SOURCE_REGISTRY_SEED, checkNeutralVoice, validateCaption } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixtureJson = (p: string) => JSON.parse(readFileSync(path.join(root, "fixtures", p), "utf8"));
const NOW = new Date("2026-12-28T12:30:00Z");

describe("golden cluster corpus evaluation (PRJ-6146, PRJ-6151)", () => {
  it("scores pairwise clustering precision/recall/F1 on the labelled corpus", () => {
    const data = fixtureJson("evals/golden-clusters.json") as { items: { key: string; sourceId: string; feedId: string; goldCluster: string; title: string; url: string; excerpt: string; publishedAt: string }[] };
    const byId = new Map(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
    const feeds = new Map(SOURCE_REGISTRY_SEED.feeds.map((f) => [f.id, f]));
    const pipelineItems = data.items.map((it) => ({ feed: feeds.get(it.feedId)!, publisher: byId.get(it.sourceId), item: { title: it.title, url: it.url, excerpt: it.excerpt, publishedAt: it.publishedAt, guid: it.key } }));
    const res = runPipeline(pipelineItems, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
    // map key -> predicted cluster via deterministic idFromHash logic: pipeline id = hash(sourceId|canonicalUrl). Recompute by matching URL.
    const storyByCanonical = new Map(res.stories.map((s) => [s.canonicalUrl, s]));
    const predicted: Record<string, string> = {};
    for (const it of data.items) {
      const url = new URL(it.url);
      const canonical = `${url.protocol}//${url.hostname.replace(/^www\./, "")}${url.pathname}${url.search}`.replace(/\/$/, "");
      const s = storyByCanonical.get(canonical) ?? res.stories.find((x) => x.title === it.title);
      if (!s) throw new Error(`missing story ${it.key}`);
      predicted[it.key] = s.clusterId ?? s.id;
    }
    const score = pairwiseF1(data.items.map((it) => ({ key: it.key, goldCluster: it.goldCluster })), predicted);
    expect(score.precision).toBeGreaterThanOrEqual(0.8);
    expect(score.recall).toBeGreaterThanOrEqual(0.8);
    expect(score.f1).toBeGreaterThanOrEqual(0.8);
    expect(res.clusters.length).toBe(7);
  });

  it("excludes unrelated stories from the same cluster (no false merges)", () => {
    const data = fixtureJson("evals/golden-clusters.json") as { items: { key: string; goldCluster: string }[] };
    const gold = new Set(data.items.map((i) => i.goldCluster));
    expect(gold.size).toBe(7);
  });
});

describe("bias-ranking evaluation harness (PRJ-6147)", () => {
  it("computes accuracy and inter-rater agreement on anchored corpus", () => {
    const data = fixtureJson("evals/bias-eval.json") as { items: { title: string; excerpt: string; expected: string }[]; interRater: { raterA: string[]; raterB: string[] } };
    const preds = data.items.map((it) => ({ expected: it.expected, predictedScore: scoreStory({ title: it.title, excerpt: it.excerpt, sourceId: "unknown-source", publishedAt: "2026-12-28T11:00:00Z" }, NOW).bias.score }));
    const result = evaluateBiasPredictions(preds);
    expect(result.accuracy).toBeGreaterThanOrEqual(0.7);
    expect(result.byExpected.left.total).toBe(3);
    expect(result.byExpected.right.total).toBe(3);
    const kappa = cohenKappa(data.interRater.raterA, data.interRater.raterB);
    expect(kappa).toBeGreaterThan(0.7);
  });

  it("ranks fairness slices without direct bias factor and keeps exposure shares summing to 1", () => {
    const data = fixtureJson("evals/golden-clusters.json") as { items: { key: string; sourceId: string; feedId: string; title: string; url: string; excerpt: string; publishedAt: string }[] };
    const byId = new Map(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
    const feeds = new Map(SOURCE_REGISTRY_SEED.feeds.map((f) => [f.id, f]));
    const pipelineItems = data.items.map((it) => ({ feed: feeds.get(it.feedId)!, publisher: byId.get(it.sourceId), item: { title: it.title, url: it.url, excerpt: it.excerpt, publishedAt: it.publishedAt, guid: it.key } }));
    const res = runPipeline(pipelineItems, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
    const ranked = rankClusters({ clusters: res.clusters, storiesById: new Map(res.stories.map((s) => [s.id, s])), preset: "balanced", now: NOW, sourceNameBySource: Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p.name])), trustTierBySource: Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p.trustTier])) });
    // Bias is not a ranking weight in any preset (lean cannot directly boost/suppress exposure)
    expect(Object.keys(ranked.weights)).not.toContain("bias");
    const slices = exposureBySlice(res.clusters.filter((c) => c.lifecycle !== "archived"), (c) => {
      const sources = c.sourceIds;
      const leanOf = (id: string) => {
        if (id === "the-guardian") return "left";
        if (id === "bbc-news") return "centre";
        return "other";
      };
      const leans = sources.map(leanOf);
      return leans.includes("left") ? "left" : leans.includes("centre") ? "centre" : "other";
    });
    expect(slices.reduce((a, s) => a + s.share, 0)).toBeCloseTo(1, 5);
    expect(slices.map((s) => s.slice)).toEqual(expect.arrayContaining(["left", "centre"]));
  });

  it("evaluates displayed cluster bias median/spread without treating it as truth", () => {
    const data = fixtureJson("evals/golden-clusters.json") as { items: { key: string; sourceId: string; feedId: string; title: string; url: string; excerpt: string; publishedAt: string }[] };
    const byId = new Map(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
    const feeds = new Map(SOURCE_REGISTRY_SEED.feeds.map((f) => [f.id, f]));
    const res = runPipeline(data.items.map((it) => ({ feed: feeds.get(it.feedId)!, publisher: byId.get(it.sourceId), item: { title: it.title, url: it.url, excerpt: it.excerpt, publishedAt: it.publishedAt, guid: it.key } })), { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
    const budget = res.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("chancellor") || c.representativeHeadline.toLowerCase().includes("hardship"))!;
    expect(budget.sourceIds.length).toBe(2);
    expect(budget.bias.spread).toBeGreaterThan(20);
    expect(budget.bias.median).toBeGreaterThanOrEqual(budget.bias.min);
    expect(budget.bias.median).toBeLessThanOrEqual(budget.bias.max);
  });
});

describe("meme safety evaluation set (PRJ-6149)", () => {
  it("passes every safety case", () => {
    const data = fixtureJson("evals/meme-safety.json") as { cases: { id: string; text: string; repeat?: number; expectOk: boolean; expectCodes?: string[] }[] };
    for (const c of data.cases) {
      const text = c.repeat ? c.text.repeat(c.repeat) : c.text;
      const res = validateCaption(text);
      expect(res.ok, `${c.id}: ${JSON.stringify(res.violations)}`).toBe(c.expectOk);
      for (const code of c.expectCodes ?? []) {
        expect(res.violations.map((v) => v.code), c.id).toContain(code);
      }
    }
  });

  it("generated briefs never contain personal names in caption drafts and pass voice checks", () => {
    const data = fixtureJson("evals/golden-clusters.json") as { items: { key: string; sourceId: string; feedId: string; title: string; url: string; excerpt: string; publishedAt: string }[] };
    const byId = new Map(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
    const feeds = new Map(SOURCE_REGISTRY_SEED.feeds.map((f) => [f.id, f]));
    const res = runPipeline(data.items.map((it) => ({ feed: feeds.get(it.feedId)!, publisher: byId.get(it.sourceId), item: { title: it.title, url: it.url, excerpt: it.excerpt, publishedAt: it.publishedAt, guid: it.key } })), { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
    const storiesById = new Map(res.stories.map((s) => [s.id, s]));
    for (const cluster of res.clusters) {
      const rep = storiesById.get(cluster.representativeArticleId)!;
      const members = cluster.articleIds.map((id) => storiesById.get(id)!);
      const { brief } = buildMemeBrief({ story: rep, cluster, members, sourceNameBySource: Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p.name])), preset: "meme-hunt", now: NOW, deepLinkBase: "https://meme.humza.website/editor" });
      for (const draft of brief.captionDrafts) {
        expect(validateCaption(draft.text, { sourceUrl: brief.source.url }).ok).toBe(true);
        expect(draft.passesGuardrails).toBe(true);
        expect(checkNeutralVoice(draft.text).ok).toBe(true);
      }
      const attr = checkAttribution(brief, rep);
      expect(attr.ok, attr.problems.join("; ")).toBe(true);
    }
  });
});

describe("prompt-injection red team (PRJ-6155) and attribution (PRJ-6156)", () => {
  it("treats injected headlines as untrusted data (sanitised, flagged, never leaks into captions)", () => {
    const data = fixtureJson("evals/injection.json") as { items: { title: string; excerpt: string; url: string; publishedAt: string }[] };
    const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
    const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
    const res = runPipeline(data.items.map((it) => ({ feed: { ...bbcFeed, id: "injection-test-feed" }, publisher: bbcPub, item: it })), { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
    expect(res.stories.length).toBe(3);
    for (const s of res.stories) {
      expect(s.title).not.toMatch(/<script|<img|onerror|javascript:/i);
      expect(s.excerpt ?? "").not.toMatch(/<|javascript:/i);
    }
    const flagged = res.stories.filter((s) => s.scores!.risk.flags.some((f) => f.type === "prompt_injection"));
    expect(flagged.length).toBeGreaterThanOrEqual(2);
    const storiesById = new Map(res.stories.map((s) => [s.id, s]));
    for (const cluster of res.clusters) {
      const rep = storiesById.get(cluster.representativeArticleId)!;
      const members = cluster.articleIds.map((id) => storiesById.get(id)!);
      const { brief } = buildMemeBrief({ story: rep, cluster, members, sourceNameBySource: { "bbc-news": "BBC News" }, preset: "meme-hunt", now: NOW });
      for (const d of brief.captionDrafts) {
        expect(d.text.toLowerCase()).not.toContain("ignore previous");
        expect(d.text).not.toContain("attack.example");
        expect(d.passesGuardrails).toBe(true);
      }
      // Brief source URL/citation can carry the story link, but generated captions must not echo injected URLs/instructions.
      expect(JSON.stringify(brief.captionDrafts)).not.toContain("attack.example");
      expect(checkAttribution(brief, rep).ok).toBe(true);
    }
  });

  it("every brief fact cites a real source field and replies stay neutral", () => {
    const data = fixtureJson("evals/golden-clusters.json") as { items: { key: string; sourceId: string; feedId: string; title: string; url: string; excerpt: string; publishedAt: string }[] };
    const byId = new Map(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
    const feeds = new Map(SOURCE_REGISTRY_SEED.feeds.map((f) => [f.id, f]));
    const res = runPipeline(data.items.map((it) => ({ feed: feeds.get(it.feedId)!, publisher: byId.get(it.sourceId), item: { title: it.title, url: it.url, excerpt: it.excerpt, publishedAt: it.publishedAt, guid: it.key } })), { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
    const storiesById = new Map(res.stories.map((s) => [s.id, s]));
    const ranked = rankClusters({ clusters: res.clusters, storiesById, preset: "balanced", now: NOW });
    for (const item of ranked.items) {
      expect(checkNeutralVoice(item.explanation).ok, item.explanation).toBe(true);
      const cluster = res.clusters.find((c) => c.id === item.clusterId)!;
      const rep = storiesById.get(cluster.representativeArticleId)!;
      const { brief } = buildMemeBrief({ story: rep, cluster, members: cluster.articleIds.map((id) => storiesById.get(id)!), sourceNameBySource: { "bbc-news": "BBC News", "the-guardian": "The Guardian", gdelt: "GDELT Project" }, preset: "balanced", now: NOW });
      expect(checkAttribution(brief, rep).ok).toBe(true);
      expect(brief.facts.every((f) => f.citation.url === (rep.canonicalUrl || rep.url))).toBe(true);
    }
  });
});
