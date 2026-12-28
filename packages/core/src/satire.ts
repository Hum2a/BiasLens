/** Satire/parody detection: source registry + article-level classifier (PRJ-5674). */
import {
  SATIRE_BORDERLINE_THRESHOLD,
  SATIRE_EXPLICIT_MARKERS,
  SATIRE_SOURCES,
  SATIRE_TEMPLATE_CUES,
  SATIRE_THRESHOLD,
  SATIRE_VERSION,
} from "@biaslens/shared";

export interface SatireClassification {
  version: string;
  isSatire: boolean;
  borderline: boolean;
  kind: "source_registry" | "article_classifier" | "none";
  confidence: number;
  label: string | null;
  labelText: string | null;
  evidence: string[];
  provenance: { version: string; rule: string };
}

export const SATIRE_RULE =
  "satire source registry match -> isSatire (0.98); else explicit markers + template cues weighted score >= 0.6 -> isSatire; 0.25..0.6 -> borderline low confidence";

function hasTerm(hayLower: string, term: string): boolean {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`, "i").test(hayLower);
}

export function detectSatire(input: {
  title: string;
  excerpt?: string | null;
  sourceId?: string | null;
  sourceName?: string | null;
  feedId?: string | null;
  url?: string | null;
  publisherName?: string | null;
}): SatireClassification {
  const evidence: string[] = [];
  let host = "";
  try {
    if (input.url) host = new URL(input.url).hostname.toLowerCase();
  } catch {
    host = "";
  }
  const idHay = [input.sourceId, input.sourceName, input.feedId, input.publisherName].filter(Boolean).join(" ").toLowerCase();
  // 1) Known satire source registry (by domain, source name/alias/id)
  for (const src of SATIRE_SOURCES) {
    const domainHit = src.domains.some((d) => host === d || host.endsWith(`.${d}`));
    const aliasHit = src.aliases.some((a) => {
      const aL = a.toLowerCase();
      const idForm = aL.replace(/\s+/g, "-");
      return idHay.includes(aL) || (input.sourceId ?? "").toLowerCase() === src.id || (input.sourceId ?? "").toLowerCase().includes(idForm);
    });
    if (domainHit || aliasHit) {
      return {
        version: SATIRE_VERSION,
        isSatire: true,
        borderline: false,
        kind: "source_registry",
        confidence: 0.98,
        label: "satire",
        labelText: `Satire / parody (${src.name})`,
        evidence: [`satire source: ${src.name}`],
        provenance: { version: SATIRE_VERSION, rule: SATIRE_RULE },
      };
    }
  }
  // 2) Article-level classifier for general outlets
  const hay = `${input.title ?? ""} ${input.excerpt ?? ""}`.toLowerCase();
  let confidence = 0;
  for (const marker of SATIRE_EXPLICIT_MARKERS) {
    if (hasTerm(hay, marker)) {
      confidence += 0.7;
      evidence.push(`explicit marker: ${marker}`);
    }
  }
  for (const cue of SATIRE_TEMPLATE_CUES) {
    if (hasTerm(hay, cue.cue)) {
      confidence += cue.weight;
      evidence.push(`template cue: ${cue.label}`);
    }
  }
  confidence = Math.min(0.95, Math.round(confidence * 100) / 100);
  if (confidence >= SATIRE_THRESHOLD) {
    return {
      version: SATIRE_VERSION,
      isSatire: true,
      borderline: false,
      kind: "article_classifier",
      confidence,
      label: "satire",
      labelText: "Satire / parody (article classifier)",
      evidence: evidence.slice(0, 8),
      provenance: { version: SATIRE_VERSION, rule: SATIRE_RULE },
    };
  }
  if (confidence >= SATIRE_BORDERLINE_THRESHOLD) {
    return {
      version: SATIRE_VERSION,
      isSatire: false,
      borderline: true,
      kind: "article_classifier",
      confidence,
      label: "borderline_satire",
      labelText: "Possibly satirical (unconfirmed, low confidence)",
      evidence: evidence.slice(0, 8),
      provenance: { version: SATIRE_VERSION, rule: SATIRE_RULE },
    };
  }
  return {
    version: SATIRE_VERSION,
    isSatire: false,
    borderline: false,
    kind: "none",
    confidence: 0.05,
    label: null,
    labelText: null,
    evidence: [],
    provenance: { version: SATIRE_VERSION, rule: SATIRE_RULE },
  };
}
