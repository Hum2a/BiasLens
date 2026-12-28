/** Separate topic lean, framing lean and institutional trust axes + calibrated neutral midpoint (PRJ-5737, PRJ-5740, PRJ-5743). */
import {
  FRAMING_LEAN_ANCHORS,
  INSTITUTIONAL_TRUST_ANCHORS,
  LEAN_AXES_VERSION,
  NEUTRAL_LEAN_MIDPOINT,
  TOPIC_LEAN_ANCHORS,
} from "@biaslens/shared";

export interface LeanAxisScore {
  score: number; // -100..100 (left negative / right positive for lean; distrust negative / trust positive for trust axis)
  band: string;
  confidence: number;
  anchors: string[];
  leftHits?: number;
  rightHits?: number;
  centreHits?: number;
  trustHits?: number;
  distrustHits?: number;
}

export interface LeanAxes {
  version: string;
  topicLean: LeanAxisScore;
  framingLean: LeanAxisScore;
  institutionalTrust: LeanAxisScore;
  neutralMidpoint: { value: number; calibrated: boolean; method: string; tolerance: number };
  framingVsTopicGap: number;
  separation: { topicVsFraming: number; interpretation: string };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasTerm(hayLower: string, term: string): boolean {
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegex(term.toLowerCase())}(?:$|[^a-z0-9])`, "i").test(hayLower);
}

function matchBand(hay: string, anchors: readonly string[]): string[] {
  const matched = anchors.filter((t) => hasTerm(hay, t));
  // Avoid double-counting overlapping anchors in the same band ("tax cuts" vs no parent, "cover up" vs "cover-up").
  return matched.filter((t) => !matched.some((o) => o !== t && o.includes(t)));
}

function axisScore(leftHits: number, rightHits: number, centreHits: number, bandNames: [string, string, string]): LeanAxisScore {
  const total = leftHits + rightHits;
  const score = total === 0 ? 0 : Math.max(-100, Math.min(100, Math.round(((rightHits - leftHits) / total) * 100)));
  const band = score <= -15 ? bandNames[0] : score >= 15 ? bandNames[1] : bandNames[2];
  const confidence =
    total === 0
      ? centreHits > 0
        ? Math.min(0.75, Math.round((0.5 + 0.03 * centreHits) * 100) / 100)
        : 0.35
      : Math.min(0.95, Math.round((0.4 + 0.12 * total + 0.02 * centreHits) * 100) / 100);
  return { score, band, confidence, anchors: [], leftHits, rightHits, centreHits };
}

/** Compute topic lean, framing lean, institutional trust and neutral-midpoint metadata (English anchors). */
export function computeLeanAxes(title: string, excerpt?: string | null): LeanAxes {
  const hay = `${title ?? ""} ${excerpt ?? ""}`.toLowerCase();
  // Topic lean
  const tLeft = matchBand(hay, TOPIC_LEAN_ANCHORS.left);
  const tRight = matchBand(hay, TOPIC_LEAN_ANCHORS.right);
  const tCentre = matchBand(hay, TOPIC_LEAN_ANCHORS.centre);
  const topicLean: LeanAxisScore = {
    ...axisScore(tLeft.length, tRight.length, tCentre.length, ["left", "right", "centre"]),
    anchors: [...tLeft, ...tRight, ...tCentre].slice(0, 16),
  };
  // Framing lean
  const fLeft = matchBand(hay, FRAMING_LEAN_ANCHORS.left);
  const fRight = matchBand(hay, FRAMING_LEAN_ANCHORS.right);
  const fCentre = matchBand(hay, FRAMING_LEAN_ANCHORS.centre);
  const framingLean: LeanAxisScore = {
    ...axisScore(fLeft.length, fRight.length, fCentre.length, ["left", "right", "centre"]),
    anchors: [...fLeft, ...fRight, ...fCentre].slice(0, 16),
  };
  // Institutional trust / distrust
  const trust = matchBand(hay, INSTITUTIONAL_TRUST_ANCHORS.trust);
  const distrust = matchBand(hay, INSTITUTIONAL_TRUST_ANCHORS.distrust);
  const trustScore =
    trust.length + distrust.length === 0
      ? 0
      : Math.max(-100, Math.min(100, Math.round(((trust.length - distrust.length) / (trust.length + distrust.length)) * 100)));
  const trustBand = trustScore >= 15 ? "trust" : trustScore <= -15 ? "distrust" : "mixed";
  const institutionalTrust: LeanAxisScore = {
    score: trustScore,
    band: trustBand,
    confidence:
      trust.length + distrust.length === 0
        ? 0.35
        : Math.min(0.95, Math.round((0.4 + 0.12 * (trust.length + distrust.length)) * 100) / 100),
    anchors: [...trust, ...distrust].slice(0, 16),
    trustHits: trust.length,
    distrustHits: distrust.length,
  };
  const gap = Math.abs(topicLean.score - framingLean.score);
  return {
    version: LEAN_AXES_VERSION,
    topicLean,
    framingLean,
    institutionalTrust,
    neutralMidpoint: {
      value: NEUTRAL_LEAN_MIDPOINT,
      calibrated: true,
      method: "anchored centre-only text scores 0; calibrated on fixtures/evals/lean-calibration.json",
      tolerance: 8,
    },
    framingVsTopicGap: gap,
    separation: {
      topicVsFraming: gap,
      interpretation:
        gap >= 30
          ? "framing and topic lean diverge: headline wording pulls away from the underlying subject"
          : "framing and topic lean broadly aligned",
    },
  };
}
