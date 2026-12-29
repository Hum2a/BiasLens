/**
 * Worked examples: three end-to-end agent personas against offline sandbox seed data (PRJ-5931).
 * Usage: npm run examples:agents [-- --json]
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createSandbox, SANDBOX_NOTE, SANDBOX_NOW_ISO } from "../apps/api/src/sandbox";

export const AGENT_EXAMPLES_VERSION = "agent-examples-v1";

// In --json mode keep stdout machine-readable by dropping the app's structured api_call access logs.
const originalConsoleLog = console.log.bind(console);
if (process.argv.includes("--json")) {
  console.log = (...args: unknown[]) => {
    if (typeof args[0] === "string" && args[0].startsWith('{"event":"api_call"')) return;
    originalConsoleLog(...args);
  };
}

async function breakingNewsPicker() {
  const s = await createSandbox();
  const keys = s.keys;
  const pick = await s.req("POST", "/api/v1/pick", { key: keys.agent, body: { preset: "breaking", mode: "compact" } });
  if (pick.status !== 200) throw new Error(`breaking pick failed ${pick.status}: ${pick.text.slice(0, 160)}`);
  const story = pick.json.story;
  const variant = pick.json.brief.captionDrafts[0];
  const lint = await s.req("POST", "/api/v1/captions/validate", { body: { text: variant.text, sourceUrl: story.url } });
  const claim = await s.req("POST", `/api/v1/stories/${story.id}/claim`, { key: keys.agent, body: { intent: "meme" } });
  if (claim.status !== 200) throw new Error(`claim failed ${claim.status}`);
  const handoff = await s.req("POST", "/api/v1/handoff", {
    key: keys.agent,
    body: { storyId: story.id, claimId: claim.json.claimId, format: "headline-remix", captionVariantId: variant.variantId },
  });
  if (handoff.status !== 200) throw new Error(`handoff failed ${handoff.status}: ${handoff.text.slice(0, 160)}`);
  const feedback = await s.req("POST", "/api/v1/feedback", {
    key: keys.agent,
    body: {
      storyId: story.id,
      claimId: claim.json.claimId,
      reasonCode: "great",
      outcome: "posted",
      postedUrl: "https://meme.humza.website/p/breaking-example-1",
      captionVariantId: variant.variantId,
      captionStyle: variant.style,
      note: "breaking-news picker example",
    },
  });
  if (feedback.status !== 200) throw new Error(`feedback failed ${feedback.status}`);
  return {
    persona: "breaking-news-picker",
    goal: "Pick a fresh breaking story, ship a safe caption and report the posted outcome.",
    ok: Boolean(lint.json?.ok && handoff.json?.handoffId && feedback.json?.recorded && feedback.json?.claimStatus === "converted"),
    steps: ["pick_for_meme(breaking)", "validate caption variant", "claim_story", "handoff(captionVariantId)", "submit_feedback(posted)"],
    seed: { stories: s.pipeline.stories.length, clusters: s.pipeline.clusters.length },
    storyId: story.id,
    headline: story.title,
    format: "headline-remix",
    captionVariantId: variant.variantId,
    captionStyle: variant.style,
    caption: variant.text,
    lintOk: Boolean(lint.json?.ok),
    handoffId: handoff.json?.handoffId,
    deepLinkIssued: Boolean(handoff.json?.deepLink),
    feedbackRecorded: Boolean(feedback.json?.recorded),
    claimStatus: feedback.json?.claimStatus ?? null,
  };
}

async function evergreenBatchPlanner() {
  const s = await createSandbox();
  const keys = s.keys;
  const search = await s.req("GET", "/api/v1/stories?limit=10&mode=compact");
  if (search.status !== 200) throw new Error(`search failed ${search.status}`);
  // Batch planner only picks low-risk stories; high-risk/blocked stories are skipped.
  const safeItems = search.json.items.filter((it: any) => (it.story.scores?.risk ?? 100) < 60);
  const storyIds = safeItems.slice(0, 3).map((it: any) => it.story.id);
  if (storyIds.length < 3) throw new Error("sandbox seed did not return 3 low-risk stories");
  const batch = await s.req("POST", "/api/v1/claims/batch", { key: keys.agent, body: { storyIds, intent: "meme" } });
  if (batch.status !== 200) throw new Error(`claim batch failed ${batch.status}: ${batch.text.slice(0, 160)}`);
  if (batch.json.failed !== 0) throw new Error(`claim batch had failed items: ${JSON.stringify(batch.json.results?.filter((r: any) => !r.ok))}`);
  const planned: any[] = [];
  for (let i = 0; i < storyIds.length; i++) {
    const id = storyIds[i];
    const brief = await s.req("GET", `/api/v1/stories/${id}/brief?preset=wholesome&mode=compact`);
    const b = brief.json?.brief ?? brief.json;
    const variant = b.captionDrafts[0];
    const lint = await s.req("POST", "/api/v1/captions/validate", { body: { text: variant.text, sourceUrl: b.source?.url } });
    const feedback = await s.req("POST", "/api/v1/feedback", {
      key: keys.agent,
      body: { storyId: id, reasonCode: "great", outcome: "draft", note: `batch planner row ${i + 1}`, captionVariantId: variant.variantId, captionStyle: variant.style },
    });
    planned.push({
      storyId: id,
      headline: b.headline,
      captionVariantId: variant.variantId,
      captionStyle: variant.style,
      caption: variant.text,
      lintOk: Boolean(lint.json?.ok),
      feedbackRecorded: Boolean(feedback.json?.recorded),
    });
  }
  return {
    persona: "evergreen-batch-planner",
    goal: "Plan a small batch of non-time-critical drafts from search without spamming claims.",
    ok: planned.length === 3 && planned.every((p) => p.lintOk && p.feedbackRecorded) && batch.json.failed === 0,
    steps: ["search_stories", "claim_batch", "get brief per story", "validate caption variants", "submit_feedback(draft)"],
    seed: { stories: s.pipeline.stories.length, clusters: s.pipeline.clusters.length },
    requested: batch.json.requested,
    claimed: batch.json.claimed,
    reused: batch.json.reused,
    failed: batch.json.failed,
    planned,
  };
}

async function cautiousReviewer() {
  const s = await createSandbox();
  const keys = s.keys;
  const review = await s.req("GET", "/api/v1/admin/review", { key: keys.admin });
  if (review.status !== 200) throw new Error(`review queue failed ${review.status}`);
  const riskyCaptionAttempt = "Chancellor is a clown slams rivals and Donald Trump backs him";
  const riskyLint = await s.req("POST", "/api/v1/captions/validate", { body: { text: riskyCaptionAttempt } });
  const safeCaption = "Framing check: compare how outlets told this story. #news";
  const safeLint = await s.req("POST", "/api/v1/captions/validate", { body: { text: safeCaption } });
  const search = await s.req("GET", "/api/v1/stories?limit=1&mode=compact");
  const storyId = search.json.items[0]?.story?.id;
  const report = await s.req("POST", `/api/v1/stories/${storyId}/report`, {
    key: keys.agent,
    body: { issue: "unsafe", note: "cautious reviewer example: caption lint caught personal name/loaded language" },
  });
  const violationCodes = (riskyLint.json?.violations ?? []).map((v: any) => v.code);
  return {
    persona: "cautious-reviewer",
    goal: "Check the flagged queue and caption lint before posting; replace risky copy with a safe draft and report issues.",
    ok: riskyLint.status === 200 && riskyLint.json?.ok === false && violationCodes.length > 0 && safeLint.json?.ok === true && report.status === 200,
    steps: ["admin review queue", "lint risky caption attempt (caught)", "lint safe fallback caption", "report_story_issue(unsafe)"],
    seed: { stories: s.pipeline.stories.length, clusters: s.pipeline.clusters.length },
    reviewedFlaggedClusters: review.json?.counts?.flaggedClusters ?? 0,
    riskyExample: {
      captionAttempt: riskyCaptionAttempt,
      lintOk: Boolean(riskyLint.json?.ok),
      caught: riskyLint.json?.ok === false,
      violationCodes,
      violations: riskyLint.json?.violations ?? [],
    },
    safeCaption,
    safeLintOk: Boolean(safeLint.json?.ok),
    reportedStoryId: storyId,
    reportRecorded: report.json?.recorded ?? report.status === 200,
  };
}

export async function runAgentExamples() {
  const personas: any[] = [];
  const runners = [breakingNewsPicker, evergreenBatchPlanner, cautiousReviewer];
  for (const run of runners) {
    try {
      personas.push(await run());
    } catch (err) {
      personas.push({ persona: run.name, ok: false, error: (err as Error).message });
    }
  }
  const risky = personas.find((p) => p.persona === "cautious-reviewer");
  return {
    version: AGENT_EXAMPLES_VERSION,
    seed: { now: SANDBOX_NOW_ISO, note: SANDBOX_NOTE },
    personas,
    riskyExampleLintCaught: Boolean(risky?.riskyExample?.caught),
    allPassed: personas.length === 3 && personas.every((p) => p.ok) && Boolean(risky?.riskyExample?.caught),
  };
}

const isMain = Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const result = await runAgentExamples();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`agent examples (${result.version}) — ${result.allPassed ? "PASS" : "FAIL"} against sandbox seed data`);
    for (const p of result.personas as any[]) {
      console.log(`- ${p.persona}: ${p.ok ? "PASS" : "FAIL"}${p.headline ? ` | ${p.headline}` : ""}${p.caption ? ` | caption: ${p.caption}` : ""}`);
      if (p.persona === "cautious-reviewer") console.log(`  risky lint caught=${p.riskyExample?.caught} codes=${(p.riskyExample?.violationCodes ?? []).join(",")}`);
    }
  }
  if (!result.allPassed) process.exit(1);
}
