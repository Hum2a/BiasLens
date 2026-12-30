/** Why each headline is in its group, in words a reader can check (PRJ-6003). */
import { findNames, ordinaryWords, type Story } from "@biaslens/shared";
import { buildEventFeatures, plainSimilarity, singular, type EventFeatures } from "./eventMatch";
import { tokenize } from "./text";

export const GROUP_EVIDENCE_VERSION = "group-evidence-v1";

export interface GroupReason {
  storyId: string;
  /** The headline in the group it is most like, from another report. */
  closestStoryId: string | null;
  /** 0 to 100. How alike the two are in words, names and time. */
  match: number;
  sharedNames: string[];
  sharedWords: string[];
}

const both = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x));

export function groupEvidence(members: Pick<Story, "id" | "title" | "excerpt" | "publishedAt" | "fetchedAt">[]): GroupReason[] {
  const features = buildEventFeatures(members, (i) => Date.parse(members[i].publishedAt ?? members[i].fetchedAt));
  const text = (m: Pick<Story, "title" | "excerpt">) => `${m.title}. ${m.excerpt ?? ""}`;
  const ordinary = ordinaryWords(members.map(text));
  const names = members.map((m) => new Map(findNames(text(m), ordinary).map((n) => [n.key, n.text])));
  return members.map((m, i) => {
    let best: { f: EventFeatures; index: number; match: number } | null = null;
    features.forEach((f, index) => {
      if (index === i) return;
      const match = plainSimilarity(features[i], f);
      if (!best || match > best.match) best = { f, index, match };
    });
    const found = best as { f: EventFeatures; index: number; match: number } | null;
    if (!found) return { storyId: m.id, closestStoryId: null, match: 0, sharedNames: [], sharedWords: [] };
    const shared = [...names[i]].filter(([key]) => names[found.index].has(key)).map(([, name]) => name);
    const inNames = new Set(shared.flatMap((n) => n.toLowerCase().split(/\s+/)));
    // Matching compares trimmed words ("sery"). Readers get the word as it was written ("series").
    const written = new Map(tokenize(text(m)).map((w) => [singular(w), w]));
    return {
      storyId: m.id,
      closestStoryId: members[found.index].id,
      match: Math.round(Math.min(1, found.match) * 100),
      sharedNames: shared.slice(0, 6),
      sharedWords: both(features[i].specific, found.f.specific).filter((w) => !inNames.has(w)).slice(0, 8).map((w) => written.get(w) ?? w),
    };
  });
}
