/** Citation-grounded what-happened / why-it-matters / what-next cluster bullets (PRJ-5644). */
import type { ClusterBullet, Story, StoryCluster } from "@biaslens/shared";
import { sha256Hex } from "./hash";

export const BULLETS_VERSION = "bullets-v1";

export function computeBulletsMaterialHash(
  members: { id: string; title: string; sourceId: string; publishedAt?: string | null }[],
  representativeArticleId: string,
): string {
  const material = [...members]
    .map((m) => `${m.id}|${m.sourceId}|${m.title}|${m.publishedAt ?? ""}`)
    .sort()
    .join("\n");
  return sha256Hex(`${material}\nrep:${representativeArticleId}`).slice(0, 32);
}

function cite(story: Story, field: "headline" | "excerpt", quote: string, sourceNameBySource?: Record<string, string>) {
  return {
    storyId: story.id,
    sourceId: story.sourceId,
    sourceName: sourceNameBySource?.[story.sourceId] ?? story.sourceId,
    url: story.canonicalUrl || story.url,
    field,
    quote,
  };
}

function quoteOf(story: Story, field: "headline" | "excerpt", max = 200): string {
  if (field === "excerpt") {
    const ex = (story.excerpt ?? "").trim();
    if (ex) return ex.slice(0, Math.min(max, 280));
  }
  return story.title.slice(0, Math.min(max, 280));
}

/**
 * Build the three labelled bullets per cluster strictly from member metadata.
 * Every citation quote is an exact substring of the cited story field (verified in tests).
 */
export function buildClusterBullets(
  cluster: Pick<StoryCluster, "id" | "lifecycle" | "sourceIds" | "representativeArticleId">,
  members: Story[],
  opts: { sourceNameBySource?: Record<string, string> } = {},
): ClusterBullet[] {
  if (!members.length) return [];
  const rep = members.find((m) => m.id === cluster.representativeArticleId) ?? members[0];
  const otherSource = members.find((m) => m.id !== rep.id && m.sourceId !== rep.sourceId) ?? members.find((m) => m.id !== rep.id);
  const distinctSources = new Set(members.map((m) => m.sourceId)).size;

  // 1) What happened — representative headline, grounded verbatim.
  const happenedQuote = quoteOf(rep, "headline");
  const whatHappened: ClusterBullet = {
    id: "what_happened",
    label: "What happened",
    text: `${happenedQuote}${distinctSources > 1 ? ` (covered by ${distinctSources} sources)` : ""}`,
    citations: [cite(rep, "headline", happenedQuote, opts.sourceNameBySource)],
    version: BULLETS_VERSION,
  };

  // 2) Why it matters — verbatim excerpt if available, otherwise a second headline (no invented analysis).
  const excerptStory = [rep, ...members.filter((m) => m.id !== rep.id)].find((m) => (m.excerpt ?? "").trim().length > 0);
  let whyItMatters: ClusterBullet;
  if (excerptStory) {
    const quote = quoteOf(excerptStory, "excerpt");
    whyItMatters = {
      id: "why_it_matters",
      label: "Why it matters",
      text: quote,
      citations: [cite(excerptStory, "excerpt", quote, opts.sourceNameBySource)],
      version: BULLETS_VERSION,
    };
  } else if (otherSource) {
    const quote = quoteOf(otherSource, "headline");
    whyItMatters = {
      id: "why_it_matters",
      label: "Why it matters",
      text: `${quote}${distinctSources > 1 ? ` (additional coverage from ${opts.sourceNameBySource?.[otherSource.sourceId] ?? otherSource.sourceId})` : ""}`,
      citations: [cite(otherSource, "headline", quote, opts.sourceNameBySource)],
      version: BULLETS_VERSION,
    };
  } else {
    const quote = quoteOf(rep, "headline");
    whyItMatters = {
      id: "why_it_matters",
      label: "Why it matters",
      text: `Context: ${quote}`,
      citations: [cite(rep, "headline", quote, opts.sourceNameBySource)],
      version: BULLETS_VERSION,
    };
  }

  // 3) What next — lifecycle/status metadata + latest representative headline.
  const developing = cluster.lifecycle === "breaking" || cluster.lifecycle === "developing";
  const nextText = developing
    ? `Story is still developing (${cluster.lifecycle}); updates are expected. Latest headline: ${rep.title}`
    : `Coverage is ${cluster.lifecycle} across ${cluster.sourceIds.length || distinctSources} source(s). Latest headline: ${rep.title}`;
  const whatNext: ClusterBullet = {
    id: "what_next",
    label: "What next",
    text: nextText,
    citations: [cite(rep, "headline", rep.title.slice(0, 200), opts.sourceNameBySource)],
    version: BULLETS_VERSION,
  };

  return [whatHappened, whyItMatters, whatNext];
}

/** Returns problems (empty = grounded) for citation-grounding checks. */
export function verifyBulletCitations(bullets: ClusterBullet[], members: Story[]): string[] {
  const problems: string[] = [];
  const byId = new Map(members.map((m) => [m.id, m]));
  for (const b of bullets) {
    if (!b.text.trim()) problems.push(`${b.id}: empty text`);
    if (!b.citations.length) problems.push(`${b.id}: no citations`);
    for (const c of b.citations) {
      const story = byId.get(c.storyId);
      if (!story) {
        problems.push(`${b.id}: citation story ${c.storyId} not in members`);
        continue;
      }
      const fieldText = c.field === "headline" ? story.title : (story.excerpt ?? "");
      if (!c.quote.trim()) problems.push(`${b.id}: empty quote`);
      else if (!fieldText.includes(c.quote)) problems.push(`${b.id}: quote not found verbatim in ${c.field}`);
    }
  }
  return problems;
}
