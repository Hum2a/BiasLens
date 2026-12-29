/** Long-description generator inputs and section spec for @unsolicited.lore.drops (PRJ-5890). */
import { findPersonalNames } from "./captions";
import { HASHTAG_STRATEGY_CAP, isHashtagAllowed, suggestHashtags } from "./hashtags";

export const LONG_DESCRIPTION_VERSION = "long-description-v1";
export const LONG_DESCRIPTION_SECTIONS = ["hook", "lore", "receipts", "hashtags"] as const;

export interface LongDescriptionInput {
  /** Story dossier fields (metadata-only: headline/link/excerpt + topics/entities). */
  headline: string;
  excerpt?: string | null;
  sourceName: string;
  sourceUrl: string;
  topics?: string[];
  entities?: { name: string; type: string }[];
  /** Chosen angle (id/label/description). */
  angle?: { id: string; label: string; description?: string | null } | null;
  /** Optional meme line/caption from the editor (personal names are masked in generated drafts). */
  memeText?: string | null;
  /** Source/citation links from the dossier (sourceUrl is always included in receipts). */
  sourceLinks?: { label: string; url: string }[];
  /** Optional pre-ranked hashtags (still banned-checked and capped). */
  hashtags?: string[];
  maxHashtags?: number;
  now?: Date;
}

export interface LongDescriptionDraft {
  version: string;
  generated: true;
  label: "generated_long_description";
  sections: {
    hook: string;
    lore: string;
    receipts: string;
    hashtags: string;
  };
  sourceLinks: { label: string; url: string }[];
  hashtags: string[];
  inputsUsed: string[];
  captionSafetyNote: string;
  provenance: { version: string; spec: string; computedAt: string };
}

function maskPersonalNames(text: string): string {
  let out = String(text ?? "");
  for (const name of findPersonalNames(out)) {
    const rx = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`, "gi");
    out = out.replace(rx, "[name omitted]");
  }
  return out;
}

/** Deterministically build a sectioned long-description draft: hook, lore, receipts, hashtags. */
export function buildLongDescription(input: LongDescriptionInput): LongDescriptionDraft {
  const now = input.now ?? new Date();
  const safeHeadline = maskPersonalNames(String(input.headline ?? "").trim());
  const safeExcerpt = maskPersonalNames(String(input.excerpt ?? "").trim()).slice(0, 240);
  const safeMeme = input.memeText ? maskPersonalNames(String(input.memeText).trim()) : "";
  const entities = (input.entities ?? []).map((e) => ({ name: maskPersonalNames(String(e.name ?? "").trim()), type: String(e.type ?? "entity") })).filter((e) => e.name);
  const topics = (input.topics ?? []).map((t) => String(t).toLowerCase()).filter(Boolean);

  const links: { label: string; url: string }[] = [];
  const seenUrls = new Set<string>();
  const addLink = (label: string, url: string) => {
    const clean = String(url ?? "").trim();
    if (!clean || seenUrls.has(clean)) return;
    seenUrls.add(clean);
    links.push({ label: String(label ?? "Source").trim() || "Source", url: clean });
  };
  addLink(input.sourceName || "Original source", input.sourceUrl);
  for (const l of input.sourceLinks ?? []) addLink(l.label, l.url);

  const hookParts: string[] = [];
  if (input.angle) {
    hookParts.push(`${input.angle.label}${input.angle.description ? ` — ${input.angle.description}` : ""}`);
  }
  hookParts.push(safeHeadline ? `Headline: "${safeHeadline}"` : "Headline unavailable; use the linked source.");
  if (safeMeme) hookParts.push(`Meme line: "${safeMeme}"`);
  const hook = hookParts.join(" ");

  const loreParts: string[] = [];
  if (safeExcerpt) loreParts.push(safeExcerpt);
  if (entities.length) {
    const names = entities.slice(0, 6).map((e) => `${e.name}${e.type && e.type !== "entity" ? ` (${e.type})` : ""}`);
    loreParts.push(`Key context: ${names.join(", ")}.`);
  }
  if (topics.length) loreParts.push(`Topics: ${topics.slice(0, 4).join(", ")}.`);
  if (loreParts.length === 0) loreParts.push("No extra context supplied; keep the lore section limited to the headline and linked source.");
  const lore = loreParts.join(" ");

  const receipts = [
    `Source: ${input.sourceName || "Original source"}`,
    ...links.map((l) => `${l.label} — ${l.url}`),
    "Receipts rule: quote the headline with attribution and link back to the original; do not use publisher images.",
  ].join("\n");

  const cap = Math.max(1, Math.min(HASHTAG_STRATEGY_CAP, Math.floor(input.maxHashtags ?? HASHTAG_STRATEGY_CAP)));
  const suggested = input.hashtags?.length
    ? input.hashtags
    : suggestHashtags({
        title: safeHeadline,
        excerpt: safeExcerpt,
        topics,
        entities: entities.filter((e) => e.type !== "person"),
        maxTags: cap,
      }).hashtags.map((h) => h.tag);
  const hashtags: string[] = [];
  for (const raw of suggested) {
    if (hashtags.length >= cap) break;
    const tag = String(raw).startsWith("#") ? String(raw) : `#${raw}`;
    if (!isHashtagAllowed(tag)) continue;
    if (!hashtags.includes(tag)) hashtags.push(tag);
  }
  if (hashtags.length === 0) hashtags.push("#news");

  return {
    version: LONG_DESCRIPTION_VERSION,
    generated: true,
    label: "generated_long_description",
    sections: {
      hook,
      lore,
      receipts,
      hashtags: hashtags.join(" "),
    },
    sourceLinks: links,
    hashtags,
    inputsUsed: ["story dossier (headline/excerpt/url/topics)", "angle", "meme text (optional)", "entities (metadata)", "source links", `hashtag cap ${cap}`],
    captionSafetyNote: "Generated draft; personal names are masked as [name omitted] so automated posts stay within caption guardrails. Verify facts and attribution before posting.",
    provenance: { version: LONG_DESCRIPTION_VERSION, spec: LONG_DESCRIPTION_SECTIONS.join(" -> "), computedAt: now.toISOString() },
  };
}
