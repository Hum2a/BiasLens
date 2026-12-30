import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  HEADLINE_STYLE_VERSION,
  computeHeadlineStyle,
  fingerprintSourceStyle,
  buildSourceStyleReport,
  GAMING_DETECTION_VERSION,
  GAMING_REVIEW_THRESHOLD,
  GAMING_HIGH_THRESHOLD,
  assessHeadlineGaming,
  headlineTemplatePattern,
  detectSyntheticFlooding,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Headline style fingerprints (PRJ-5982)", () => {
  it("computes lexical metrics and source fingerprints with dominant features", () => {
    expect(HEADLINE_STYLE_VERSION).toBe("headline-style-v2");
    const clickbait = computeHeadlineStyle("SHOCKING: You Won't Believe What Happened Next!!!");
    expect(clickbait.charCount).toBeGreaterThan(30);
    expect(clickbait.question).toBe(false);
    expect(clickbait.exclamationCount).toBe(3);
    expect(clickbait.colonPresent).toBe(true);
    expect(clickbait.allCapsWords).toContain("SHOCKING");
    expect(clickbait.capsWordRate).toBeGreaterThan(0);
    expect(clickbait.loadedWords).toEqual(expect.arrayContaining(["shocking"]));
    expect(clickbait.outrageWords).toContain("shocking");
    expect(clickbait.outrageCount).toBeGreaterThanOrEqual(1);
    expect(clickbait.clickbaitPhrases).toEqual(expect.arrayContaining(["you won't believe", "what happened next"]));
    const quoted = computeHeadlineStyle('"Will the council approve the plan?" asks leader: 3 options');
    expect(quoted).toMatchObject({ question: true, questionCount: 1, quoteCount: 2, colonPresent: true, numberCount: 1 });
    expect(quoted.repeatedTokens).toEqual([]);
    const repeated = computeHeadlineStyle("Budget budget budget crisis budget");
    expect(repeated.repeatedTokens).toEqual(["budget"]);
    expect(repeated.repeatedTokenShare).toBeGreaterThan(0.3);
    expect(computeHeadlineStyle("").wordCount).toBe(0);
    expect(computeHeadlineStyle("The and of to").contentWordCount).toBe(0);

    const fp = fingerprintSourceStyle("wire-a", [
      "Will the council approve the plan?",
      "Is the budget crisis over?",
      "SHOCKING: ministers slam ridiculous plan!!!",
      "Outrage as minister slams budget plan!",
      "Council approves budget: what happens next?",
    ]);
    expect(fp.version).toBe(HEADLINE_STYLE_VERSION);
    expect(fp.sourceId).toBe("wire-a");
    expect(fp.sampleSize).toBe(5);
    expect(fp.distribution.questionRate).toBeCloseTo(0.6, 2);
    expect(fp.distribution.exclamationRate).toBeCloseTo(0.4, 2);
    expect(fp.distribution.allCapsRate).toBeCloseTo(0.2, 2);
    expect(fp.distribution.loadedRate).toBeGreaterThan(0);
    expect(fp.distribution.outrageRate).toBeGreaterThan(0);
    expect(fp.distribution.colonRate).toBeCloseTo(0.4, 2);
    expect(fp.averages.words).toBeGreaterThan(0);
    expect(fp.dominantFeatures).toEqual(expect.arrayContaining(["question_led", "exclamatory", "loaded_language", "outrage_framing"]));
    expect(fp.notes.join(" ")).toMatch(/not a bias verdict/i);

    const empty = fingerprintSourceStyle("empty", []);
    expect(empty).toMatchObject({ sampleSize: 0, dominantFeatures: [] });
    expect(empty.averages.words).toBe(0);
    expect(empty.distribution.questionRate).toBe(0);

    const report = buildSourceStyleReport({
      stories: [
        { sourceId: "b", title: "Will it rain?" },
        { sourceId: "a", title: "Council approves budget" },
        { sourceId: "b", title: "Is this the end?" },
      ],
      generatedAt: NOW.toISOString(),
    });
    expect(report.version).toBe(HEADLINE_STYLE_VERSION);
    expect(report.generatedAt).toBe(NOW.toISOString());
    expect(report.totalHeadlines).toBe(3);
    expect(report.fingerprints.map((f) => f.sourceId)).toEqual(["a", "b"]);
    expect(report.fingerprints.find((f) => f.sourceId === "b")?.distribution.questionRate).toBe(1);
    expect(report.notes.join(" ")).toMatch(/not political bias/i);
  });

  it("exposes public source style endpoint with ETag caching and 404 for unknown", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const res = await sandbox.req("GET", "/api/v1/sources/bbc-news/style");
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBeTruthy();
    expect(res.headers.get("cache-control")).toContain("max-age=300");
    expect(res.json).toMatchObject({ version: HEADLINE_STYLE_VERSION, sourceId: "bbc-news", endpoint: "GET /api/v1/sources/:sourceId/style" });
    expect(res.json.source).toMatchObject({ id: "bbc-news", name: "BBC News" });
    expect(res.json.sampleSize).toBeGreaterThan(0);
    expect(res.json.averages).toHaveProperty("words");
    expect(res.json.distribution).toHaveProperty("questionRate");
    expect(Array.isArray(res.json.dominantFeatures)).toBe(true);
    const cached = await sandbox.req("GET", "/api/v1/sources/bbc-news/style", { headers: { "If-None-Match": res.headers.get("etag")! } });
    expect(cached.status).toBe(304);
    expect((await sandbox.req("GET", "/api/v1/sources/not-a-source/style")).status).toBe(404);
  });
});

describe("Headline gaming detection (PRJ-5833)", () => {
  it("scores keyword stuffing, outrage bait and benign headlines with explainable evidence", () => {
    expect(GAMING_DETECTION_VERSION).toBe("gaming-detection-v2");
    expect(GAMING_REVIEW_THRESHOLD).toBe(30);
    expect(GAMING_HIGH_THRESHOLD).toBe(60);
    const stuffed = assessHeadlineGaming({ headline: "SHOCKING SHOCKING budget budget budget crisis!!!" });
    expect(stuffed.version).toBe(GAMING_DETECTION_VERSION);
    expect(stuffed.band).toBe("high");
    expect(stuffed.recommendation).toBe("review_or_demote");
    expect(stuffed.flags).toEqual(expect.arrayContaining(["keyword_stuffing", "outrage_bait", "high_gaming_risk"]));
    expect(stuffed.keywordStuffing.score).toBeGreaterThanOrEqual(GAMING_HIGH_THRESHOLD);
    expect(stuffed.keywordStuffing.repeatedTerms).toContain("budget");
    expect(stuffed.keywordStuffing.reasons.length).toBeGreaterThan(0);
    expect(stuffed.outrageBait.score).toBeGreaterThanOrEqual(GAMING_REVIEW_THRESHOLD);
    expect(stuffed.outrageBait.matchedTerms).toEqual(expect.arrayContaining(["shocking"]));
    expect(stuffed.metrics.exclamationCount).toBe(3);

    const outrage = assessHeadlineGaming({ headline: "Outrage as minister slams ridiculous plan" });
    expect(outrage.outrageBait.matchedTerms).toEqual(expect.arrayContaining(["outrage", "slams", "ridiculous"]));
    expect(outrage.outrageBait.score).toBeGreaterThanOrEqual(GAMING_HIGH_THRESHOLD);
    expect(outrage.band).toBe("high");
    expect(outrage.flags).toContain("outrage_bait");

    const clickbait = assessHeadlineGaming({ headline: "You won't believe what happened next" });
    expect(clickbait.outrageBait.clickbaitPhrases).toEqual(expect.arrayContaining(["you won't believe", "what happened next"]));
    expect(clickbait.outrageBait.score).toBeGreaterThanOrEqual(GAMING_REVIEW_THRESHOLD);
    expect(clickbait.band).toBe("medium");
    expect(clickbait.recommendation).toBe("review");

    const benign = assessHeadlineGaming({ headline: "Council approves library budget plan" });
    expect(benign.band).toBe("low");
    expect(benign.recommendation).toBe("allow");
    expect(benign.flags).toEqual([]);
    expect(benign.score).toBeLessThan(GAMING_REVIEW_THRESHOLD);
    expect(benign.notes.join(" ")).toMatch(/not a verdict/i);
  });

  it("normalises templates and detects windowed synthetic headline flooding", () => {
    expect(headlineTemplatePattern("Acme Corp launches new phone")).toBe("@entity launches phone");
    expect(headlineTemplatePattern("Beta Ltd launches new phone in 2027")).toBe("@entity launches phone #");
    expect(headlineTemplatePattern("")).toBe("");
    const items = [
      { id: "s1", title: "Acme Corp launches new phone in 2027", sourceId: "src-a", publishedAt: "2026-12-28T10:00:00.000Z" },
      { id: "s2", title: "Beta Ltd launches new phone in 2028", sourceId: "src-b", publishedAt: "2026-12-28T11:00:00.000Z" },
      { id: "s3", title: "Gamma Inc launches new phone in 2029", sourceId: "src-c", publishedAt: "2026-12-28T12:00:00.000Z" },
      { id: "s4", title: "Council approves library budget", sourceId: "src-a", publishedAt: "2026-12-28T12:00:00.000Z" },
      { id: "old", title: "Old Co launches new phone in 2020", sourceId: "src-d", publishedAt: "2026-12-20T12:00:00.000Z" },
      { id: "nodate", title: "Delta Plc launches new phone", sourceId: "src-e" },
    ];
    const flood = detectSyntheticFlooding(items, { now: NOW, windowHours: 24, minSimilar: 3 });
    expect(flood.version).toBe(GAMING_DETECTION_VERSION);
    expect(flood.windowHours).toBe(24);
    expect(flood.minSimilar).toBe(3);
    expect(flood.considered).toBe(5); // old outside 24h excluded; nodate included
    expect(flood.flaggedGroups).toBe(1);
    const group = flood.groups[0];
    expect(group).toMatchObject({ pattern: "@entity launches phone #", count: 3, uniqueSources: 3, flagged: true, severity: "medium" });
    expect(group.itemIds).toEqual(["s1", "s2", "s3"]);
    expect(group.examples).toEqual(["Acme Corp launches new phone in 2027", "Beta Ltd launches new phone in 2028", "Gamma Inc launches new phone in 2029"]);
    expect(group.firstSeenAt).toBe("2026-12-28T10:00:00.000Z");
    expect(group.lastSeenAt).toBe("2026-12-28T12:00:00.000Z");
    expect(flood.notes.join(" ")).toMatch(/not proof of coordination/i);
    // minSimilar 4 doesn't flag 3; nodate "launches new phone" is a shorter pattern but not same as "#" pattern?
    expect(detectSyntheticFlooding(items, { now: NOW, windowHours: 24, minSimilar: 4 }).flaggedGroups).toBe(0);
    // Lower threshold catches smaller groups and can flag the nodate item with similar template.
    const loose = detectSyntheticFlooding(items, { now: NOW, windowHours: 24, minSimilar: 2 });
    expect(loose.flaggedGroups).toBeGreaterThanOrEqual(1);
    // Very large groups escalate severity to high when across sources.
    const large = Array.from({ length: 9 }, (_, i) => ({ id: `b${i}`, title: `Brand${i} launches new phone in ${2030 + i}`, sourceId: `src-${i % 4}` }));
    const high = detectSyntheticFlooding(large, { now: NOW, windowHours: 24, minSimilar: 3 });
    expect(high.groups[0].severity).toBe("high");
  });

  it("exposes story gaming-risk and admin gaming report with auth, query caps and docs contract", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const storyId = sandbox.pipeline.stories[0].id;
    const risk = await sandbox.req("GET", `/api/v1/stories/${storyId}/gaming-risk`);
    expect(risk.status).toBe(200);
    expect(risk.json).toMatchObject({ version: GAMING_DETECTION_VERSION, storyId, endpoint: "GET /api/v1/stories/:id/gaming-risk" });
    expect(risk.json.clusterId).toBeTruthy();
    expect(risk.json.assessment.version).toBe(GAMING_DETECTION_VERSION);
    expect(risk.json.memberAssessments.length).toBeGreaterThan(0);
    expect(risk.json.flooding.version).toBe(GAMING_DETECTION_VERSION);
    expect((await sandbox.req("GET", "/api/v1/stories/st_missing/gaming-risk")).status).toBe(404);

    expect((await sandbox.req("GET", "/api/v1/admin/gaming/report")).status).toBe(401);
    expect((await sandbox.req("GET", "/api/v1/admin/gaming/report", { key: sandbox.keys.reader })).status).toBe(403);
    const report = await sandbox.req("GET", "/api/v1/admin/gaming/report", { key: sandbox.keys.admin });
    expect(report.status).toBe(200);
    expect(report.json).toMatchObject({ version: GAMING_DETECTION_VERSION, endpoint: "GET /api/v1/admin/gaming/report", thresholds: { review: 30, high: 60 } });
    expect(report.json.totals.stories).toBeGreaterThan(0);
    expect(report.json.topHeadlines.length).toBeGreaterThan(0);
    expect(report.json.topHeadlines[0]).toHaveProperty("score");
    expect(report.json.topHeadlines[0].version).toBe(GAMING_DETECTION_VERSION);
    expect(report.json.flooding.version).toBe(GAMING_DETECTION_VERSION);
    expect(report.json.notes.join(" ")).toMatch(/not proof of manipulation/i);
    const limited = await sandbox.req("GET", "/api/v1/admin/gaming/report?limit=2&windowHours=999&minSimilar=999", { key: sandbox.keys.admin });
    expect(limited.status).toBe(200);
    expect(limited.json.topHeadlines).toHaveLength(2);
    expect(limited.json.window).toEqual({ windowHours: 168, minSimilar: 50 });

    const gamingDoc = readFileSync(path.join(root, "docs/ops/GAMING_DETECTION.md"), "utf8");
    for (const term of ["PRJ-5833", "gaming-detection-v2", "assessHeadlineGaming", "detectSyntheticFlooding", "keyword_stuffing", "outrage_bait", "synthetic flooding", "GET /api/v1/stories/:id/gaming-risk", "GET /api/v1/admin/gaming/report", "windowHours", "minSimilar", "not proof of coordination", "Known gaps"]) expect(gamingDoc.toLowerCase()).toContain(term.toLowerCase());
    const styleDoc = readFileSync(path.join(root, "docs/ops/HEADLINE_STYLE_FINGERPRINTS.md"), "utf8");
    for (const term of ["PRJ-5982", "headline-style-v2", "computeHeadlineStyle", "fingerprintSourceStyle", "buildSourceStyleReport", "GET /api/v1/sources/:sourceId/style", "dominantFeatures", "question_led", "caps_heavy", "loaded_language", "outrage_framing", "not a bias verdict", "ETag"]) expect(styleDoc.toLowerCase()).toContain(term.toLowerCase());
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5833", "PRJ-5982", "gaming-detection-v1", "headline-style-v2", "GAMING_DETECTION.md", "HEADLINE_STYLE_FINGERPRINTS.md"]) expect(changelog).toContain(term);
  });
});
