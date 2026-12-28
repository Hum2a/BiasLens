/** Meme template & image licensing provenance register (PRJ-6163). */
export const MEME_TEMPLATE_REGISTRY_VERSION = "meme-templates-v1";

export type TemplateProvenance = "owned" | "licensed" | "public_domain" | "cc0" | "stock_licensed" | "unknown" | "unlicensed";
export type TemplateStatus = "active" | "expired" | "quarantined" | "unknown";
export type TemplateKind = "layout" | "image_asset" | "texture";

export interface MemeTemplateRecord {
  id: string;
  name: string;
  kind: TemplateKind;
  provenance: TemplateProvenance;
  licence: string;
  licenceUrl?: string;
  source: string;
  author?: string;
  acquiredAt?: string;
  expiresAt: string | null;
  allowedCommercialUse: boolean;
  attributionRequired: boolean;
  status: TemplateStatus;
  notes?: string;
}

export const MEME_TEMPLATES: MemeTemplateRecord[] = [
  { id: "headline-remix", name: "Headline remix card", kind: "layout", provenance: "owned", licence: "BiasLens original layout (MIT)", source: "BiasLens design system", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active", notes: "Original CSS/SVG layout; no third-party imagery." },
  { id: "two-panel-pov", name: "Two-panel POV", kind: "layout", provenance: "owned", licence: "BiasLens original layout (MIT)", source: "BiasLens design system", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active", notes: "Original layout with empty frames filled by user-owned or licensed assets." },
  { id: "reaction-caption", name: "Reaction caption", kind: "layout", provenance: "owned", licence: "BiasLens original layout (MIT)", source: "BiasLens design system", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active" },
  { id: "before-after", name: "Before / after", kind: "layout", provenance: "owned", licence: "BiasLens original layout (MIT)", source: "BiasLens design system", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active" },
  { id: "lore-card", name: "Lore card", kind: "layout", provenance: "owned", licence: "BiasLens original layout (MIT)", source: "BiasLens design system", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active" },
  { id: "tier-list", name: "Tier list", kind: "layout", provenance: "owned", licence: "BiasLens original layout (MIT)", source: "BiasLens design system", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active" },
  { id: "chart", name: "Framing chart", kind: "layout", provenance: "owned", licence: "BiasLens original layout (MIT)", source: "BiasLens design system", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active" },
  { id: "long-description", name: "Long-description card", kind: "layout", provenance: "owned", licence: "BiasLens original layout (MIT)", source: "BiasLens design system", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active" },
  { id: "halftone-pattern-cc0", name: "Halftone dot pattern", kind: "texture", provenance: "cc0", licence: "CC0-1.0", licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/", source: "BiasLens generated procedural pattern (dedicated CC0)", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active" },
  { id: "paper-grain-cc0", name: "Paper grain texture", kind: "texture", provenance: "cc0", licence: "CC0-1.0", licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/", source: "BiasLens generated procedural texture (dedicated CC0)", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active" },
  { id: "speech-bubble-cc0", name: "Speech bubble vector", kind: "image_asset", provenance: "cc0", licence: "CC0-1.0", licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/", source: "BiasLens original vector asset (dedicated CC0)", author: "BiasLens", acquiredAt: "2026-12-28", expiresAt: null, allowedCommercialUse: true, attributionRequired: false, status: "active" },
];

export interface TemplatePublishability {
  templateId: string;
  publishable: boolean;
  status: TemplateStatus;
  reasons: string[];
}

/** A template can be published only with a provenance record, allowed active licence, commercial-use permission and unexpired term. */
export function evaluateTemplatePublishable(template: MemeTemplateRecord | null | undefined, now: Date = new Date()): TemplatePublishability {
  if (!template) return { templateId: "unknown", publishable: false, status: "unknown", reasons: ["no provenance record — unknown templates cannot be published"] };
  const reasons: string[] = [];
  if (!template.provenance || template.provenance === "unknown" || template.provenance === "unlicensed") reasons.push(`unknown or unlicensed provenance (${template.provenance ?? "missing"})`);
  if (!template.licence || !template.licence.trim()) reasons.push("missing licence");
  if (!template.source || !template.source.trim()) reasons.push("missing source/provenance record");
  if (template.status === "expired") reasons.push("template status is expired");
  if (template.status === "quarantined") reasons.push("template is quarantined");
  if (template.status === "unknown") reasons.push("template status is unknown");
  if (template.expiresAt) {
    const exp = Date.parse(template.expiresAt);
    if (!Number.isFinite(exp) || exp <= now.getTime()) reasons.push(`licence expired at ${template.expiresAt}`);
  }
  if (!template.allowedCommercialUse) reasons.push("commercial use is not permitted by the recorded licence");
  if (template.attributionRequired && !template.author) reasons.push("attribution required but author not recorded");
  const publishable = reasons.length === 0;
  return { templateId: template.id, publishable, status: publishable ? "active" : template.expiresAt && Date.parse(template.expiresAt) <= now.getTime() ? "expired" : template.status === "unknown" ? "unknown" : template.status, reasons };
}

export function isTemplatePublishable(id: string, now: Date = new Date(), registry: MemeTemplateRecord[] = MEME_TEMPLATES): boolean {
  const rec = registry.find((t) => t.id === id);
  return evaluateTemplatePublishable(rec, now).publishable;
}

/** Only publishable templates may be suggested/handed off; unknown or expired template ids are dropped. */
export function filterPublishableTemplates(ids: string[], now: Date = new Date(), registry: MemeTemplateRecord[] = MEME_TEMPLATES): string[] {
  return ids.filter((id) => isTemplatePublishable(id, now, registry));
}

export function auditMemeTemplateRegistry(templates: MemeTemplateRecord[] = MEME_TEMPLATES, now: Date = new Date()) {
  const evaluated = templates.map((t) => ({ template: t, publishability: evaluateTemplatePublishable(t, now) }));
  const withProvenance = templates.filter((t) => Boolean(t.provenance && t.source && t.licence));
  return {
    version: MEME_TEMPLATE_REGISTRY_VERSION,
    generatedAt: now.toISOString(),
    counts: {
      total: templates.length,
      publishable: evaluated.filter((e) => e.publishability.publishable).length,
      blocked: evaluated.filter((e) => !e.publishability.publishable).length,
      withProvenanceRecord: withProvenance.length,
    },
    allHaveProvenanceRecord: withProvenance.length === templates.length,
    blocked: evaluated.filter((e) => !e.publishability.publishable).map((e) => ({ id: e.template.id, name: e.template.name, reasons: e.publishability.reasons })),
    templates: evaluated.map((e) => ({ ...e.template, publishable: e.publishability.publishable, blockReasons: e.publishability.reasons })),
  };
}
