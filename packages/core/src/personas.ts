/** Relatability personas + absurdity subscale + combination rule (PRJ-5758). */
import {
  ABSURDITY_ANCHORS,
  PERSONAS_VERSION,
  PERSONA_DEFINITIONS,
  PERSONA_TAG_THRESHOLD,
  RELATABILITY_PERSONAS,
  type PersonaName,
} from "@biaslens/shared";

export interface PersonaSpan {
  term: string;
  field: "headline" | "excerpt";
  start: number;
  end: number;
  text: string;
  weight: number;
}

export interface PersonaScore {
  persona: PersonaName;
  label: string;
  score: number;
  band: "high" | "medium" | "low" | "none";
  evidence: PersonaSpan[];
}

export interface RelatablePersonas {
  version: string;
  absurdity: { score: number; band: string; evidence: PersonaSpan[] };
  relatability: { score: number; band: string; evidence: PersonaSpan[] };
  personas: PersonaScore[];
  tags: PersonaName[];
  topPersona: PersonaName | null;
  combination: {
    version: string;
    rule: string;
    memeabilityContribution: number;
    absurdityWeight: number;
    relatabilityWeight: number;
  };
}

export const PERSONA_COMBINATION_VERSION = "persona-combination-v1";
export const PERSONA_COMBINATION_RULE =
  "relatability = clamp(round(0.7*topPersonaScore + 0.15*sum(otherPersonaScores)),0,100); memeabilityContribution = clamp(round(0.6*relatability + 0.4*absurdity),0,100)";

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findSpans(term: string, field: "headline" | "excerpt", text: string, weight: number, max = 2): PersonaSpan[] {
  if (!text) return [];
  const out: PersonaSpan[] = [];
  const rx = new RegExp(`(?:^|[^a-z0-9])(${escapeRegex(term)})(?=$|[^a-z0-9])`, "gi");
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null && out.length < max) {
    const matched = m[1];
    const start = m.index + m[0].lastIndexOf(matched);
    out.push({ term, field, start, end: start + matched.length, text: text.slice(start, start + matched.length), weight });
  }
  return out;
}

function bandFor(score: number, high = 35, medium = 15): "high" | "medium" | "low" | "none" {
  return score >= high ? "high" : score >= medium ? "medium" : score > 0 ? "low" : "none";
}

export function computePersonas(title: string, excerpt?: string | null): RelatablePersonas {
  const fields: { field: "headline" | "excerpt"; text: string }[] = [
    { field: "headline", text: title ?? "" },
    { field: "excerpt", text: excerpt ?? "" },
  ];
  const personas: PersonaScore[] = PERSONA_DEFINITIONS.map((def) => {
    let score = 0;
    const evidence: PersonaSpan[] = [];
    for (const anchor of def.anchors) {
      let matchedAny = false;
      for (const f of fields) {
        const spans = findSpans(anchor.term, f.field, f.text, anchor.weight);
        if (spans.length) {
          matchedAny = true;
          evidence.push(...spans);
        }
      }
      if (matchedAny) score += anchor.weight;
    }
    score = Math.min(100, Math.round(score));
    return { persona: def.id, label: def.label, score, band: bandFor(score), evidence: evidence.slice(0, 8) };
  });
  // Absurdity rubric (separate from personas)
  let absurdityScore = 0;
  const absurdityEvidence: PersonaSpan[] = [];
  for (const anchor of ABSURDITY_ANCHORS) {
    let matchedAny = false;
    for (const f of fields) {
      const spans = findSpans(anchor.term, f.field, f.text, anchor.weight);
      if (spans.length) {
        matchedAny = true;
        absurdityEvidence.push(...spans);
      }
    }
    if (matchedAny) absurdityScore += anchor.weight;
  }
  absurdityScore = Math.min(100, Math.round(absurdityScore));

  const sorted = [...personas].sort((a, b) => b.score - a.score || RELATABILITY_PERSONAS.indexOf(a.persona) - RELATABILITY_PERSONAS.indexOf(b.persona));
  const top = sorted[0];
  const othersSum = sorted.slice(1).reduce((n, p) => n + p.score, 0);
  const relatabilityScore = Math.max(0, Math.min(100, Math.round(0.7 * (top?.score ?? 0) + 0.15 * othersSum)));
  const tags = sorted.filter((p) => p.score >= PERSONA_TAG_THRESHOLD).slice(0, 3).map((p) => p.persona);
  const relatabilityEvidence = (top?.score ? top.evidence : []).slice(0, 8);
  const memeabilityContribution = Math.max(0, Math.min(100, Math.round(0.6 * relatabilityScore + 0.4 * absurdityScore)));
  return {
    version: PERSONAS_VERSION,
    absurdity: { score: absurdityScore, band: bandFor(absurdityScore, 40, 15), evidence: absurdityEvidence.slice(0, 10) },
    relatability: { score: relatabilityScore, band: bandFor(relatabilityScore, 30, 12), evidence: relatabilityEvidence },
    personas: sorted,
    tags,
    topPersona: tags[0] ?? null,
    combination: {
      version: PERSONA_COMBINATION_VERSION,
      rule: PERSONA_COMBINATION_RULE,
      memeabilityContribution,
      absurdityWeight: 0.4,
      relatabilityWeight: 0.6,
    },
  };
}
