/** Caption A/B variants, stable variant IDs and caption edit-back version history (PRJ-5897, PRJ-5886). */
import { validateCaption } from "./captions";
import { hashText64 } from "./memeDedupe";
import type { CaptionVersion } from "./schemas";

export const CAPTION_VARIANT_VERSION = "caption-variants-v1";
export const CAPTION_HISTORY_VERSION = "caption-history-v1";
export const DEFAULT_CAPTION_VARIANT_COUNT = 3;

export interface CaptionVariantDraft {
  variantId: string;
  style: string;
  text: string;
  passesGuardrails: boolean;
}

export function makeCaptionVariantId(style: string, text: string): string {
  const styleKey = String(style ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "variant";
  return `cv_${styleKey}_${hashText64(`${styleKey}|${String(text ?? "").trim()}`).slice(0, 8)}`;
}

/** Build up to `limit` validated caption variants with stable IDs; adds safe fallbacks if needed. */
export function buildCaptionVariants(
  candidates: { style: string; text: string }[],
  opts: { limit?: number; sourceUrl?: string | null; sourceTexts?: readonly string[] } = {},
): CaptionVariantDraft[] {
  const limit = Math.max(1, Math.min(5, opts.limit ?? DEFAULT_CAPTION_VARIANT_COUNT));
  const extras: { style: string; text: string }[] = [
    { style: "framing-check", text: "Framing check: compare how outlets told this story. #news" },
    { style: "straight", text: "Straight from the headline to your feed. #news" },
  ];
  const out: CaptionVariantDraft[] = [];
  const seen = new Set<string>();
  for (const c of [...candidates, ...extras]) {
    if (out.length >= limit) break;
    const text = String(c.text ?? "").trim();
    if (!text) continue;
    const v = validateCaption(text, { sourceUrl: opts.sourceUrl ?? undefined, allowSourceUrl: false, sourceTexts: opts.sourceTexts });
    if (!v.ok) continue;
    const variantId = makeCaptionVariantId(c.style, text);
    if (seen.has(variantId)) continue;
    seen.add(variantId);
    out.push({ variantId, style: c.style, text, passesGuardrails: true });
  }
  if (out.length === 0) {
    const fallback = "When the news writes its own caption. #news";
    const v = validateCaption(fallback, { sourceUrl: opts.sourceUrl ?? undefined, allowSourceUrl: false });
    out.push({ variantId: makeCaptionVariantId("fallback", fallback), style: "fallback", text: fallback, passesGuardrails: v.ok });
  }
  return out;
}

/** Recover the style segment from a stable variant id (`cv_<style>_<8hex>`), or null if malformed. */
export function styleFromCaptionVariantId(variantId: string | null | undefined): string | null {
  const m = String(variantId ?? "").match(/^cv_(.+)_[0-9a-f]{8}$/);
  return m ? m[1] : null;
}

export function findCaptionVariant(
  variants: { variantId?: string | null; style: string; text: string }[],
  variantId: string | null | undefined,
): { variantId: string; style: string; text: string } | null {
  if (!variantId) return null;
  const found = variants.find((v) => v.variantId === variantId);
  return found ? { variantId: found.variantId ?? makeCaptionVariantId(found.style, found.text), style: found.style, text: found.text } : null;
}

/** Append a new immutable caption version entry; version numbers start at 1 and never decrease. */
export function appendCaptionVersion(
  history: CaptionVersion[],
  entry: { text: string; actor: string; at: string; source: CaptionVersion["source"]; variantId?: string | null; style?: string | null; note?: string | null },
): CaptionVersion[] {
  const prior = Array.isArray(history) ? history : [];
  const nextVersion = prior.reduce((max, h) => Math.max(max, Number(h.version) || 0), 0) + 1;
  return [
    ...prior,
    {
      version: nextVersion,
      text: entry.text,
      at: entry.at,
      actor: entry.actor,
      source: entry.source,
      variantId: entry.variantId ?? null,
      style: entry.style ?? null,
      ...(entry.note ? { note: entry.note } : {}),
    },
  ];
}
