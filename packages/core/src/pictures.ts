/**
 * How old is the picture a feed gives with a story, and has it been used before? (PRJ-5665)
 *
 * No picture is ever fetched. Everything comes from its web address, and only a fingerprint and a date are kept: outlets'
 * pictures are not ours to copy (docs/legal/IMAGE_EXTRACTION.md). So camera data and C2PA content credentials, which are
 * inside the file, are always reported as not read.
 */
import type { Story } from "@biaslens/shared";
import { sha256Hex } from "./hash";

export const PICTURE_VERSION = "picture-dates-v1";
/** Uploaded this many days before the story: worth saying it may not show what the story reports. */
export const OLD_PICTURE_DAYS = 30;

export interface PictureRecord {
  version: string;
  /** The same picture in another size has the same fingerprint. */
  fingerprint: string;
  /** When the file was put on the outlet's site, at the latest. Null when the address does not say. */
  uploadedAt: string | null;
  datedBy: "file_id" | "file_name" | "address_day" | "address_month" | null;
}

/** The part of the address that stays the same across sizes and crops. */
function identity(u: URL): string {
  const host = u.hostname.replace(/^www\./, "");
  const id = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i.exec(u.pathname)?.[0] ?? /\/media\/([0-9a-f]{40})\//i.exec(u.pathname)?.[1];
  if (id) return `${host}/${id.toLowerCase()}`;
  return host + u.pathname.replace(/\/\d{2,4}x\d{2,4}\//, "/").replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, "");
}

const day = (y: string, m: string, d: string) => {
  const t = Date.UTC(+y, +m - 1, +d);
  return new Date(t).getUTCDate() === +d && new Date(t).getUTCMonth() === +m - 1 ? t : null;
};
/** Only the month is known, so its last day is used: a picture is never called older than it can be shown to be. */
const monthEnd = (y: number, m: string) => (+m >= 1 && +m <= 12 ? Date.UTC(y, +m, 0) : null);

function dated(path: string, host: string): { at: number; by: NonNullable<PictureRecord["datedBy"]> } | null {
  let m: RegExpExecArray | null;
  // Version 1 ids hold the time they were made, in 100 ns steps since 15 October 1582.
  if ((m = /([0-9a-f]{8})-([0-9a-f]{4})-1([0-9a-f]{3})-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i.exec(path))) return { at: Number(BigInt(`0x${m[3]}${m[2]}${m[1]}`) / 10000n) - 12_219_292_800_000, by: "file_id" };
  const found = (at: number | null, by: NonNullable<PictureRecord["datedBy"]>) => (at === null ? null : { at, by });
  if ((m = /[_-](20\d\d)(\d\d)(\d\d)(?:\d{4}|\d{6})?\.\w+$/.exec(path))) return found(day(m[1], m[2], m[3]), "file_name");
  if ((m = /\/(20\d\d)\/(\d\d)\/(\d\d)\//.exec(path))) return found(day(m[1], m[2], m[3]), "address_day");
  if ((m = /\/(20\d\d)\/(\d\d)\//.exec(path))) return found(monthEnd(+m[1], m[2]), "address_month");
  if (host.endsWith(".365dm.com") && (m = /^\/(\d\d)\/(\d\d)\//.exec(path))) return found(monthEnd(2000 + +m[1], m[2]), "address_month");
  return null;
}

export function readPicture(address: string | null | undefined, now: Date): PictureRecord | null {
  let u: URL;
  try {
    u = new URL(address ?? "");
  } catch {
    return null;
  }
  const date = dated(u.pathname, u.hostname);
  // The end of this month may still be ahead. Anything else outside this range is not an upload date.
  const ok = date && date.at > Date.UTC(2000, 0, 1) && date.at < now.getTime() + (date.by === "address_month" ? 31 : 2) * 86400_000;
  return { version: PICTURE_VERSION, fingerprint: sha256Hex(identity(u)).slice(0, 24), uploadedAt: ok ? new Date(Math.min(date.at, now.getTime())).toISOString() : null, datedBy: ok ? date.by : null };
}

/** The first story we saw with a picture. */
export interface PictureFirstSeen {
  fingerprint: string;
  storyId: string;
  sourceId: string;
  publishedAt: string;
}

/** Earliest story first, so that one is kept when several arrive together with the same picture. */
export function picturesOf(stories: readonly Story[]): PictureFirstSeen[] {
  return stories
    .flatMap((s) => (s.provenance?.picture ? [{ fingerprint: s.provenance.picture.fingerprint, storyId: s.id, sourceId: s.sourceId, publishedAt: s.publishedAt ?? s.fetchedAt }] : []))
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
}

export interface PictureCheck {
  storyId: string;
  sourceId: string;
  /** `recent` means only that nothing older was found. It is never proof that a picture is what it claims to be. */
  status: "older_than_story" | "seen_before" | "recent" | "unknown";
  uploadedAt: string | null;
  daysBeforeStory: number | null;
  firstSeen: Omit<PictureFirstSeen, "fingerprint"> | null;
  because: string;
  /** Camera data and content credentials are inside the file, which is not fetched. */
  embeddedData: "not_read";
}

const DAY = 86400_000;

/** `group` holds the ids of stories about the same event, which often share a picture for good reason. */
export function checkPicture(story: Pick<Story, "id" | "sourceId" | "publishedAt" | "fetchedAt" | "provenance">, first: PictureFirstSeen | undefined, group: ReadonlySet<string>): PictureCheck {
  const picture = story.provenance?.picture;
  const at = Date.parse(story.publishedAt ?? story.fetchedAt);
  const days = picture?.uploadedAt ? Math.max(0, Math.floor((at - Date.parse(picture.uploadedAt)) / DAY)) : null;
  const earlier = first && first.storyId !== story.id && !group.has(first.storyId) && at - Date.parse(first.publishedAt) >= DAY ? first : null;
  const base = {
    storyId: story.id,
    sourceId: story.sourceId,
    uploadedAt: picture?.uploadedAt ?? null,
    daysBeforeStory: days,
    firstSeen: earlier ? { storyId: earlier.storyId, sourceId: earlier.sourceId, publishedAt: earlier.publishedAt } : null,
    embeddedData: "not_read" as const,
  };
  if (!picture) return { ...base, status: "unknown", because: "The feed gave no picture, or the story was read before pictures were checked" };
  if (days !== null && days >= OLD_PICTURE_DAYS) return { ...base, status: "older_than_story", because: `The picture was put online at least ${days} days before the story, so it may not show what the story reports` };
  if (earlier) return { ...base, status: "seen_before", because: `The same picture came with another story on ${earlier.publishedAt.slice(0, 10)}` };
  if (days !== null) return { ...base, status: "recent", because: `Put online ${days === 0 ? "within a day of" : `${days} days before`} the story. Nothing older was found` };
  return { ...base, status: "unknown", because: "The picture's address has no date and it has not been seen before" };
}
