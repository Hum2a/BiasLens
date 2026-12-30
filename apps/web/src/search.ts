/** Grouping and keyboard rules for the search window (PRJ-5983). Kept apart from the view so they can be tested. */
import { biasPlainLabel } from "./lib";

export interface SearchHit {
  /** Unique within the results; also used for the option's element id. */
  key: string;
  kind: "story" | "headline" | "outlet" | "topic" | "name";
  /** Cluster id, outlet id, topic name or the address part of a name page. */
  id: string;
  title: string;
  detail: string;
  bias?: number;
  biasText?: string;
}

export interface SearchGroup {
  label: string;
  hits: SearchHit[];
}

export interface StoryRow {
  story: { title: string; sourceName: string };
  cluster: { id: string; sourceIds: string[]; bias: { median: number } };
}

export interface NameRow {
  slug: string;
  name: string;
  reports: number;
}

export const MIN_SEARCH = 2;
const OTHER_LIMIT = 4;

/** Matches the start of any word, so "guard" finds The Guardian but "port" does not find sport. */
function startsWord(text: string, term: string): boolean {
  return ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")}`.includes(` ${term}`);
}

export function groupHits(rawTerm: string, rows: StoryRow[], outlets: { id: string; name: string }[], topics: readonly string[], names: NameRow[] = []): SearchGroup[] {
  const term = rawTerm.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (term.length < MIN_SEARCH) return [];
  const toHit = (r: StoryRow, kind: "story" | "headline"): SearchHit => {
    const bias = Math.round(r.cluster.bias.median);
    return {
      key: `${kind}-${r.cluster.id}`,
      kind,
      id: r.cluster.id,
      title: r.story.title,
      detail: kind === "story" ? `${r.cluster.sourceIds.length} outlets` : r.story.sourceName,
      bias,
      biasText: bias === 0 ? "no lean found" : `${bias > 0 ? "+" : ""}${bias} ${biasPlainLabel(bias)}`,
    };
  };
  return [
    { label: "Stories covered by several outlets", hits: rows.filter((r) => r.cluster.sourceIds.length > 1).map((r) => toHit(r, "story")) },
    { label: "People, places and organisations", hits: names.slice(0, OTHER_LIMIT).map((n) => ({ key: `name-${n.slug}`, kind: "name" as const, id: n.slug, title: n.name, detail: `All ${n.reports} reports` })) },
    { label: "Headlines from one outlet", hits: rows.filter((r) => r.cluster.sourceIds.length <= 1).map((r) => toHit(r, "headline")) },
    { label: "Outlets", hits: outlets.filter((o) => startsWord(o.name, term)).slice(0, OTHER_LIMIT).map((o) => ({ key: `outlet-${o.id}`, kind: "outlet" as const, id: o.id, title: o.name, detail: "Open outlet page" })) },
    { label: "Topics", hits: topics.filter((t) => startsWord(t, term)).slice(0, OTHER_LIMIT).map((t) => ({ key: `topic-${t}`, kind: "topic" as const, id: t, title: t, detail: "Show only this topic" })) },
  ].filter((g) => g.hits.length > 0);
}

/** Moves the highlighted result, wrapping at both ends. */
export function moveActive(current: number, key: string, count: number): number {
  if (count === 0) return 0;
  if (key === "ArrowDown") return (current + 1) % count;
  if (key === "ArrowUp") return (current - 1 + count) % count;
  return Math.min(current, count - 1);
}

export function isSearchShortcut(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): boolean {
  return e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
}
