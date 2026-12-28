import { sha256Hex } from "./hash";
import { hammingDistanceHex, jaccard, normalizeText, shingles, tokenize } from "./text";
import { canonicalizeUrl } from "./url";
import type { Story } from "@biaslens/shared";

export function computeContentHash(title: string, excerpt: string | null | undefined, publishedAt: string | null | undefined): string {
  const date = publishedAt ? publishedAt.slice(0, 10) : "";
  return sha256Hex(`${normalizeText(title)}\n${normalizeText(excerpt ?? "")}\n${date}`);
}

export interface DedupeOptions {
  simhashMaxDistance?: number;
  minJaccard?: number;
  windowHours?: number;
  trustTierBySource?: Record<string, number>;
}

export interface DedupeGroup {
  canonicalId: string;
  memberIds: string[];
  reason: "url" | "hash" | "near_duplicate";
}

export interface DedupeResult {
  stories: Story[];
  groups: DedupeGroup[];
}

interface UnionFind {
  find: (x: string) => string;
  union: (a: string, b: string) => void;
}

function makeUnionFind(ids: string[]): UnionFind {
  const parent = new Map<string, string>(ids.map((id) => [id, id]));
  return {
    find(x: string): string {
      let p = parent.get(x)!;
      while (p !== parent.get(p)!) {
        parent.set(p, parent.get(parent.get(p)!)!);
        p = parent.get(p)!;
      }
      return p;
    },
    union(a: string, b: string): void {
      const ra = this.find(a);
      const rb = this.find(b);
      if (ra !== rb) parent.set(rb, ra);
    },
  };
}

function completeness(s: Story): number {
  let n = 0;
  if (s.excerpt) n += 1;
  if (s.author) n += 1;
  if (s.publishedAt) n += 1;
  if (s.guid) n += 1;
  if (s.topics?.length) n += 1;
  return n;
}

function electCanonical(members: Story[], trustTierBySource?: Record<string, number>): Story {
  return [...members].sort((a, b) => {
    const ta = trustTierBySource?.[a.sourceId] ?? 3;
    const tb = trustTierBySource?.[b.sourceId] ?? 3;
    if (ta !== tb) return ta - tb; // lower tier number = more trusted
    const ca = completeness(a);
    const cb = completeness(b);
    if (ca !== cb) return cb - ca;
    const pa = a.publishedAt ? Date.parse(a.publishedAt) : Number.MAX_SAFE_INTEGER;
    const pb = b.publishedAt ? Date.parse(b.publishedAt) : Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    return a.id.localeCompare(b.id);
  })[0];
}

/**
 * Exact + near-duplicate detection and canonical election (PRJ-5617, 5618, 5621).
 * Returns stories with `duplicateOf` set to the elected canonical article id (null for canonical).
 */
export function dedupeStories(input: Story[], opts: DedupeOptions = {}): DedupeResult {
  const maxDist = opts.simhashMaxDistance ?? 7;
  const minJac = opts.minJaccard ?? 0.55;
  const windowMs = (opts.windowHours ?? 72) * 3600_000;
  const stories = input.map((s) => ({ ...s }));
  const byId = new Map(stories.map((s) => [s.id, s]));
  const uf = makeUnionFind(stories.map((s) => s.id));

  // 1) canonical URL and content hash exact matches
  const byUrl = new Map<string, string>();
  const byHash = new Map<string, string>();
  for (const s of stories) {
    const urlKey = s.canonicalUrl;
    const prevUrl = byUrl.get(urlKey);
    if (prevUrl) uf.union(prevUrl, s.id);
    else byUrl.set(urlKey, s.id);
    const prevHash = byHash.get(s.contentHash);
    if (prevHash) uf.union(prevHash, s.id);
    else byHash.set(s.contentHash, s.id);
  }

  // 2) near duplicates via SimHash + Jaccard + time window
  for (let i = 0; i < stories.length; i++) {
    const a = stories[i];
    const shA = shingles(tokenize(`${a.title} ${a.excerpt ?? ""}`));
    const tA = a.publishedAt ? Date.parse(a.publishedAt) : (a.fetchedAt ? Date.parse(a.fetchedAt) : NaN);
    for (let j = i + 1; j < stories.length; j++) {
      const b = stories[j];
      if (uf.find(a.id) === uf.find(b.id)) continue;
      const tB = b.publishedAt ? Date.parse(b.publishedAt) : (b.fetchedAt ? Date.parse(b.fetchedAt) : NaN);
      if (Number.isFinite(tA) && Number.isFinite(tB) && Math.abs(tA - tB) > windowMs) continue;
      const dist = hammingDistanceHex(a.simhash, b.simhash);
      if (dist > maxDist) continue;
      const shB = shingles(tokenize(`${b.title} ${b.excerpt ?? ""}`));
      const jac = jaccard(shA, shB);
      if (jac >= minJac) uf.union(a.id, b.id);
    }
  }

  // 3) elect canonical per component
  const comps = new Map<string, Story[]>();
  for (const s of stories) {
    const root = uf.find(s.id);
    const arr = comps.get(root) ?? [];
    arr.push(s);
    comps.set(root, arr);
  }
  const groups: DedupeGroup[] = [];
  for (const members of comps.values()) {
    if (members.length < 2) {
      members[0].duplicateOf = null;
      continue;
    }
    const canonical = electCanonical(members, opts.trustTierBySource);
    for (const m of members) {
      m.duplicateOf = m.id === canonical.id ? null : canonical.id;
    }
    let reason: DedupeGroup["reason"] = "near_duplicate";
    if (members.some((m) => m.id !== canonical.id && m.canonicalUrl === canonical.canonicalUrl)) reason = "url";
    else if (members.some((m) => m.id !== canonical.id && m.contentHash === canonical.contentHash)) reason = "hash";
    groups.push({ canonicalId: canonical.id, memberIds: members.map((m) => m.id), reason });
  }
  // Ensure canonical ids exist
  for (const s of stories) {
    if (s.duplicateOf && !byId.has(s.duplicateOf)) s.duplicateOf = null;
  }
  return { stories, groups };
}

export { canonicalizeUrl };
