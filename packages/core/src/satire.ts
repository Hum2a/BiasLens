/** Satire/parody detection: source registry + article-level classifier (PRJ-5674). */
import { hasWholeTerm } from "@biaslens/shared";
import {
  SATIRE_BORDERLINE_MAX,
  SATIRE_BORDERLINE_THRESHOLD,
  SATIRE_SOURCES,
  SATIRE_STATEMENT,
  SATIRE_TEMPLATE_CUES,
  SATIRE_TITLE_LABEL,
  SATIRE_URL_SECTION,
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
  "satire source registry match -> isSatire (0.98); else a satire label in the headline, summary or address -> isSatire (0.9); else satire phrases adding up to 0.5 -> borderline, never isSatire";

function hasTerm(hayLower: string, term: string): boolean {
  return hasWholeTerm(hayLower, term);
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
      return hasTerm(idHay, aL) || hasTerm(idHay, idForm);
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
  if (SATIRE_TITLE_LABEL.test(input.title ?? "")) evidence.push("labelled satire in the headline");
  if (SATIRE_STATEMENT.test(input.excerpt ?? "")) evidence.push("the summary says it is satire");
  if (SATIRE_URL_SECTION.test(input.url ?? "")) evidence.push("filed under satire");
  if (evidence.length) {
    return {
      version: SATIRE_VERSION,
      isSatire: true,
      borderline: false,
      kind: "article_classifier",
      confidence: 0.9,
      label: "satire",
      labelText: "Satire / parody (labelled by the outlet)",
      evidence,
      provenance: { version: SATIRE_VERSION, rule: SATIRE_RULE },
    };
  }
  const hay = `${input.title ?? ""} ${input.excerpt ?? ""}`.toLowerCase();
  let confidence = 0;
  for (const cue of SATIRE_TEMPLATE_CUES) {
    if (hasTerm(hay, cue.cue)) {
      confidence += cue.weight;
      evidence.push(`template cue: ${cue.label}`);
    }
  }
  confidence = Math.min(SATIRE_BORDERLINE_MAX, Math.round(confidence * 100) / 100);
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
