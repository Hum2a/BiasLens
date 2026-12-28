import {
  CAPTION_POLICY,
  CONTRACT_VERSION,
  RUBRIC_VERSION,
  validateCaption,
  type MemeBrief,
  type PresetName,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import { idFromHash } from "./hash";
import { computeCueScores } from "./scoring";

export interface BriefOptions {
  story: Story;
  cluster: StoryCluster;
  members: Story[];
  sourceNameBySource?: Record<string, string>;
  preset?: PresetName;
  claimId?: string | null;
  handoffId?: string | null;
  now?: Date;
  deepLinkBase?: string;
}

export interface BuiltBrief {
  brief: MemeBrief;
  handoffPayload: MemeBrief;
}

export function buildMemeBrief(opts: BriefOptions): BuiltBrief {
  const now = opts.now ?? new Date();
  const story = opts.story;
  const cluster = opts.cluster;
  const preset = opts.preset ?? "meme-hunt";
  const sourceName = opts.sourceNameBySource?.[story.sourceId] ?? story.sourceId;
  const url = story.canonicalUrl || story.url;
  const scores = cluster.scores ?? { virality: 0, memeability: 0, freshness: 0, risk: 0, diversity: 0 };
  const repScores = story.scores;
  const derived = computeCueScores(story.title, story.excerpt);
  const riskScore = scores.risk;
  const riskLevel: MemeBrief["risk"]["level"] = riskScore >= 85 ? "blocked" : riskScore >= 60 ? "high" : riskScore >= 30 ? "medium" : "low";

  const biasScore = cluster.bias.median;
  const biasConfidence = repScores?.bias.confidence ?? 0.25;
  const otherHeadlines = opts.members
    .filter((m) => m.id !== story.id && m.clusterId === cluster.id)
    .slice(0, 4)
    .map((m) => ({ sourceName: opts.sourceNameBySource?.[m.sourceId] ?? m.sourceId, headline: m.title, url: m.canonicalUrl || m.url }));

  const angles: MemeBrief["angles"] = [];
  const cautious = riskScore >= 60;
  if (otherHeadlines.length > 0 || cluster.sourceIds.length > 1) {
    angles.push({
      id: "contrast",
      label: "Same story, different headlines",
      description: "Show how outlets framed the same story differently, side by side, with outlet names.",
      safety: cautious ? "caution" : "safe",
    });
  }
  if (derived.absurdity >= 40 || cluster.topics.includes("weird")) {
    angles.push({
      id: "deadpan",
      label: "Deadpan absurdity",
      description: "Play the straight headline against an everyday reaction or mock-serious treatment.",
      safety: cautious ? "caution" : "safe",
    });
  }
  if (derived.fandom >= 30) {
    angles.push({
      id: "lore",
      label: "Lore drop",
      description: "Lean into fandom knowledge with a deep-cut reference while staying accurate to the headline.",
      safety: cautious ? "caution" : "safe",
    });
  }
  if (derived.relatability >= 40) {
    angles.push({
      id: "relatable",
      label: "Everyday relatability",
      description: "Connect the story to a familiar everyday situation (commute, rent, work, weather).",
      safety: cautious ? "caution" : "safe",
    });
  }
  if (derived.positivity >= 30 && riskScore < 30) {
    angles.push({
      id: "wholesome",
      label: "Wholesome spin",
      description: "Keep the tone warm and celebratory without inventing details.",
      safety: "safe",
    });
  }
  if (angles.length === 0) {
    angles.push({
      id: "headline-remix",
      label: "Headline remix",
      description: "Pair the original headline with a simple reaction caption or visual contrast.",
      safety: cautious ? "caution" : riskScore >= 30 ? "satire" : "safe",
    });
  }

  const facts: MemeBrief["facts"] = [
    { text: story.title, citation: { sourceId: story.sourceId, url, field: "headline" } },
  ];
  if (story.excerpt && story.excerpt.trim()) {
    facts.push({ text: story.excerpt.trim(), citation: { sourceId: story.sourceId, url, field: "excerpt" } });
  }

  const formatSet = new Set<string>();
  for (const a of angles.slice(0, 3)) {
    if (a.id === "contrast") {
      formatSet.add("headline-remix");
      formatSet.add("two-panel-pov");
    } else if (a.id === "deadpan") {
      formatSet.add("reaction-caption");
      formatSet.add("headline-remix");
    } else if (a.id === "lore") {
      formatSet.add("lore-card");
      formatSet.add("tier-list");
    } else if (a.id === "relatable") {
      formatSet.add("two-panel-pov");
      formatSet.add("before-after");
    } else if (a.id === "wholesome") {
      formatSet.add("reaction-caption");
    } else {
      formatSet.add("headline-remix");
    }
  }
  const suggestedFormats = [...formatSet].slice(0, 5);

  const attributionLine = `Source: ${sourceName} — ${url}`;
  const sourceCredit = `Headline via ${sourceName}`;
  const injectionFlagged = (story.scores?.risk.flags ?? []).some((f) => f.type === "prompt_injection");
  const candidates: { style: string; text: string }[] = [
    { style: "deadpan", text: "No notes. Just the headline." },
    { style: "contrast", text: "Same story, different headlines. The framing is the meme. #news" },
    ...(injectionFlagged ? [] : [{ style: "plain", text: `Reported plainly: ${story.title}` }]),
    { style: "today", text: "The news cycle has outdone itself again today. #news" },
  ];
  const captionDrafts: MemeBrief["captionDrafts"] = [];
  for (const c of candidates) {
    if (captionDrafts.length >= 3) break;
    const v = validateCaption(c.text, { sourceUrl: url, allowSourceUrl: false });
    if (v.ok) captionDrafts.push({ text: c.text, style: c.style, passesGuardrails: true });
  }
  if (captionDrafts.length === 0) {
    const fallback = "When the news writes its own caption. #news";
    const v = validateCaption(fallback, { sourceUrl: url, allowSourceUrl: false });
    captionDrafts.push({ text: fallback, style: "fallback", passesGuardrails: v.ok });
  }

  const rightFlags = story.scores?.risk.flags ?? [];
  const riskFlagNames = [...new Set(rightFlags.map((f) => f.type))];

  const allowedAssetSources: MemeBrief["rights"]["allowedAssetSources"] = ["original", "cc0", "generated"];
  if (story.rights.imageRights === "licensed") allowedAssetSources.push("licensed");
  if (story.rights.imageRights === "owned" || story.rights.imageRights === "cc0") allowedAssetSources.push("owned");

  const generatedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 6 * 3600_000).toISOString();
  const briefId = idFromHash("br", `${story.id}|${preset}|${opts.claimId ?? "none"}|${Math.floor(now.getTime() / 3600_000)}`, 12);
  const brief: MemeBrief = {
    contractVersion: CONTRACT_VERSION,
    briefId,
    storyId: story.id,
    clusterId: cluster.id,
    generatedAt,
    expiresAt,
    headline: story.title,
    source: { sourceId: story.sourceId, name: sourceName, url, attributionLine },
    excerpt: story.excerpt ?? null,
    framing: {
      bias: biasScore,
      confidence: biasConfidence,
      spread: cluster.bias.spread,
      otherHeadlines,
    },
    scores: {
      virality: scores.virality,
      memeability: scores.memeability,
      freshness: scores.freshness,
      risk: riskScore,
    },
    angles,
    facts,
    captionDrafts,
    suggestedFormats,
    risk: {
      level: riskLevel,
      flags: riskFlagNames,
      requiresReview: riskScore >= 60,
      allowRiskyRequired: riskScore >= 60,
    },
    rights: {
      headlineUse: "quote_with_attribution",
      excerptMaxChars: story.rights.excerptLimit,
      imageRights: story.rights.imageRights,
      allowedAssetSources,
    },
    attributionLine,
    sourceCredit,
    altText: `Text-only meme card: "${story.title}" — via ${sourceName}`,
    provenance: {
      storyId: story.id,
      clusterId: cluster.id,
      briefId,
      claimId: opts.claimId ?? null,
      handoffId: opts.handoffId ?? null,
      rubricVersion: repScores?.rubricVersion ?? RUBRIC_VERSION,
      preset,
    },
    captionPolicy: CAPTION_POLICY,
  };

  if (opts.deepLinkBase) {
    const token = idFromHash("ho", `${briefId}|${opts.handoffId ?? "draft"}`, 16);
    brief.deepLink = `${opts.deepLinkBase}?handoff=${token}`;
  }
  if (opts.handoffId) brief.handoffId = opts.handoffId;

  const handoffPayload: MemeBrief = {
    ...brief,
    handoffId: opts.handoffId ?? briefId,
    provenance: { ...brief.provenance, handoffId: opts.handoffId ?? briefId },
  };
  return { brief, handoffPayload };
}

export function attachHandoff(brief: MemeBrief, handoffId: string, deepLinkBase?: string): MemeBrief {
  const token = idFromHash("ho", `${handoffId}|${brief.briefId}`, 16);
  return {
    ...brief,
    handoffId,
    provenance: { ...brief.provenance, handoffId },
    deepLink: deepLinkBase ? `${deepLinkBase}?handoff=${token}` : brief.deepLink,
  };
}
