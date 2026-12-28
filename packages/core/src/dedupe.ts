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
  reason: "url" | "guid" | "hash" | "title_date" | "near_duplicate";
}

export interface DedupeKeys {
  /** Stable source-scoped GUID key (hash of sourceId + normalised guid); null when the item has no guid. */
  guid: string | null;
  /** Hash of the canonical URL (tracking params stripped) — cross-feed URL key. */
  url: string;
  /** Hash of normalised title + publish date — cross-feed wire/syndication key. */
  titleDate: string;
}

/** Derive stable deduplication keys from canonical fields (PRJ-5590). Deterministic across feeds and runs. */
export function buildDedupeKeys(input: {
  sourceId: string;
  guid?: string | null;
  canonicalUrl: string;
  title: string;
  publishedAt?: string | null;
}): DedupeKeys {
  const guidNorm = input.guid ? input.guid.trim().toLowerCase() : "";
  const date = input.publishedAt ? input.publishedAt.slice(0, 10) : "";
  return {
    guid: guidNorm ? `g:${sha256Hex(`${input.sourceId}|${guidNorm}`).slice(0, 32)}` : null,
    url: `u:${sha256Hex(input.canonicalUrl).slice(0, 32)}`,
    titleDate: `t:${sha256Hex(`${normalizeText(input.title)}\n${date}`).slice(0, 32)}`,
  };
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

  // 1) canonical URL, stable GUID key, title+date key and content hash exact matches (PRJ-5590)
  const byUrl = new Map<string, string>();
  const byHash = new Map<string, string>();
  const byGuid = new Map<string, string>();
  const byTitleDate = new Map<string, string>();
  for (const s of stories) {
    const urlKey = s.canonicalUrl;
    const prevUrl = byUrl.get(urlKey);
    if (prevUrl) uf.union(prevUrl, s.id);
    else byUrl.set(urlKey, s.id);
    const prevHash = byHash.get(s.contentHash);
    if (prevHash) uf.union(prevHash, s.id);
    else byHash.set(s.contentHash, s.id);
    const keys = s.dedupeKeys ?? buildDedupeKeys(s);
    if (keys.guid) {
      const prevGuid = byGuid.get(keys.guid);
      if (prevGuid) uf.union(prevGuid, s.id);
      else byGuid.set(keys.guid, s.id);
    }
    // Title+date key only for sufficiently specific headlines (>=4 tokens) to avoid generic-title collisions.
    if (tokenize(normalizeText(s.title)).length >= 4) {
      const prevTitle = byTitleDate.get(keys.titleDate);
      if (prevTitle) uf.union(prevTitle, s.id);
      else byTitleDate.set(keys.titleDate, s.id);
    }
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
    else if (
      members.some((m) => {
        const k = m.dedupeKeys ?? buildDedupeKeys(m);
        const ck = canonical.dedupeKeys ?? buildDedupeKeys(canonical);
        return m.id !== canonical.id && k.guid !== null && k.guid === ck.guid;
      })
    )
      reason = "guid";
    else if (members.some((m) => m.id !== canonical.id && m.contentHash === canonical.contentHash)) reason = "hash";
    else if (
      members.some((m) => {
        const k = m.dedupeKeys ?? buildDedupeKeys(m);
        const ck = canonical.dedupeKeys ?? buildDedupeKeys(canonical);
        return m.id !== canonical.id && k.titleDate === ck.titleDate;
      })
    )
      reason = "title_date";
    groups.push({ canonicalId: canonical.id, memberIds: members.map((m) => m.id), reason });
  }
  // Ensure canonical ids exist
  for (const s of stories) {
    if (s.duplicateOf && !byId.has(s.duplicateOf)) s.duplicateOf = null;
  }
  return { stories, groups };
}

export { canonicalizeUrl };
