/** Source coverage gap report by region, language, vertical and bias spectrum (PRJ-5615). */
import type { SourceRegistry, Story } from "./schemas";
import { biasSeedFor } from "./seeds";
import { leanBandForBias } from "./coverageDiversity";

export const COVERAGE_GAP_VERSION = "coverage-gap-v1";
export const DEFAULT_MIN_STORY_SHARE = 0.05;
/**
 * Planning baseline cells for gap detection (configurable via `targets`).
 * Registry-only cells miss whole categories when no publisher exists yet, so the default
 * target set includes common coverage buckets that onboarding should track.
 */
export const DEFAULT_COVERAGE_TARGETS = {
  region: ["GB", "US", "GLOBAL", "AU", "NZ", "IN", "CA", "IE", "EU"],
  language: ["en", "ar", "es", "fr", "de", "hi", "ur", "zh"],
  vertical: ["general", "world", "politics", "business", "technology", "science", "health", "environment", "culture", "sport", "entertainment", "weird"],
  bias_spectrum: ["left", "centre", "right"],
} as const;

export type CoverageTargets = Partial<Record<CoverageDimension, string[]>>;

export type CoverageDimension = "region" | "language" | "vertical" | "bias_spectrum";

export interface CoverageGapRow {
  dimension: CoverageDimension;
  key: string;
  publisherCount: number;
  enabledFeedCount: number;
  storyCount: number;
  storyShare: number;
  covered: boolean;
}

export interface CoverageGapItem {
  dimension: CoverageDimension;
  key: string;
  reason: "no_publisher" | "no_enabled_feed" | "low_story_share";
  current: { publisherCount: number; enabledFeedCount: number; storyCount: number; storyShare: number };
  recommendation: string;
}

export interface CoverageGapReport {
  version: string;
  generatedAt: string;
  policy: { minStoryShare: number; totalStories: number; totalPublishers: number; enabledFeeds: number };
  dimensions: Record<CoverageDimension, CoverageGapRow[]>;
  gaps: CoverageGapItem[];
  summary: { gapCount: number; noPublisher: number; noEnabledFeed: number; lowStoryShare: number; coveredCells: number; totalCells: number; coverageRatio: number };
  notes: string[];
}

/** Evaluate source coverage gaps across registry and stored stories; deterministic and explainable. */
export function evaluateCoverageGaps(input: {
  registry: SourceRegistry;
  stories: Story[];
  now?: Date;
  minStoryShare?: number;
  targets?: CoverageTargets;
}): CoverageGapReport {
  const now = input.now ?? new Date();
  const minShare = input.minStoryShare ?? DEFAULT_MIN_STORY_SHARE;
  const targets = input.targets ?? DEFAULT_COVERAGE_TARGETS;
  const stories = (input.stories ?? []).filter((s) => s.lifecycle !== "quarantined" && s.lifecycle !== "takedown");
  const totalStories = stories.length;
  const pubById = new Map(input.registry.publishers.map((p) => [p.id, p]));
  const feedsByPub = new Map<string, { total: number; enabled: number }>();
  for (const f of input.registry.feeds) {
    const cur = feedsByPub.get(f.sourceId) ?? { total: 0, enabled: 0 };
    cur.total++;
    if (f.enabled) cur.enabled++;
    feedsByPub.set(f.sourceId, cur);
  }
  const storiesBySource = new Map<string, number>();
  for (const s of stories) storiesBySource.set(s.sourceId, (storiesBySource.get(s.sourceId) ?? 0) + 1);
  const shares = (dimension: CoverageDimension) => {
    const cells = new Map<string, { publishers: Set<string>; enabledFeeds: number; stories: number }>();
    for (const p of input.registry.publishers) {
      const f = feedsByPub.get(p.id) ?? { total: 0, enabled: 0 };
      const keys = dimension === "region" ? [p.region || "GLOBAL"]
        : dimension === "language" ? [p.language || "en"]
        : dimension === "vertical" ? (p.verticals.length ? p.verticals : ["general"])
        : [leanBandForBias(biasSeedFor(p.id, p.name).confidence > 0 ? biasSeedFor(p.id, p.name).score : 0)];
      for (const key of keys) {
        const cell = cells.get(key) ?? { publishers: new Set<string>(), enabledFeeds: 0, stories: 0 };
        cell.publishers.add(p.id);
        cell.enabledFeeds += f.enabled;
        cells.set(key, cell);
      }
    }
    for (const [sourceId, n] of storiesBySource) {
      const p = pubById.get(sourceId);
      if (!p) {
        const cell = cells.get("unknown") ?? { publishers: new Set<string>(), enabledFeeds: 0, stories: 0 };
        cell.stories += n;
        cells.set("unknown", cell);
        continue;
      }
      const keys = dimension === "region" ? [p.region || "GLOBAL"]
        : dimension === "language" ? [p.language || "en"]
        : dimension === "vertical" ? (p.verticals.length ? p.verticals : ["general"])
        : [leanBandForBias(biasSeedFor(p.id, p.name).confidence > 0 ? biasSeedFor(p.id, p.name).score : 0)];
      for (const key of keys) {
        const cell = cells.get(key) ?? { publishers: new Set<string>(), enabledFeeds: 0, stories: 0 };
        cell.stories += n;
        cells.set(key, cell);
      }
    }
    return [...cells.entries()].map(([key, c]) => {
      const storyShare = totalStories ? Math.round((c.stories / totalStories) * 1000) / 1000 : 0;
      return {
        dimension,
        key,
        publisherCount: c.publishers.size,
        enabledFeedCount: c.enabledFeeds,
        storyCount: c.stories,
        storyShare,
        covered: c.publishers.size > 0 && c.enabledFeeds > 0,
      };
    }).sort((a, b) => b.storyCount - a.storyCount || b.enabledFeedCount - a.enabledFeedCount || a.key.localeCompare(b.key));
  };
  const dimensions: Record<CoverageDimension, CoverageGapRow[]> = {
    region: shares("region"),
    language: shares("language"),
    vertical: shares("vertical"),
    bias_spectrum: shares("bias_spectrum"),
  };
  // Ensure planning target cells exist even when no publisher occupies them yet.
  for (const dim of Object.keys(dimensions) as CoverageDimension[]) {
    for (const key of targets[dim] ?? []) {
      if (!dimensions[dim].some((r) => r.key === key)) {
        dimensions[dim].push({ dimension: dim, key, publisherCount: 0, enabledFeedCount: 0, storyCount: 0, storyShare: 0, covered: false });
      }
    }
  }
  for (const dim of Object.keys(dimensions) as CoverageDimension[]) {
    dimensions[dim].sort((a, b) => b.storyCount - a.storyCount || b.enabledFeedCount - a.enabledFeedCount || a.key.localeCompare(b.key));
  }
  const gaps: CoverageGapItem[] = [];
  for (const dim of Object.keys(dimensions) as CoverageDimension[]) {
    for (const row of dimensions[dim]) {
      if (row.publisherCount === 0) {
        gaps.push({ dimension: dim, key: row.key, reason: "no_publisher", current: { publisherCount: 0, enabledFeedCount: row.enabledFeedCount, storyCount: row.storyCount, storyShare: row.storyShare }, recommendation: `Onboard a verified publisher/feed for ${dim}=${row.key} (legal/ToS/robots checks first).` });
      } else if (row.enabledFeedCount === 0) {
        gaps.push({ dimension: dim, key: row.key, reason: "no_enabled_feed", current: { publisherCount: row.publisherCount, enabledFeedCount: 0, storyCount: row.storyCount, storyShare: row.storyShare }, recommendation: `Enable or repair an existing feed for ${dim}=${row.key}; see BROKEN_FEED_REPAIR.md.` });
      } else if (totalStories >= 20 && row.storyShare < minShare) {
        gaps.push({ dimension: dim, key: row.key, reason: "low_story_share", current: { publisherCount: row.publisherCount, enabledFeedCount: row.enabledFeedCount, storyCount: row.storyCount, storyShare: row.storyShare }, recommendation: `Coverage share ${(row.storyShare * 100).toFixed(1)}% is below ${(minShare * 100).toFixed(0)}% target for ${dim}=${row.key}; review feed cadence/source mix.` });
      }
    }
  }
  const allRows = Object.values(dimensions).flat();
  const coveredCells = allRows.filter((r) => r.covered).length;
  return {
    version: COVERAGE_GAP_VERSION,
    generatedAt: now.toISOString(),
    policy: { minStoryShare: minShare, totalStories, totalPublishers: input.registry.publishers.length, enabledFeeds: input.registry.feeds.filter((f) => f.enabled).length },
    dimensions,
    gaps,
    summary: {
      gapCount: gaps.length,
      noPublisher: gaps.filter((g) => g.reason === "no_publisher").length,
      noEnabledFeed: gaps.filter((g) => g.reason === "no_enabled_feed").length,
      lowStoryShare: gaps.filter((g) => g.reason === "low_story_share").length,
      coveredCells,
      totalCells: allRows.length,
      coverageRatio: allRows.length ? Math.round((coveredCells / allRows.length) * 1000) / 1000 : 0,
    },
    notes: [
      "Coverage gaps are planning signals, not automatic onboarding approvals: every new source must pass legal/ToS/robots and recorded-fixture/contract checks before enabling.",
      "Bias spectrum buckets use the low-confidence outlet seed prior only as a rough placeholder until multi-rater ratings are licensed; single-source ratings are suppressed.",
      "Planning target cells (default UK/US/GLOBAL/AU/NZ/IN/CA/IE/EU regions, common languages/verticals and left/centre/right spectrum) are included even when no publisher exists, so missing categories are visible as no_publisher gaps.",
    ],
  };
}
