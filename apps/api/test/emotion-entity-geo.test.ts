import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  EMOTION_FEATURES_VERSION,
  VALENCE_AROUSAL_VERSION,
  SENTIMENT_AUDIT_VERSION,
  EMOTION_MEMEABILITY_WEIGHTS,
  computeEmotionRankingFeatures,
  evaluateEmotionCalibration,
  computeValenceArousal,
  resolveValenceArousalWeights,
  changeRankingWeights,
  auditSentimentCalibration,
  ENTITY_SALIENCE_VERSION,
  GEO_SCOPE_VERSION,
  DRIFT_DISCOVERY_VERSION,
  computeEntitySalience,
  extractStoryGeoScope,
  DEFAULT_GAZETTEER,
  mineDriftDiscovery,
  reviewDriftProposal,
  promoteApprovedProposals,
  type EmotionCalibrationSample,
  type SentimentAuditCase,
  type DriftDiscoveryCluster,
  type DriftProposal,
} from "@biaslens/core";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);
const load = (f: string) => JSON.parse(readFileSync(path.join(root, "fixtures/evals", f), "utf8"));

describe("Emotion multi-label features and valence/arousal ranking (PRJ-5681, PRJ-5683)", () => {
  it("scores emotion contributions transparently and evaluates per-emotion F1 floors", () => {
    expect(EMOTION_FEATURES_VERSION).toBe("emotion-features-v1");
    expect(VALENCE_AROUSAL_VERSION).toBe("valence-arousal-v1");
    const feat = computeEmotionRankingFeatures("Furious MPs slam minister over shameful scandal", null, { now: NOW });
    expect(feat).toMatchObject({ version: EMOTION_FEATURES_VERSION, dominant: "outrage", provenance: { version: EMOTION_FEATURES_VERSION, modelVersion: "emotions-v1", timestamp: NOW.toISOString() } });
    expect(feat.multiLabel).toContain("outrage");
    expect(feat.contributions).toHaveLength(6);
    expect(feat.contributions[0].emotion).toBe("outrage");
    expect(feat.contributions[0].weight).toBe(EMOTION_MEMEABILITY_WEIGHTS.outrage);
    expect(feat.contributions[0].contribution).toBe(Math.round(feat.contributions[0].score * EMOTION_MEMEABILITY_WEIGHTS.outrage * 10000) / 10000);
    for (let i = 1; i < feat.contributions.length; i++) expect(feat.contributions[i - 1].contribution).toBeGreaterThanOrEqual(feat.contributions[i].contribution);
    expect(feat.drivers[0]).toMatchObject({ emotion: "outrage" });
    expect(feat.totalContribution).toBeCloseTo(feat.contributions.reduce((s, c) => s + c.contribution, 0), 4);
    expect(feat.provenance.inputHash).toMatch(/^[a-z0-9]{16}$/);
    // Deterministic repeat + weight override shifts drivers/contributions.
    expect(computeEmotionRankingFeatures("Furious MPs slam minister over shameful scandal", null, { now: NOW })).toEqual(feat);
    const weighted = computeEmotionRankingFeatures("Furious MPs slam minister over shameful scandal", null, { now: NOW, weights: { outrage: 0.3 } });
    expect(weighted.contributions[0].contribution).toBeGreaterThan(feat.contributions[0].contribution);
    expect(weighted.drivers[0].emotion).toBe("outrage");
    expect(computeEmotionRankingFeatures("Council publishes annual road maintenance budget", null, { now: NOW })).toMatchObject({ dominant: null, multiLabel: [], totalContribution: 0, drivers: [] });

    const fixture = load("emotion-calibration.json") as { samples: EmotionCalibrationSample[] };
    const report = evaluateEmotionCalibration({ samples: fixture.samples, now: NOW, fixture: "emotion-calibration.json" });
    expect(report).toMatchObject({ version: EMOTION_FEATURES_VERSION, total: 20, threshold: 20, minF1: 0.7, gate: { passed: true, minF1: 0.7 }, provenance: { fixture: "emotion-calibration.json", modelVersion: "emotions-v1" } });
    for (const emotion of ["outrage", "fear", "joy", "disgust", "awe", "schadenfreude"]) {
      expect(report.perEmotion[emotion].support).toBe(3);
      expect(report.perEmotion[emotion].f1).toBeGreaterThanOrEqual(0.7);
      expect(report.perEmotion[emotion].passed).toBe(true);
    }
    expect(report.exactMatchAccuracy).toBeGreaterThanOrEqual(0.8);
    const bad = evaluateEmotionCalibration({ samples: [{ id: "bad", label: "fear", title: "Council publishes road budget" }], now: NOW });
    expect(bad.gate.passed).toBe(false);
    expect(bad.failures.some((f) => f.emotion === "fear" && f.f1 === 0)).toBe(true);
    expect(evaluateEmotionCalibration({ samples: [], now: NOW }).gate.passed).toBe(false);
  });

  it("derives valence/arousal features and logs config-only ranking weight changes", () => {
    const pos = computeValenceArousal("Team wins historic victory as fans celebrate", "Supporters cheered the success and welcomed the record result.", { now: NOW });
    const neg = computeValenceArousal("Fury as hospital crisis deepens", "Patients face dangerous delays and staff warn of a collapse in services.", { now: NOW });
    const neutral = computeValenceArousal("Council publishes annual road maintenance budget", "The council set out road spending plans.", { now: NOW });
    expect(pos).toMatchObject({ version: VALENCE_AROUSAL_VERSION, label: "positive", provenance: { version: VALENCE_AROUSAL_VERSION, timestamp: NOW.toISOString() } });
    expect(neg.label).toBe("negative");
    expect(pos.valence).toBeGreaterThan(0);
    expect(neg.valence).toBeLessThan(0);
    expect(neg.arousal).toBeGreaterThan(neutral.arousal);
    expect(pos.arousal).toBeGreaterThanOrEqual(0);
    expect(pos.arousal).toBeLessThanOrEqual(1);
    expect(pos.ranking).toMatchObject({ valenceWeight: 0.05, arousalWeight: 0.05 });
    expect(pos.ranking.valenceContribution).toBeCloseTo(pos.valence * 0.05, 4);
    expect(pos.ranking.arousalContribution).toBeCloseTo(pos.arousal * 0.05, 4);
    expect(pos.provenance.rule).toContain("sentiment-valence");
    expect(pos.notes.join(" ")).toContain("Valence is derived");

    expect(resolveValenceArousalWeights({})).toMatchObject({ source: "default", configOnly: true, weights: { valence: 0.05, arousal: 0.05 } });
    const envWeights = resolveValenceArousalWeights({ RANKING_VALENCE_WEIGHT: "0.1", RANKING_AROUSAL_WEIGHT: "0.2" });
    expect(envWeights).toMatchObject({ source: "env", weights: { valence: 0.1, arousal: 0.2 }, configOnly: true });
    expect(envWeights.version).toMatch(/^valence-arousal-v1:[a-z0-9]{8}$/);
    expect(resolveValenceArousalWeights({ RANKING_VALENCE_WEIGHT: "5", RANKING_AROUSAL_WEIGHT: "-1" }).weights).toEqual({ valence: 0.3, arousal: 0 });
    expect(resolveValenceArousalWeights({ RANKING_VALENCE_WEIGHT: "bad" }).weights).toEqual({ valence: 0.05, arousal: 0.05 });
    const override = resolveValenceArousalWeights({ RANKING_VALENCE_WEIGHT: "0.1" }, { arousal: 0.12 });
    expect(override).toMatchObject({ source: "override", weights: { valence: 0.1, arousal: 0.12 } });
    const envRun = computeValenceArousal("Fury as hospital crisis deepens", "Dangerous collapse warning.", { now: NOW, env: { RANKING_VALENCE_WEIGHT: "0.1", RANKING_AROUSAL_WEIGHT: "0.2" } });
    expect(envRun.ranking).toMatchObject({ valenceWeight: 0.1, arousalWeight: 0.2 });

    const changed = changeRankingWeights([], { actor: "opencode", reason: "trial arousal weight", arousal: 0.08, now: NOW });
    expect(changed.weights).toEqual({ valence: 0.05, arousal: 0.08 });
    expect(changed.entry).toMatchObject({ actor: "opencode", reason: "trial arousal weight", from: { valence: 0.05, arousal: 0.05 }, to: { valence: 0.05, arousal: 0.08 }, at: NOW.toISOString() });
    expect(changed.log).toHaveLength(1);
    const second = changeRankingWeights(changed.log, { actor: "opencode", reason: "raise valence", valence: 0.07, now: NOW });
    expect(second.log).toHaveLength(2);
    expect(second.log[1].from).toEqual({ valence: 0.05, arousal: 0.08 });
    expect(second.version).not.toBe(changed.version);
    expect(changeRankingWeights([], { actor: " ", reason: " ", now: NOW }).entry).toMatchObject({ actor: "unknown", reason: "unspecified" });
  });

  it("audits sentiment errors by source/topic/language and flags breaching slices with caveats", () => {
    expect(SENTIMENT_AUDIT_VERSION).toBe("sentiment-calibration-audit-v1");
    const fixture = load("sentiment-calibration.json") as { cases: SentimentAuditCase[] };
    const audit = auditSentimentCalibration({ cases: fixture.cases, now: NOW });
    expect(audit).toMatchObject({ version: SENTIMENT_AUDIT_VERSION, generatedAt: NOW.toISOString(), ceiling: 0.25, minSample: 2, rolloutBlocked: true });
    expect(audit.overall.total).toBe(10);
    expect(audit.bySource.length).toBeGreaterThanOrEqual(3);
    expect(audit.byTopic.length).toBeGreaterThanOrEqual(3);
    expect(audit.byLanguage.length).toBeGreaterThanOrEqual(2);
    const skew = audit.bySource.find((s) => s.key === "skew-wire")!;
    expect(skew).toMatchObject({ total: 2, breaching: true });
    expect(skew.errorRate).toBeGreaterThan(0.25);
    expect(audit.knownSkews.some((k) => k.dimension === "source" && k.key === "skew-wire")).toBe(true);
    expect(audit.caveats.join(" ")).toContain("Known skew");
    expect(audit.provenance).toMatchObject({ version: SENTIMENT_AUDIT_VERSION, modelVersion: "sentiment-divergence-v1" });
    // Raising ceiling removes breach; tiny subset with minSample 10 yields provisional caveats, no block.
    const clean = auditSentimentCalibration({ cases: fixture.cases.slice(0, 4), ceiling: 1, now: NOW });
    expect(clean.rolloutBlocked).toBe(false);
    const small = auditSentimentCalibration({ cases: fixture.cases.slice(0, 4), minSample: 10, now: NOW });
    expect(small.rolloutBlocked).toBe(false);
    expect(small.caveats.join(" ")).toContain("small sample");
    expect(auditSentimentCalibration({ cases: [], now: NOW }).overall).toEqual({ total: 0, errors: 0, accuracy: 0, errorRate: 0 });
  });
});

describe("Entity salience, geographic scope and drift discovery (PRJ-5690, PRJ-5692, PRJ-5693)", () => {
  it("ranks entity salience with headline/position/frequency/claim components", () => {
    expect(ENTITY_SALIENCE_VERSION).toBe("entity-salience-v1");
    const fixture = load("entity-salience-eval.json") as { cases: { id: string; title: string; excerpt: string; claims: string[]; expectedTopEntity: string }[] };
    for (const c of fixture.cases) {
      const res = computeEntitySalience({ title: c.title, excerpt: c.excerpt, claims: c.claims });
      expect(res.version).toBe(ENTITY_SALIENCE_VERSION);
      expect(res.topEntity?.name).toBe(c.expectedTopEntity);
      expect(res.entities.every((e) => e.salience >= 0 && e.salience <= 1 && e.evidence.length >= 1)).toBe(true);
      expect(res.topEntities.length).toBeLessThanOrEqual(5);
      const top = res.topEntity!;
      expect(top.components.headlinePresence).toBe(1);
      expect(top.components.position).toBeGreaterThan(0);
      expect(top.components.frequency).toBeGreaterThan(0);
      expect(top.evidence.some((ev) => ev.field === "headline")).toBe(true);
      expect(res.provenance.ruleVersion).toContain("headline-presence");
      expect(res.provenance.inputHash).toMatch(/^[a-z0-9]{16}$/);
    }
    expect(computeEntitySalience({ title: "Council publishes annual budget" })).toMatchObject({ entities: [], topEntity: null, topEntities: [] });
    const withClaims = computeEntitySalience({ title: "NHS opens clinic", excerpt: "The NHS said the clinic opens.", claims: ["NHS clinic opens"] });
    const withoutClaims = computeEntitySalience({ title: "NHS opens clinic", excerpt: "The NHS said the clinic opens." });
    expect(withClaims.entities[0].components.claimParticipation).toBe(1);
    expect(withClaims.entities[0].salience).toBeGreaterThan(withoutClaims.entities[0].salience);
  });

  it("extracts places, resolves ambiguous names by context and classifies story scope", () => {
    expect(GEO_SCOPE_VERSION).toBe("geo-scope-v1");
    expect(DEFAULT_GAZETTEER.filter((g) => g.name === "Springfield")).toHaveLength(2);
    const fixture = load("geo-scope-eval.json") as { cases: { id: string; title: string; excerpt: string; expectedScope: string; expectedPrimary?: string; expectedRegion?: string }[] };
    for (const c of fixture.cases) {
      const res = extractStoryGeoScope({ title: c.title, excerpt: c.excerpt });
      expect(res.version).toBe(GEO_SCOPE_VERSION);
      expect(res.storyScope, c.id).toBe(c.expectedScope);
      if (c.expectedPrimary) expect(res.primaryLocation?.name, c.id).toBe(c.expectedPrimary);
      if (c.expectedRegion) expect(res.primaryLocation?.region, c.id).toBe(c.expectedRegion);
      expect(res.provenance.inputHash).toMatch(/^[a-z0-9]{16}$/);
    }
    const il = extractStoryGeoScope({ title: "Springfield city council approves budget", excerpt: "The Springfield plan was agreed in Illinois." });
    expect(il.ambiguityResolved).toContainEqual({ name: "springfield", chosen: { country: "US", region: "Illinois" }, by: "context_terms" });
    expect(il.locations.find((l) => l.name === "Springfield")?.ambiguity?.resolvedBy).toBe("context_terms");
    const ma = extractStoryGeoScope({ title: "Springfield city council approves budget", excerpt: "The Springfield plan was agreed in Massachusetts." });
    expect(ma.primaryLocation?.region).toBe("Massachusetts");
    const ambiguous = extractStoryGeoScope({ title: "Springfield council meets", excerpt: "The council discussed local roads." });
    const spring = ambiguous.locations.find((l) => l.name === "Springfield")!;
    expect(spring.ambiguity).toMatchObject({ resolvedBy: null, ambiguous: true });
    expect(spring.ambiguity?.candidates).toHaveLength(2);
    expect(spring.confidence).toBeLessThan(il.locations.find((l) => l.name === "Springfield")!.confidence);
    const none = extractStoryGeoScope({ title: "Council publishes budget", excerpt: "Spending plans outlined." });
    expect(none).toMatchObject({ locations: [], primaryLocation: null, storyScope: "unknown" });
    expect(none.notes.join(" ")).toContain("Ambiguous place names resolve via context terms");
  });

  it("mines emerging entities and low-confidence topics, requiring human approval before taxonomy changes", () => {
    expect(DRIFT_DISCOVERY_VERSION).toBe("entity-topic-drift-v1");
    const fixture = load("drift-discovery.json") as { taxonomyEntities: string[]; taxonomyTopics: string[]; clusters: DriftDiscoveryCluster[] };
    const report = mineDriftDiscovery({ clusters: fixture.clusters, taxonomyEntities: fixture.taxonomyEntities, taxonomyTopics: fixture.taxonomyTopics, minFrequency: 2, minTopicConfidence: 0.6, now: NOW });
    expect(report).toMatchObject({ version: DRIFT_DISCOVERY_VERSION, generatedAt: NOW.toISOString(), clustersScanned: 4, taxonomyUnchanged: true });
    expect(report.emergingEntities).toContainEqual({ term: "Novel Entity", frequency: 3, clusterIds: ["cl_d1", "cl_d2", "cl_d3"] });
    expect(report.lowConfidenceTopics).toContainEqual(expect.objectContaining({ term: "quantum gossip", frequency: 2, clusterIds: ["cl_d2", "cl_d3"] }));
    expect(report.proposals.every((p) => p.status === "pending_human_approval" && p.requiresHumanApproval === true && p.reviewedBy === null && p.provenance.version === DRIFT_DISCOVERY_VERSION)).toBe(true);
    const entityProp = report.proposals.find((p) => p.kind === "entity" && p.term === "Novel Entity")!;
    const topicProp = report.proposals.find((p) => p.kind === "topic" && p.term === "quantum gossip")!;
    expect(entityProp.proposalId).toBe(`drift_${entityProp.proposalId.slice(6)}`);
    expect(topicProp.averageConfidence).toBeCloseTo(0.375, 3);
    expect(report.proposals.every((p) => p.status !== "approved")).toBe(true);
    // Pending proposals cannot enter taxonomy.
    const before = promoteApprovedProposals(report.proposals, { entities: fixture.taxonomyEntities, topics: fixture.taxonomyTopics });
    expect(before.entities).not.toContain("Novel Entity");
    expect(before.topics).not.toContain("quantum gossip");
    expect(before.promotedProposalIds).toEqual([]);
    // Review requires reviewer and cannot double-review.
    expect(() => reviewDriftProposal(entityProp, "approve", " ", NOW)).toThrow(/reviewer is required/);
    const approved = reviewDriftProposal(entityProp, "approve", "opencode", NOW);
    const rejected = reviewDriftProposal(topicProp, "reject", "opencode", NOW);
    expect(approved).toMatchObject({ status: "approved", reviewedBy: "opencode", reviewedAt: NOW.toISOString() });
    expect(rejected).toMatchObject({ status: "rejected", reviewedBy: "opencode" });
    expect(() => reviewDriftProposal(approved, "reject", "opencode", NOW)).toThrow(/already reviewed/);
    const after = promoteApprovedProposals([approved, rejected], { entities: fixture.taxonomyEntities, topics: fixture.taxonomyTopics });
    expect(after.entities).toContain("Novel Entity");
    expect(after.topics).not.toContain("quantum gossip");
    expect(after.promotedProposalIds).toEqual([entityProposalId(approved)]);
    expect(promoteApprovedProposals([{ ...approved, status: "approved" } as DriftProposal], { entities: [], topics: [] }).entities).toEqual(["Novel Entity"]);
    // Repeated mining is deterministic/idempotent.
    expect(mineDriftDiscovery({ clusters: fixture.clusters, taxonomyEntities: fixture.taxonomyEntities, taxonomyTopics: fixture.taxonomyTopics, minFrequency: 2, minTopicConfidence: 0.6, now: NOW })).toEqual(report);
  });
});

function entityProposalId(p: DriftProposal): string {
  return p.proposalId;
}

describe("API/bundle exposure and docs for emotion/entity/geo intelligence", () => {
  it("serves story intelligence features, bundle fields and approval-gated admin drift", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const story = sandbox.pipeline.stories[0];
    const cluster = sandbox.pipeline.clusters.find((c) => c.articleIds.includes(story.id) || c.representativeArticleId === story.id) ?? sandbox.pipeline.clusters[0];
    const res = await sandbox.req("GET", `/api/v1/stories/${story.id}/intelligence-features`);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      version: "story-intelligence-v1",
      storyId: story.id,
      clusterId: cluster.id,
      emotionRanking: { version: EMOTION_FEATURES_VERSION },
      valenceArousal: { version: VALENCE_AROUSAL_VERSION },
      entitySalience: { version: ENTITY_SALIENCE_VERSION },
      geoScope: { version: GEO_SCOPE_VERSION },
      details: { emotionFeaturesVersion: EMOTION_FEATURES_VERSION, valenceArousalVersion: VALENCE_AROUSAL_VERSION, entitySalienceVersion: ENTITY_SALIENCE_VERSION, geoScopeVersion: GEO_SCOPE_VERSION },
    });
    expect(res.json.emotionRanking.contributions).toHaveLength(6);
    expect(Array.isArray(res.json.entitySalience.entities)).toBe(true);
    expect(res.json.geoScope.locations).toBeDefined();
    expect((await sandbox.req("GET", "/api/v1/stories/st_missing/intelligence-features")).status).toBe(404);

    const bundle = await sandbox.req("GET", `/api/v1/clusters/${cluster.id}/bundle`);
    expect(bundle.status).toBe(200);
    expect(bundle.json.emotionRanking).toMatchObject({ version: EMOTION_FEATURES_VERSION });
    expect(bundle.json.valenceArousal).toMatchObject({ version: VALENCE_AROUSAL_VERSION });
    expect(bundle.json.entitySalience).toMatchObject({ version: ENTITY_SALIENCE_VERSION });
    expect(bundle.json.geoScope).toMatchObject({ version: GEO_SCOPE_VERSION });
    const rules = bundle.json.provenance.rules.join(" ");
    for (const v of [EMOTION_FEATURES_VERSION, VALENCE_AROUSAL_VERSION, ENTITY_SALIENCE_VERSION, GEO_SCOPE_VERSION]) expect(rules).toContain(v);

    expect((await sandbox.req("GET", "/api/v1/admin/drift", { key: sandbox.keys.agent })).status).toBe(403);
    const drift = await sandbox.req("GET", "/api/v1/admin/drift?minFrequency=2", { key: sandbox.keys.admin });
    expect(drift.status).toBe(200);
    expect(drift.json).toMatchObject({ version: DRIFT_DISCOVERY_VERSION, taxonomyUnchanged: true, endpoint: "GET /api/v1/admin/drift" });
    expect(drift.json.proposals.every((p: any) => p.status === "pending_human_approval" && p.requiresHumanApproval === true)).toBe(true);

    const emotionDoc = readFileSync(path.join(root, "docs/ops/EMOTION_SENTIMENT_RANKING.md"), "utf8");
    for (const term of ["PRJ-5681", "PRJ-5683", "PRJ-5685", "emotion-features-v1", "valence-arousal-v1", "sentiment-calibration-audit-v1", "GET /api/v1/stories/:id/intelligence-features", "computeEmotionRankingFeatures", "evaluateEmotionCalibration", "EMOTION_MEMEABILITY_WEIGHTS", "computeValenceArousal", "changeRankingWeights", "RANKING_VALENCE_WEIGHT", "auditSentimentCalibration", "knownSkews", "rolloutBlocked", "Limitations"]) expect(emotionDoc).toContain(term);
    const geoDoc = readFileSync(path.join(root, "docs/ops/ENTITY_GEO_DRIFT.md"), "utf8");
    for (const term of ["PRJ-5690", "PRJ-5692", "PRJ-5693", "entity-salience-v1", "geo-scope-v1", "entity-topic-drift-v1", "GET /api/v1/admin/drift", "computeEntitySalience", "extractStoryGeoScope", "DEFAULT_GAZETTEER", "ambiguityResolved", "mineDriftDiscovery", "reviewDriftProposal", "promoteApprovedProposals", "pending_human_approval", "taxonomyUnchanged", "Limitations"]) expect(geoDoc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5681", "PRJ-5683", "PRJ-5685", "PRJ-5690", "PRJ-5692", "PRJ-5693", "emotion-features-v1", "valence-arousal-v1", "sentiment-calibration-audit-v1", "entity-salience-v1", "geo-scope-v1", "entity-topic-drift-v1", "EMOTION_SENTIMENT_RANKING.md", "ENTITY_GEO_DRIFT.md"]) expect(changelog).toContain(term);
  });
});
