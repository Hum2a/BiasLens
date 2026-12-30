/** Meme-agent summary variants: hook, context, safe angle/risk notes (PRJ-5647). Suggestions only. */
import type { Story, StoryCluster, SummaryVariants } from "@biaslens/shared";

export const SUMMARY_VARIANTS_VERSION = "variants-v1";

const SENSITIVE_EVENT_TERMS = [
  "killed", "dead", "death", "died", "victims", "victim", "children", "child", "abuse", "attack", "tragedy", "tragic",
  "funeral", "injured", "missing", "hospital", "shooting", "stabbing", "suicide", "self-harm", "rape", "sexual",
];
/** Words that mark a death, an injury or abuse. */
export const sensitiveTermsIn = (text: string): string[] => SENSITIVE_EVENT_TERMS.filter((t) => new RegExp(`(?:^|[^a-z])${t}(?:$|[^a-z])`, "i").test(text));
const MISINFO_FLAGS = new Set(["health_misinfo", "election_integrity"]);

/**
 * Build hook/context/safe-angle variants from metadata only. Context and safe angle never invent punchlines
 * or new facts; risk notes fire on risk flags, hard risk and sensitive/tragedy terms.
 */
export function buildSummaryVariants(input: {
  story: Story;
  cluster: StoryCluster;
  sourceNameBySource?: Record<string, string>;
  now?: Date;
}): SummaryVariants {
  const { story, cluster } = input;
  const now = input.now ?? new Date();
  const sourceName = input.sourceNameBySource?.[story.sourceId] ?? story.sourceId;
  const excerpt = (story.excerpt ?? "").trim();
  const flags = story.scores?.risk.flags ?? [];
  const flagTypes = [...new Set(flags.map((f) => f.type))];
  const riskScore = story.scores?.risk.score ?? cluster.scores?.risk ?? 0;
  const hay = `${story.title} ${excerpt}`.toLowerCase();
  const sensitiveTerms = sensitiveTermsIn(hay);
  const riskNotes: string[] = [];
  if (flagTypes.length) {
    const terms = [...new Set(flags.map((f) => f.term).filter((t): t is string => Boolean(t)))].slice(0, 4);
    riskNotes.push(`Risk flags: ${flagTypes.join(", ")}${terms.length ? ` (terms: ${terms.join(", ")})` : ""}.`);
  }
  if (riskScore >= 60) {
    riskNotes.push("Human review required: risk score >= 60; do not post without approval and an override reason.");
  }
  if (sensitiveTerms.length) {
    riskNotes.push(`Sensitive/tragedy topic (${sensitiveTerms.slice(0, 4).join(", ")}): avoid victim names, graphic detail or blame; human review before posting.`);
  }
  if (flagTypes.some((t) => MISINFO_FLAGS.has(t))) {
    riskNotes.push("Health/election misinformation signals present: do not amplify unverified claims; link to primary sources.");
  }
  const distinctSources = cluster.sourceIds?.length ?? new Set([story.sourceId]).size;

  // Hook = the absurd/relatable core, kept strictly to the headline (no invented facts).
  const hook = `Headline hook (suggestion): ${story.title}`;
  // Context = verbatim metadata excerpt (or headline when no excerpt) + coverage count.
  const contextQuote = excerpt || story.title;
  const context = `Context: ${sourceName} reports: "${contextQuote}"${distinctSources > 1 ? ` (${distinctSources} sources cover this cluster)` : ""}.`;

  // Safe angle: risk-aware guidance, never a punchline.
  const hardBlock = riskScore >= 85 || riskScore >= 60;
  const misinfo = flagTypes.some((t) => MISINFO_FLAGS.has(t));
  const sensitive = sensitiveTerms.length > 0;
  let safeAngle: string;
  if (hardBlock || sensitive) {
    safeAngle = `Safe angle: avoid graphic or victim detail and stick to the attributed headline from ${sourceName}; obtain human review before drafting a meme.`;
  } else if (misinfo) {
    safeAngle = `Safe angle: frame the uncertainty or the wording contrast only, cite ${sourceName}, and never repeat the claim as fact.`;
  } else {
    safeAngle = `Safe angle: compare how outlets framed the same reported facts, quote only attributed headlines from ${sourceName} and ${distinctSources} source(s), and avoid personal names in automated captions.`;
  }
  return {
    version: SUMMARY_VARIANTS_VERSION,
    suggestionsOnly: true,
    hook,
    context,
    safeAngle,
    riskNotes,
    provenance: {
      version: SUMMARY_VARIANTS_VERSION,
      rule: "deterministic metadata-only variants: hook=headline template; context=verbatim excerpt/title; safeAngle=risk-aware guidance",
      computedAt: now.toISOString(),
      inputs: [story.id, cluster.id, ...flagTypes],
    },
  };
}
