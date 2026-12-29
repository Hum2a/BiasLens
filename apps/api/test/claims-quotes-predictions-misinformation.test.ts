import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  QUOTE_VERIFICATION_VERSION,
  verifyVerbatimQuotes,
  evaluateQuoteAttribution,
  type QuoteAttributionFixtureCase,
  PREDICTION_TRACKING_VERSION,
  parseDueDateFromText,
  extractPredictions,
  predictionStatusAt,
  refreshPredictionStatuses,
  buildPredictionFeed,
  linkPredictionOutcomes,
  RUMOUR_LIFECYCLE_VERSION,
  RUMOUR_STATES,
  createRumourRecord,
  validateRumourTransition,
  advanceRumourState,
  type RumourEvidence,
  CORRECTION_PROPAGATION_VERSION,
  detectCorrectionNotice,
  propagateCorrection,
  applyCorrectionPropagation,
  FRINGE_POLICY_VERSION,
  FRINGE_CLAIM_POLICY,
  assessFringeClaim,
  rankWithFringePolicy,
  buildFringeBundleView,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Verbatim quote extraction and verification (PRJ-5657)", () => {
  it("flags headline-only quotes, verifies exact body matches and measures speaker attribution", () => {
    expect(QUOTE_VERIFICATION_VERSION).toBe("quote-verification-v1");
    const fixture = JSON.parse(readFileSync(path.join(root, "fixtures/evals/quote-verification.json"), "utf8")) as { cases: QuoteAttributionFixtureCase[] };
    const report = evaluateQuoteAttribution(fixture.cases);
    expect(report).toMatchObject({ version: QUOTE_VERIFICATION_VERSION, total: 4, statusAccuracy: 1, speakerAccuracy: 1, passed: true, thresholds: { statusAccuracy: 0.9, speakerAccuracy: 0.8 }, failures: [] });
    expect(report.verifiedQuotes).toBeGreaterThanOrEqual(2);
    expect(report.headlineOnlyQuotes).toBeGreaterThanOrEqual(2);
    const q2 = verifyVerbatimQuotes({ headline: fixture.cases[1].headline, body: fixture.cases[1].body });
    expect(q2.quotes[0]).toMatchObject({ field: "headline", quote: "We will cut taxes now", exactMatchInBody: false, status: "headline_only_unverified" });
    expect(q2.quotes[0].flags).toEqual(expect.arrayContaining(["headline_only", "not_found_verbatim_in_body"]));
    expect(q2.summary).toMatchObject({ total: 1, verified: 0, headlineOnly: 1, unverified: 1 });
    const q1 = verifyVerbatimQuotes({ headline: fixture.cases[0].headline, body: fixture.cases[0].body });
    expect(q1.quotes[0]).toMatchObject({ status: "verified", exactMatchInBody: true, flags: [], speaker: { name: "Rachel Reeves", role: "Chancellor", rule: "role_name_before_quote", confidence: 0.9 } });
    expect(q1.provenance.rule).toContain("character-for-character");
    expect(q1.notes.join(" ")).toContain("never stored");
    const noBody = verifyVerbatimQuotes({ headline: 'Mayor said "We will act"' });
    expect(noBody.quotes[0]).toMatchObject({ status: "unverified_no_body", exactMatchInBody: null });
    expect(noBody.quotes[0].flags).toEqual(expect.arrayContaining(["no_body_available", "headline_only"]));
    expect(noBody.quotes[0].speaker).toMatchObject({ name: null, role: "Mayor" });
    const after = verifyVerbatimQuotes({ headline: '"We will act" said Jane Doe', body: '"We will act" said Jane Doe' });
    expect(after.quotes[0]).toMatchObject({ status: "verified", speaker: { name: "Jane Doe", rule: "name_after_quote" } });
    expect(after.quotes[0].quoteId).toMatch(/^qt_[a-z0-9]{16}$/);
    const bad = evaluateQuoteAttribution([{ id: "bad", headline: 'Report: "Fake headline quote"', body: "No quote here.", expectedStatus: "verified", expectedSpeaker: "Nobody" }]);
    expect(bad.passed).toBe(false);
    expect(bad.failures.length).toBeGreaterThanOrEqual(2);
  });
});

describe("Prediction and future-claim tracking with due dates (PRJ-5658)", () => {
  it("parses due dates, extracts predictions/owners/schedules and links outcome articles", () => {
    expect(PREDICTION_TRACKING_VERSION).toBe("prediction-tracking-v1");
    const pub = "2026-01-10T09:00:00.000Z";
    expect(parseDueDateFromText("will launch by 2026-04-02", pub)).toEqual({ dueDate: "2026-04-02", basis: "explicit_iso_date" });
    expect(parseDueDateFromText("will launch by 12 March 2026", pub)).toEqual({ dueDate: "2026-03-12", basis: "explicit_day_month" });
    expect(parseDueDateFromText("will launch by March 2026", pub)).toEqual({ dueDate: "2026-03-31", basis: "month_end" });
    expect(parseDueDateFromText("will launch by 2027", pub)).toEqual({ dueDate: "2027-12-31", basis: "year_end" });
    expect(parseDueDateFromText("will launch by Q2 2026", pub)).toEqual({ dueDate: "2026-06-30", basis: "quarter_end" });
    expect(parseDueDateFromText("will launch next week", pub).basis).toBe("relative_next_week");
    expect(parseDueDateFromText("will launch in 14 days", pub).basis).toBe("relative_in_14_days");
    expect(parseDueDateFromText("will launch soon", pub)).toEqual({ dueDate: "2026-02-09", basis: "default_30d" });

    const predictions = extractPredictions({
      storyId: "st_1",
      clusterId: "cl_1",
      headline: "Mayor Jane Doe will open the new bridge by 12 March 2026",
      excerpt: "The council is expected to publish a plan by March 2026. The plan will launch soon.",
      publishedAt: pub,
    });
    expect(predictions).toHaveLength(3);
    const bridge = predictions.find((p) => p.claimText.includes("bridge"))!;
    expect(bridge).toMatchObject({ version: PREDICTION_TRACKING_VERSION, storyId: "st_1", clusterId: "cl_1", owner: "Mayor Jane Doe", dueDate: "2026-03-12", dueBasis: "explicit_day_month", status: "pending", resolution: null, outcomeLinks: [] });
    expect(bridge.predictionId).toMatch(/^pred_[a-z0-9]{16}$/);
    expect(bridge.condition).toContain("Resolve when evidence");
    expect(bridge.provenance.confidence).toBe(0.8);
    const plan = predictions.find((p) => p.claimText.includes("publish a plan"))!;
    expect(plan).toMatchObject({ dueDate: "2026-03-31", dueBasis: "month_end", owner: "unspecified", provenance: { confidence: 0.55 } });
    expect(extractPredictions({ storyId: "s", clusterId: "c", headline: "Council publishes annual budget", publishedAt: pub })).toEqual([]);
    expect(predictionStatusAt("2026-03-12", new Date("2026-03-11T00:00:00Z"))).toBe("pending");
    expect(predictionStatusAt("2026-03-12", new Date("2026-03-15T00:00:00Z"))).toBe("due");
    expect(predictionStatusAt("2026-03-12", new Date("2026-03-20T00:00:00Z"))).toBe("overdue");
    expect(predictionStatusAt("2026-03-12", new Date("2026-03-20T00:00:00Z"), true)).toBe("resolved");

    const atNow = new Date("2026-03-15T00:00:00.000Z");
    const refreshed = refreshPredictionStatuses(predictions, atNow);
    expect(refreshed.find((p) => p.claimText.includes("bridge"))!.status).toBe("due");
    expect(refreshed.find((p) => p.claimText.includes("publish a plan"))!.status).toBe("pending");
    expect(refreshed.find((p) => p.claimText.includes("launch soon"))!.status).toBe("overdue");
    const feed = buildPredictionFeed(predictions, atNow);
    expect(feed).toMatchObject({ version: PREDICTION_TRACKING_VERSION, generatedAt: atNow.toISOString(), counts: { total: 3, due: 1, overdue: 1, pending: 1, resolved: 0, resurfaced: 2 } });
    expect(feed.items.map((i) => i.dueDate)).toEqual(["2026-02-09", "2026-03-12"]);
    expect(feed.items.every((i) => typeof i.dueInDays === "number")).toBe(true);
    expect(feed.notes.join(" ")).toContain("resurface");

    const linked = linkPredictionOutcomes(predictions, [{ outcomeId: "art_bridge", storyId: "st_1", text: "Mayor Jane Doe opened the new bridge on schedule", publishedAt: "2026-03-12T10:00:00.000Z", resolution: "happened" }], atNow);
    expect(linked.links.length).toBe(3); // all predictions share storyId st_1
    const resolvedBridge = linked.predictions.find((p) => p.claimText.includes("bridge"))!;
    expect(resolvedBridge).toMatchObject({ status: "resolved", resolution: "happened", outcomeLinks: ["art_bridge"], resolvedAt: "2026-03-12T10:00:00.000Z" });
    const feedAfter = buildPredictionFeed(linked.predictions, atNow);
    expect(feedAfter.counts).toMatchObject({ resolved: 3, resurfaced: 0 });
    expect(feedAfter.resolved.map((p) => p.outcomeLinks[0])).toEqual(["art_bridge", "art_bridge", "art_bridge"]);
    const relink = linkPredictionOutcomes(linked.predictions, [{ outcomeId: "art_other", storyId: "st_1", text: "x", publishedAt: "2026-03-13T00:00:00.000Z" }], atNow);
    expect(relink.links).toEqual([]);
    const textLink = linkPredictionOutcomes(predictions, [{ outcomeId: "art_overlap", text: "Mayor Jane Doe will open the new bridge in March 2026 as planned", publishedAt: "2026-03-12T00:00:00.000Z" }], atNow);
    expect(textLink.links.some((l) => l.matchedBy === "text_overlap")).toBe(true);
  });
});

describe("Rumour taxonomy lifecycle (PRJ-5671)", () => {
  it("enforces transitions with timestamped evidence and requires fact-check/primary evidence for debunked", () => {
    expect(RUMOUR_LIFECYCLE_VERSION).toBe("rumour-lifecycle-v1");
    expect(RUMOUR_STATES).toEqual(["rumour", "corroborated", "contested", "debunked"]);
    let rec = createRumourRecord({ clusterId: "cl_rum", claim: "Council secretly sold the river", at: NOW });
    expect(rec).toMatchObject({ version: RUMOUR_LIFECYCLE_VERSION, state: "rumour", clusterId: "cl_rum" });
    expect(rec.rumourId).toMatch(/^rum_[a-z0-9]{16}$/);
    expect(rec.history).toHaveLength(1);
    expect(rec.history[0]).toMatchObject({ state: "rumour", rule: "initial_state", triggeringEvidenceIds: [] });
    const e1: RumourEvidence = { evidenceId: "ev1", kind: "corroboration", sourceClass: "publisher", sourceId: "src1", at: NOW.toISOString() };
    const e2: RumourEvidence = { evidenceId: "ev2", kind: "corroboration", sourceClass: "publisher", sourceId: "src2", at: NOW.toISOString() };
    rec = advanceRumourState(rec, [e1], new Date(NOW.getTime() + 1000));
    expect(rec.state).toBe("rumour");
    expect(rec.evidenceIds).toEqual(["ev1"]);
    expect(rec.history).toHaveLength(1);
    const same = advanceRumourState(rec, [e1], NOW);
    expect(same.evidenceIds).toEqual(["ev1"]);
    expect(same.history).toHaveLength(1);
    rec = advanceRumourState(rec, [e2], new Date(NOW.getTime() + 2000));
    expect(rec.state).toBe("corroborated");
    expect(rec.history).toHaveLength(2);
    expect(rec.history[1]).toMatchObject({ state: "corroborated", rule: "two_independent_corroborations", at: new Date(NOW.getTime() + 2000).toISOString() });
    expect(rec.history[1].triggeringEvidenceIds).toEqual(["ev1", "ev2"]);
    const contradiction: RumourEvidence = { evidenceId: "ev3", kind: "contradiction", sourceClass: "publisher", sourceId: "src3", at: NOW.toISOString() };
    rec = advanceRumourState(rec, [contradiction], new Date(NOW.getTime() + 3000));
    expect(rec.state).toBe("contested");
    expect(rec.history[2]).toMatchObject({ state: "contested", rule: "support_and_contradiction_conflict", triggeringEvidenceIds: ["ev1", "ev2", "ev3"] });
    const factFalse: RumourEvidence = { evidenceId: "ev4", kind: "fact_check", sourceClass: "fact_checker", sourceId: "fullfact", at: NOW.toISOString(), verdict: "false" };
    rec = advanceRumourState(rec, [factFalse], new Date(NOW.getTime() + 4000));
    expect(rec.state).toBe("debunked");
    expect(rec.history[3]).toMatchObject({ state: "debunked", rule: "fact_check_or_primary_debunk", triggeringEvidenceIds: ["ev4"] });
    const terminal = advanceRumourState(rec, [{ evidenceId: "ev5", kind: "corroboration", sourceClass: "publisher", sourceId: "src5", at: NOW.toISOString() }], new Date(NOW.getTime() + 5000));
    expect(terminal.state).toBe("debunked");
    expect(terminal.history).toHaveLength(4);

    // Weak/social debunk cannot debunk; primary false can.
    const fresh = createRumourRecord({ clusterId: "cl_2", claim: "Claim two", at: NOW });
    expect(validateRumourTransition("rumour", "debunked", [{ evidenceId: "bad", kind: "debunk", sourceClass: "social", sourceId: "x", at: NOW.toISOString(), verdict: "false" }])).toEqual({ ok: false, reason: "debunk_requires_fact_check_or_primary_evidence" });
    expect(validateRumourTransition("debunked", "corroborated", [])).toEqual({ ok: false, reason: "debunked_is_terminal" });
    const blocked = advanceRumourState(fresh, [{ evidenceId: "bad", kind: "debunk", sourceClass: "social", sourceId: "x", at: NOW.toISOString(), verdict: "false" }], NOW);
    expect(blocked.state).toBe("rumour");
    expect(blocked.blockedTransitions).toEqual([{ attempted: "debunked", reason: "debunk_requires_fact_check_or_primary_evidence", at: NOW.toISOString(), evidenceIds: ["bad"] }]);
    const primary = advanceRumourState(fresh, [{ evidenceId: "prim", kind: "primary", sourceClass: "primary_source", sourceId: "court", at: NOW.toISOString(), verdict: "false" }], NOW);
    expect(primary.state).toBe("debunked");
    const disputed = advanceRumourState(fresh, [{ evidenceId: "d1", kind: "fact_check", sourceClass: "fact_checker", sourceId: "fc", at: NOW.toISOString(), verdict: "disputed" }], NOW);
    expect(disputed.state).toBe("contested");
    const primarySupport = advanceRumourState(fresh, [{ evidenceId: "p1", kind: "primary", sourceClass: "primary_source", sourceId: "court", at: NOW.toISOString(), verdict: "supported" }], NOW);
    expect(primarySupport.state).toBe("corroborated");
    expect(primarySupport.history[1].rule).toBe("primary_source_supports");
  });
});

describe("Correction/retraction detection and propagation (PRJ-5677)", () => {
  it("detects notices and flags all downstream artefacts with blocking alerts for scheduled retraction memes", () => {
    expect(CORRECTION_PROPAGATION_VERSION).toBe("correction-propagation-v1");
    const retract = detectCorrectionNotice({ sourceId: "bbc-news", storyId: "st_1", clusterId: "cl_1", headline: "River plan approved", excerpt: "This article has been retracted pending review.", observedAt: NOW });
    expect(retract).toMatchObject({ detected: true, type: "retraction", severity: "critical", confidence: 0.95, reasons: ["retraction_notice:excerpt"], matchedFields: ["excerpt"] });
    expect(retract.provenance.inputHash).toMatch(/^[a-z0-9]{16}$/);
    const correction = detectCorrectionNotice({ sourceId: "bbc-news", storyId: "st_1", clusterId: "cl_1", headline: "Correction: River plan figure fixed", observedAt: NOW });
    expect(correction).toMatchObject({ detected: true, type: "correction", severity: "major", confidence: 0.88 });
    const changed = detectCorrectionNotice({ sourceId: "bbc-news", storyId: "st_1", clusterId: "cl_1", headline: "New headline wording", previousHeadline: "Old headline wording", observedAt: NOW });
    expect(changed).toMatchObject({ detected: true, type: "correction", severity: "minor", reasons: ["headline_changed"] });
    expect(detectCorrectionNotice({ sourceId: "bbc-news", storyId: "st_1", clusterId: "cl_1", headline: "Normal headline", body: "Ordinary reporting.", observedAt: NOW }).detected).toBe(false);

    const propagation = propagateCorrection({
      detection: retract,
      storyIds: ["st_2"],
      claimIds: ["claim_1", "claim_2"],
      summaryIds: ["sum_1"],
      memeDrafts: [
        { memeId: "meme_sched", storyId: "st_1", claimId: "claim_1", status: "scheduled" },
        { memeId: "meme_draft", clusterId: "cl_1", claimId: "claim_9", status: "draft" },
        { memeId: "meme_unrelated", storyId: "st_99", status: "scheduled" },
      ],
      now: NOW,
    });
    expect(propagation).toMatchObject({ version: CORRECTION_PROPAGATION_VERSION, createdAt: NOW.toISOString() });
    expect(propagation.flags).toEqual({ cluster: true, stories: ["st_1", "st_2"], claims: ["claim_1", "claim_2"], summaries: ["sum_1"], memes: ["meme_draft", "meme_sched"], allDownstreamFlagged: true });
    expect(propagation.targets).toMatchObject({ clusterId: "cl_1", storyIds: ["st_1", "st_2"], claimIds: ["claim_1", "claim_2"], summaryIds: ["sum_1"], memeIds: ["meme_draft", "meme_sched"] });
    expect(propagation.alerts.map((a) => `${a.memeId}:${a.code}:${a.blocking}`).sort()).toEqual(["meme_draft:correction_requires_meme_review:false", "meme_sched:retracted_claim_blocks_scheduled_meme:true"]);
    expect(propagation.alerts.find((a) => a.memeId === "meme_sched")).toMatchObject({ severity: "critical", claimId: "claim_1", action: "halt_publication_and_notify_owner" });
    expect(propagation.propagationId).toMatch(/^prop_[a-z0-9]{16}$/);
    const applied1 = applyCorrectionPropagation([], propagation);
    expect(applied1).toMatchObject({ created: true, duplicate: false });
    expect(applied1.all).toHaveLength(1);
    const applied2 = applyCorrectionPropagation(applied1.all, propagation);
    expect(applied2).toMatchObject({ created: false, duplicate: true, propagation });
    expect(applied2.all).toHaveLength(1);
    const corrProp = propagateCorrection({ detection: correction, claimIds: ["claim_1"], memeDrafts: [{ memeId: "meme_draft", storyId: "st_1", status: "draft" }], now: NOW });
    expect(corrProp.alerts.every((a) => !a.blocking && a.code === "correction_requires_meme_review")).toBe(true);
    const noneProp = propagateCorrection({ detection: detectCorrectionNotice({ sourceId: "s", storyId: "st_1", clusterId: "cl_1", headline: "Nothing", observedAt: NOW }), now: NOW });
    expect(noneProp.flags.allDownstreamFlagged).toBe(false);
    expect(noneProp.alerts).toEqual([]);
  });
});

describe("Fringe and conspiracy claim handling policy (PRJ-5676)", () => {
  it("labels/deprioritises fringe claims, pairs with verdicts and exempts debunking content", () => {
    expect(FRINGE_POLICY_VERSION).toBe("fringe-policy-v1");
    expect(FRINGE_CLAIM_POLICY.handling).toEqual({ labelRequired: true, deprioritiseInRanking: true, requireContextInBundle: true, neverClaimWithoutVerdict: true });
    expect(FRINGE_CLAIM_POLICY.examples.fringe).toContain("verdict");
    const noVerdict = assessFringeClaim({ claimId: "c1", text: "Claim: moon landing staged and chemtrails control weather" });
    expect(noVerdict).toMatchObject({ version: FRINGE_POLICY_VERSION, claimId: "c1", fringe: true, requiresVerdict: true, hasVerdict: false, verdict: null, rankPenalty: 35, deprioritise: true, label: "fringe_claim", exceptionApplied: false, bundlePolicy: { mustPairWithVerdict: true, display: "withheld_until_verdict", warning: "missing_verdict_fringe_claim_withheld" } });
    expect(noVerdict.signals).toEqual(expect.arrayContaining(["moon landing staged", "chemtrails"]));
    expect(noVerdict.confidence).toBeGreaterThan(0.6);
    const withVerdict = assessFringeClaim({ claimId: "c2", text: "5g causes illness claim", factCheckCategory: "false" });
    expect(withVerdict).toMatchObject({ fringe: true, hasVerdict: true, verdict: "false", bundlePolicy: { display: "claim_with_verdict", warning: null } });
    const exception = assessFringeClaim({ claimId: "c3", text: "Fact check: chemtrails claim is false", verdict: "false", isDebunkingContent: true });
    expect(exception).toMatchObject({ fringe: true, exceptionApplied: true, exception: "debunking_content", label: "debunking_context", rankPenalty: 0, deprioritise: false, requiresVerdict: false });
    const normal = assessFringeClaim({ claimId: "c4", text: "Council publishes annual road maintenance budget" });
    expect(normal).toMatchObject({ fringe: false, label: null, rankPenalty: 0, deprioritise: false, bundlePolicy: { display: "not_fringe", mustPairWithVerdict: false } });

    const ranked = rankWithFringePolicy([
      { id: "fringe_with_verdict", baseScore: 70, text: "chemtrails mind control", verdict: "false" },
      { id: "normal", baseScore: 60, text: "Council publishes budget" },
      { id: "fringe_no_verdict", baseScore: 65, text: "flat earth claim" },
      { id: "debunk", baseScore: 55, text: "Debunking chemtrails claim", isDebunkingContent: true, verdict: "false" },
    ]);
    expect(ranked.version).toBe(FRINGE_POLICY_VERSION);
    expect(ranked.items.map((i) => [i.rank, i.id, i.adjustedScore])).toEqual([[1, "normal", 60], [2, "debunk", 55], [3, "fringe_with_verdict", 35], [4, "fringe_no_verdict", 30]]);
    expect(ranked.items.find((i) => i.id === "fringe_with_verdict")).toMatchObject({ fringe: true, deprioritised: true, verdictPaired: true, display: "claim_with_verdict" });
    expect(ranked.items.find((i) => i.id === "debunk")).toMatchObject({ exceptionApplied: true, deprioritised: false, adjustedScore: 55, label: "debunking_context" });
    expect(ranked.items.find((i) => i.id === "fringe_no_verdict")).toMatchObject({ display: "withheld_until_verdict", verdictPaired: false });
    const custom = rankWithFringePolicy([{ id: "f", baseScore: 50, text: "flat earth" }], { penalty: 10 });
    expect(custom.items[0].adjustedScore).toBe(40);

    const bundle = buildFringeBundleView([
      { claimId: "b1", text: "chemtrails claim", verdict: null },
      { claimId: "b2", text: "flat earth claim", verdict: "false" },
      { claimId: "b3", text: "Debunking chemtrails claim", verdict: "false", isDebunkingContent: true },
      { claimId: "b4", text: "Council budget" },
    ], NOW);
    expect(bundle.items.find((i) => i.claimId === "b1")).toMatchObject({ display: "withheld_until_verdict", withheld: true, claimText: null, warning: "missing_verdict_fringe_claim_withheld" });
    expect(bundle.items.find((i) => i.claimId === "b2")).toMatchObject({ display: "claim_with_verdict", withheld: false, claimText: "flat earth claim", verdict: "false" });
    expect(bundle.items.find((i) => i.claimId === "b3")).toMatchObject({ label: "debunking_context", exceptionApplied: true });
    expect(bundle.items.find((i) => i.claimId === "b4")).toMatchObject({ display: "not_fringe", withheld: false });
    expect(bundle.notes.join(" ")).toContain("withheld until a verdict");
  });
});

describe("Claims/misinformation API + MCP + docs", () => {
  it("exposes predictions feed, policy metadata and MCP get_predictions; documents contracts", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const predictions = await sandbox.req("GET", "/api/v1/predictions");
    expect(predictions.status).toBe(200);
    expect(predictions.json).toMatchObject({ version: PREDICTION_TRACKING_VERSION, generatedAt: NOW.toISOString(), endpoint: "GET /api/v1/predictions", includeResolved: false });
    expect(typeof predictions.json.predictionsConsidered).toBe("number");
    expect(Array.isArray(predictions.json.items)).toBe(true);
    const policy = await sandbox.req("GET", "/api/v1/claims/misinformation-policy");
    expect(policy.status).toBe(200);
    expect(policy.json).toMatchObject({ version: "claims-misinformation-policy-v1", quoteVerification: { version: QUOTE_VERIFICATION_VERSION }, predictionTracking: { version: PREDICTION_TRACKING_VERSION }, rumourLifecycle: { version: RUMOUR_LIFECYCLE_VERSION, states: RUMOUR_STATES }, correctionPropagation: { version: CORRECTION_PROPAGATION_VERSION }, fringePolicy: { version: FRINGE_POLICY_VERSION } });
    const list = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
    expect(list.json.result.tools.some((t: any) => t.name === "get_predictions")).toBe(true);
    const call = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_predictions", arguments: {} } } });
    expect(call.status).toBe(200);
    expect(call.json.result.isError).toBe(false);
    expect(call.json.result.structuredContent).toMatchObject({ version: PREDICTION_TRACKING_VERSION, endpoint: "GET /api/v1/predictions" });

    const doc = readFileSync(path.join(root, "docs/ops/CLAIMS_QUOTES_PREDICTIONS_MISINFORMATION.md"), "utf8");
    for (const term of ["PRJ-5657", "PRJ-5658", "PRJ-5671", "PRJ-5677", "PRJ-5676", "quote-verification-v1", "prediction-tracking-v1", "rumour-lifecycle-v1", "correction-propagation-v1", "fringe-policy-v1", "verifyVerbatimQuotes", "evaluateQuoteAttribution", "extractPredictions", "parseDueDateFromText", "buildPredictionFeed", "linkPredictionOutcomes", "GET /api/v1/predictions", "get_predictions", "createRumourRecord", "advanceRumourState", "validateRumourTransition", "detectCorrectionNotice", "propagateCorrection", "retracted_claim_blocks_scheduled_meme", "FRINGE_CLAIM_POLICY", "assessFringeClaim", "rankWithFringePolicy", "buildFringeBundleView", "withheld_until_verdict", "Limitations"]) expect(doc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5657", "PRJ-5658", "PRJ-5671", "PRJ-5677", "PRJ-5676", "quote-verification-v1", "prediction-tracking-v1", "rumour-lifecycle-v1", "correction-propagation-v1", "fringe-policy-v1", "CLAIMS_QUOTES_PREDICTIONS_MISINFORMATION.md"]) expect(changelog).toContain(term);
  });
});
