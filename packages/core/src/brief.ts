import {
  CAPTION_POLICY,
  CONTRACT_VERSION,
  RUBRIC_VERSION,
  ABSURDITY_CUES,
  BRIEF_IMAGES_VERSION,
  freeImageSearches,
  isUsableImageRights,
  type BriefImages,
  validateCaption,
  filterPublishableTemplates,
  isTemplatePublishable,
  suggestFormatsForStory,
  suggestHashtags,
  resolveFormatId,
  buildHeadlineRemix,
  buildCaptionVariants,
  buildLongDescription,
  type MemeBrief,
  type PresetName,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import { idFromHash } from "./hash";
import { textScores } from "./scoring";
import { explainStoryLabels } from "./labels";
import { computeUkRelevance } from "./ukRelevance";
import { computeLeanAxes } from "./leanAxes";
import { buildSummaryVariants } from "./variants";
import { buildClusterBullets } from "./bullets";
import { findNumericConflicts } from "./numericClaims";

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
  /** Optional scheduled-post target slot ISO (PRJ-5887). */
  targetSlot?: string | null;
}

export interface HookTemplateContext {
  headline: string;
  sourceName: string;
  spread?: number;
  outlets?: number;
  angleLabel?: string;
}

export type HookTemplate = NonNullable<MemeBrief["hookTemplates"]>[number];

/** Hook-first caption template library keyed by meme format (PRJ-5895). */
export const HOOK_TEMPLATE_LIBRARY: Record<string, { label: string; template: string }[]> = {
  "headline-remix": [
    { label: "Straight-face hook", template: "The headline says it all: {headline} (via {source})" },
    { label: "Double-take hook", template: "Read it twice. Then read it a third time. The framing is the meme. ({source} via BiasLens)" },
  ],
  "two-panel-pov": [
    { label: "Panel contrast", template: "Panel 1: the official line. Panel 2: the headline everyone actually read. Same story, different framing ({source} via BiasLens)." },
  ],
  "reaction-caption": [
    { label: "Reaction hook", template: "When the news cycle writes its own punchline, you just add the caption. ({source} via BiasLens)" },
  ],
  "before-after": [
    { label: "Before/after hook", template: "Before the coverage: calm. After the {source} headlines: chaos. Same story, different framing." },
  ],
  "lore-card": [
    { label: "Lore hook", template: "Lore drop: the story everyone will cite in six months. Today's chapter via {source}." },
  ],
  "tier-list": [
    { label: "Tier hook", template: "Tier list: headlines that did the most with the same facts. Today's contender via {source}." },
  ],
  chart: [
    { label: "Chart hook", template: "The chart says enough: framing spread {spread}/100 across {outlets} outlet(s), via {source}." },
  ],
  "long-description": [
    { label: "Long-read hook", template: "What actually happened: {headline} — via {source}. The facts, the framing, and why the spread is {spread}/100." },
  ],
};

function fillHookTemplate(template: string, ctx: HookTemplateContext): string {
  return template
    .replace(/\{headline\}/g, ctx.headline)
    .replace(/\{source\}/g, ctx.sourceName)
    .replace(/\{spread\}/g, String(ctx.spread ?? 25))
    .replace(/\{outlets\}/g, String(ctx.outlets ?? 1))
    .replace(/\{angle\}/g, ctx.angleLabel ?? "framing");
}

/** Render hook-first caption templates for one format with brief data + guardrail validation (PRJ-5895). */
export function renderHookTemplatesForFormat(format: string, ctx: HookTemplateContext): HookTemplate[] {
  const defs = HOOK_TEMPLATE_LIBRARY[format] ?? HOOK_TEMPLATE_LIBRARY["headline-remix"];
  const out: HookTemplate[] = [];
  for (const def of defs) {
    const text = fillHookTemplate(def.template, ctx).replace(/\s+/g, " ").trim();
    const v = validateCaption(text, { allowSourceUrl: false, sourceTexts: [ctx.headline] });
    const slots = [...new Set([...def.template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
    if (v.ok) out.push({ format, label: def.label, text, slots, passesGuardrails: true });
  }
  if (out.length === 0) {
    const safe = `Same story, different headlines — the framing is the meme. (${ctx.sourceName} via BiasLens)`;
    const v = validateCaption(safe, { allowSourceUrl: false });
    out.push({ format, label: "Safe fallback hook", text: safe, slots: ["source"], passesGuardrails: v.ok });
  }
  return out.slice(0, 2);
}

/** Render templates for the brief's suggested formats (deduped, max 4 formats). */
export function renderHookTemplates(formats: string[], ctx: HookTemplateContext): HookTemplate[] {
  const out: HookTemplate[] = [];
  for (const fmt of formats.slice(0, 4)) {
    out.push(...renderHookTemplatesForFormat(fmt, ctx).slice(0, 1));
  }
  return out;
}

/** Search subject: the odd thing in the headline first, then named places/organisations. People are left out on purpose. */
const NOT_DRAWABLE = new Set(["stuck", "wrong", "oops", "bizarre", "weird", "weirdest", "strangest", "baffled", "baffling", "trapped", "finale", "banned", "elected", "world record"]);

export function imageSearchQuery(story: Story, cluster: StoryCluster): string {
  const words = new Set(story.title.toLowerCase().split(/[^\p{L}\p{N}-]+/u));
  const subjects = ABSURDITY_CUES.filter((c) => c.weight >= 0.35 && words.has(c.term) && !NOT_DRAWABLE.has(c.term)).map((c) => c.term);
  const names = (story.entities ?? []).filter((e) => e.type === "place" || e.type === "org").map((e) => e.name);
  const people = (story.entities ?? []).filter((e) => e.type === "person").map((e) => e.name.toLowerCase());
  const phrases = (cluster.keyphrases ?? []).map((k) => k.term).filter((t) => !people.some((p) => p.includes(t.toLowerCase()) || t.toLowerCase().includes(p)));
  const picked = [...new Set([...subjects.slice(0, 2), ...names.slice(0, 1)])];
  if (!picked.length) picked.push(...phrases.slice(0, 1));
  if (!picked.length) picked.push([...(story.topics ?? []), ...cluster.topics].find((t) => t !== "general") ?? "newspaper");
  return picked.slice(0, 2).join(" ");
}

/** Cleared images plus free-to-use search links. Publisher images without recorded rights are never included. */
export function buildBriefImages(story: Story, cluster: StoryCluster, members: Story[], sourceNameBySource?: Record<string, string>): BriefImages {
  const usable: BriefImages["usable"] = [];
  const seen = new Set<string>();
  for (const s of [story, ...members]) {
    const image = s.rights.image;
    // Both the image and the feed must be cleared, so revoking a feed's rights takes effect at once.
    if (!image || !isUsableImageRights(image.rights) || !isUsableImageRights(s.rights.imageRights) || seen.has(image.url)) continue;
    seen.add(image.url);
    const sourceName = sourceNameBySource?.[s.sourceId] ?? s.sourceId;
    usable.push({ ...image, sourceName, credit: `Image: ${s.rights.attributionText ?? sourceName}` });
    if (usable.length === 4) break;
  }
  return {
    version: BRIEF_IMAGES_VERSION,
    usable,
    searches: freeImageSearches(imageSearchQuery(story, cluster)),
    note: "Only usable images are cleared. Never reuse the publisher's photo; check the licence on any search result.",
  };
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
  const derived = textScores(story.title, story.excerpt).cues;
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
  // Publish gate (PRJ-6163): only templates with a provenance record, active licence and commercial-use permission are suggested.
  const suggestedFormats = filterPublishableTemplates([...formatSet], now).slice(0, 5);
  // Format catalogue fit scores (PRJ-5881): scored per story and restricted to publishable catalogue templates.
  const formatFit = suggestFormatsForStory(
    {
      title: story.title,
      excerpt: story.excerpt,
      topics: story.topics?.length ? story.topics : cluster.topics,
      biasSpread: cluster.bias.spread,
      memberCount: cluster.sourceIds.length,
      riskScore,
      fandomTop: story.fandom?.topFandom ?? null,
      fandomDepth: story.fandom?.depth?.band ?? "none",
    },
    { limit: 4, filterIds: (id) => isTemplatePublishable(id, now) && Boolean(resolveFormatId(id)) },
  );
  // Hashtag & keyword strategy (PRJ-5894): ranked bank tags passing the banned check within the caption cap.
  const discoverability = suggestHashtags({
    title: story.title,
    excerpt: story.excerpt,
    topics: story.topics?.length ? story.topics : cluster.topics,
    entities: (story.entities ?? []).map((e) => ({ name: e.name, type: e.type })),
  });
  const hookTemplates = renderHookTemplates(suggestedFormats, {
    headline: story.title,
    sourceName,
    spread: cluster.bias.spread,
    outlets: cluster.sourceIds.length,
    angleLabel: angles[0]?.label,
  });

  const attributionLine = `Source: ${sourceName} — ${url}`;
  const sourceCredit = `Headline via ${sourceName}`;
  const injectionFlagged = (story.scores?.risk.flags ?? []).some((f) => f.type === "prompt_injection");
  const candidates: { style: string; text: string }[] = [
    { style: "deadpan", text: "No notes. Just the headline." },
    { style: "contrast", text: "Same story, different headlines. The framing is the meme. #news" },
    ...(injectionFlagged ? [] : [{ style: "plain", text: `Reported plainly: ${story.title}` }]),
    { style: "today", text: "The news cycle has outdone itself again today. #news" },
  ];
  // Caption A/B variants (PRJ-5897): 3 validated drafts with stable variant IDs; guardrail-failing drafts are skipped.
  const captionDrafts: MemeBrief["captionDrafts"] = buildCaptionVariants(candidates, { limit: 3, sourceUrl: url, sourceTexts: [story.title, story.excerpt ?? ""] });
  // Headline-remix inputs (PRJ-5882): original headline + generated neutral/opposite-lean rewrites + traceable loaded words.
  const headlineRemix = buildHeadlineRemix({
    headline: story.title,
    sourceName,
    url,
    biasScore,
    now,
  });
  // Long-description generator inputs spec (PRJ-5890): hook/lore/receipts/hashtags with source links.
  const longDescription = buildLongDescription({
    headline: story.title,
    excerpt: story.excerpt,
    sourceName,
    sourceUrl: url,
    topics: story.topics?.length ? story.topics : cluster.topics,
    entities: (story.entities ?? []).map((e) => ({ name: e.name, type: e.type })),
    angle: angles[0] ? { id: angles[0].id, label: angles[0].label, description: angles[0].description } : null,
    memeText: captionDrafts[0]?.text ?? null,
    sourceLinks: [{ label: sourceName, url }, ...otherHeadlines.map((h) => ({ label: h.sourceName, url: h.url }))],
    hashtags: discoverability.hashtags.map((h) => h.tag),
    now,
  });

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
    hookTemplates,
    targetSlot: opts.targetSlot ?? null,
    clusterStatus: {
      status: cluster.lifecycle,
      statusSince: cluster.statusSince ?? null,
      resolutionSignal: cluster.statusSignals?.resolutionSignal,
    },
    summaryStatus: {
      stale: Boolean(cluster.summaryStale),
      summaryAsOf: cluster.summaryAsOf ?? null,
      summaryVersion: cluster.summaryVersion ?? "summary-v1",
      fallback: cluster.summaryStale ? ("headline_only" as const) : null,
      staleSince: cluster.summaryStaleSince ?? null,
      // Never present a stale summary as current; fall back to headline-only until refreshed.
      summary: cluster.summaryStale ? null : (cluster.summary ?? null),
    },
    labels: explainStoryLabels(story, cluster),
    translation: story.translation,
    ukRelevance: story.ukRelevance ?? computeUkRelevance(story.title, story.excerpt),
    keyphrases: cluster.keyphrases,
    entities: story.entities,
    topicLabels: story.topicLabels,
    sentiment: story.sentiment,
    topicCounts: cluster.topicCounts,
    leanAxes: story.scores?.bias.axes ?? computeLeanAxes(story.title, story.excerpt, { satire: story.satire?.isSatire }),
    bullets: cluster.bulletsStale
      ? undefined
      : (cluster.bullets ?? buildClusterBullets(cluster, opts.members, { sourceNameBySource: opts.sourceNameBySource })),
    summaryVariants:
      cluster.summaryVariants ??
      buildSummaryVariants({ story, cluster, sourceNameBySource: opts.sourceNameBySource, now }),
    satire: story.satire,
    corroborationCredits: cluster.corroborationCredits,
    ukCalendarHooks: story.ukCalendarHooks,
    personas: story.personas,
    uncertainty: story.scores?.uncertainty,
    appliedOverrides: story.appliedOverrides,
    numericClaims: story.numericClaims,
    numericConflicts: findNumericConflicts(
      opts.members
        .filter((m) => m.numericClaims?.claims?.length)
        .map((m) => ({ storyId: m.id, sourceId: m.sourceId, sourceName: opts.sourceNameBySource?.[m.sourceId] ?? m.sourceId, claims: m.numericClaims!.claims })),
    ),
    checkWorthiness: story.scores?.checkWorthiness,
    corroboration: cluster.corroboration,
    fandom: story.fandom,
    novelty: story.novelty,
    angleNovelty: cluster.angleNovelty,
    controversy: story.scores?.controversy,
    visual: story.visual,
    suggestedFormats,
    formatFit,
    discoverability,
    headlineRemix,
    longDescription,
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
    images: buildBriefImages(story, cluster, opts.members, opts.sourceNameBySource),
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
