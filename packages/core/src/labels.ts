import type { ScoreSignal, Story, StoryCluster } from "@biaslens/shared";
import { headlineSupport, headlineSupportMeaning } from "./headlineSupport";

/** Explains misinformation/uncertainty labels strictly from signals that actually fired (PRJ-5678). */
export const LABEL_VERSION = "labels-v2";

export interface CitedSignal {
  type: string;
  value?: number;
  evidence?: string;
}

export interface ExplainedLabel {
  id: string;
  label: string;
  explanation: string;
  severity: "info" | "caution" | "warning";
  citedSignals: CitedSignal[];
  links: { label: string; url: string }[];
  labelVersion: string;
}

function cite(s: ScoreSignal): CitedSignal {
  return {
    type: s.type,
    ...(typeof s.value === "number" ? { value: s.value } : {}),
    ...(s.evidence ? { evidence: s.evidence } : {}),
  };
}

/** All signals that fired for a story (+ cluster status signals), used by label audits. */
export function collectFiredSignals(story: Story, cluster?: StoryCluster): CitedSignal[] {
  const out: CitedSignal[] = [];
  const scores = story.scores;
  if (scores) {
    out.push(...(scores.risk.flags ?? []).map(cite));
    out.push(...(scores.virality.signals ?? []).map(cite));
    out.push(...(scores.memeability.signals ?? []).map(cite));
    out.push(...(scores.freshness.signals ?? []).map(cite));
    out.push(...(scores.bias.signals ?? []).map(cite));
    if (scores.sensationalism) out.push(...(scores.sensationalism.signals ?? []).map(cite));
  }
  if (cluster?.statusSignals) {
    out.push({
      type: "cluster_status",
      value: cluster.statusSignals.burstScore,
      evidence: `lifecycle=${cluster.lifecycle}; cadence=${cluster.statusSignals.updateCadencePerHour}/h; resolution=${cluster.statusSignals.resolutionSignal}`,
    });
  }
  if (story.satire?.isSatire) {
    out.push({
      type: "satire_classifier",
      value: Math.round(story.satire.confidence * 100),
      evidence: `${story.satire.kind}: ${story.satire.evidence.join("; ")}`,
    });
  }
  out.push(...supportSignals(story));
  return out;
}

/** Where the headline goes further than the outlet's own summary (PRJ-5675). */
const supportSignals = (story: Story): CitedSignal[] =>
  headlineSupport(story.title, story.excerpt, story.language).issues.map((i) => ({ type: `headline_support_${i.kind}`, evidence: `"${i.element}" in the headline. The summary: "${i.summarySays}"` }));

const MISINFO_RISK_LABELS: Record<string, { id: string; label: string; severity: ExplainedLabel["severity"]; lead: string }> = {
  health_misinfo: {
    id: "health_misinformation",
    label: "Health misinformation claim signals",
    severity: "warning",
    lead: "Health-misinformation risk flag fired",
  },
  election_integrity: {
    id: "election_misinformation",
    label: "Election-integrity claim signals",
    severity: "warning",
    lead: "Election-integrity risk flag fired",
  },
  prompt_injection: {
    id: "prompt_injection_screened",
    label: "Prompt-injection text screened",
    severity: "caution",
    lead: "Prompt-injection risk flag fired",
  },
  defamation_legal: {
    id: "legal_uncertainty",
    label: "Legal / allegation uncertainty",
    severity: "caution",
    lead: "Legal-uncertainty risk flag fired",
  },
};

/**
 * Build label explanations for a story (and optional cluster) citing only fired signals.
 * Every citedSignals entry corresponds to a real signal in the story score or cluster status.
 */
export function explainStoryLabels(
  story: Story,
  cluster?: StoryCluster,
  opts: { baseUrl?: string } = {},
): ExplainedLabel[] {
  const labels: ExplainedLabel[] = [];
  const seen = new Set<string>();
  const base = (opts.baseUrl ?? "https://biaslens.humza.website").replace(/\/$/, "");
  const links = [
    { label: "Methodology: how labels work", url: `${base}/#methodology` },
    { label: "Full evidence for this story", url: `${base}/api/v1/stories/${story.id}?mode=full` },
  ];
  const add = (label: Omit<ExplainedLabel, "links" | "labelVersion">) => {
    if (seen.has(label.id)) return;
    seen.add(label.id);
    labels.push({ ...label, links, labelVersion: LABEL_VERSION });
  };
  const support = supportSignals(story);
  if (support.length) {
    const first = headlineSupport(story.title, story.excerpt, story.language).issues[0]!;
    add({
      id: "headline_goes_further",
      label: "Headline says more than the summary",
      explanation: `The headline says "${first.element}". ${headlineSupportMeaning(first.kind)} The full article may back it, so check before sharing.`,
      severity: "caution",
      citedSignals: support,
    });
  }
  const scores = story.scores;
  if (scores) {
    // 1) Risk-flag based misinformation/uncertainty labels (each cites the exact fired flag)
    for (const flag of scores.risk.flags) {
      const def = MISINFO_RISK_LABELS[flag.type];
      if (!def) continue;
      const term = flag.evidence ? ` on "${flag.evidence}"` : "";
      add({
        id: def.id,
        label: def.label,
        explanation: `${def.lead}${term} (weight ${flag.value ?? 0}); score as an estimate, verify against primary sources before sharing.`,
        severity: def.severity,
        citedSignals: [cite(flag)],
      });
    }
    // 2) Single-source unverified claim label from the virality penalty signal
    const viralitySignals = scores.virality.signals ?? [];
    const singleSource = viralitySignals.find((s) => s.type === "single_source_penalty");
    if (singleSource) {
      const distinct = viralitySignals.find((s) => s.type === "distinct_sources");
      add({
        id: "single_source_unverified",
        label: "Single-source / unverified claim",
        explanation: `Virality penalty of ${singleSource.value ?? 0} applied because only ${distinct?.value ?? 1} outlet picked this up: ${singleSource.evidence ?? "single-source story"}.`,
        severity: "info",
        citedSignals: [cite(singleSource), ...(distinct ? [cite(distinct)] : [])],
      });
    }
    // 3) Language handling labels
    for (const s of scores.bias.signals ?? []) {
      if (s.type === "language_gate") {
        add({
          id: "non_english_framing_skipped",
          label: "Non-English framing model not applied",
          explanation: `English framing cue model skipped (${s.evidence ?? "language_gate"}); lean estimate is withheld rather than mis-scored.`,
          severity: "info",
          citedSignals: [cite(s)],
        });
      }
      if (s.type === "language_low_confidence") {
        add({
          id: "language_low_confidence",
          label: "Language detection low confidence",
          explanation: `Language detection was low confidence (${s.evidence ?? "mixed or short text"}); bias confidence is capped.`,
          severity: "caution",
          citedSignals: [cite(s)],
        });
      }
    }
    // 4) Emotional charge capped under factual uncertainty
    const cap = (scores.memeability.signals ?? []).find((s) => s.type === "sensationalism_capped_uncertainty");
    if (cap) {
      add({
        id: "emotional_charge_capped",
        label: "Sensationalism capped for uncertainty",
        explanation: `Sensationalism contribution to memeability capped at ${cap.value ?? 0} because a factual-uncertainty flag fired.`,
        severity: "info",
        citedSignals: [cite(cap)],
      });
    }
  }
  // 4b) Satire/parody label (excluded from factual corroboration) (PRJ-5674)
  if (story.satire?.isSatire) {
    add({
      id: "satire",
      label: "Satire / parody",
      explanation: `Satire classification (${story.satire.kind}, confidence ${story.satire.confidence}): ${story.satire.evidence.join("; ") || "registry match"}; excluded from factual corroboration.`,
      severity: "info",
      citedSignals: [
        {
          type: "satire_classifier",
          value: Math.round(story.satire.confidence * 100),
          evidence: `${story.satire.kind}: ${story.satire.evidence.join("; ")}`,
        },
      ],
    });
  }
  // 5) Developing-story label from cluster status signals (only when they fired)
  if (cluster && cluster.statusSignals && (cluster.lifecycle === "breaking" || cluster.lifecycle === "developing")) {
    add({
      id: "developing_story",
      label: cluster.lifecycle === "breaking" ? "Breaking story" : "Developing story",
      explanation: `Cluster status is ${cluster.lifecycle} (burst ${cluster.statusSignals.burstScore}, cadence ${cluster.statusSignals.updateCadencePerHour}/h, resolution signal ${cluster.statusSignals.resolutionSignal}); details may change.`,
      severity: "caution",
      citedSignals: [
        {
          type: "cluster_status",
          value: cluster.statusSignals.burstScore,
          evidence: `lifecycle=${cluster.lifecycle}; cadence=${cluster.statusSignals.updateCadencePerHour}/h; resolution=${cluster.statusSignals.resolutionSignal}`,
        },
      ],
    });
  }
  return labels;
}
