/** Controversy direction (punching up vs down), brand-safety ladder and review triggers (PRJ-5771). */
export const CONTROVERSY_VERSION = "controversy-v1";
export const CONTROVERSY_RULE =
  "direction = (up-down)/(up+down)*100; brand-safety ladder: hardBlock -> exclude; risk>=60 or direction<=-50 or controversy>=75 or cues>=4 -> human_review; controversy>=40 or direction<0 -> label_caution; else allow; hardBlock = risk>=85 or hard risk flag or (direction<=-70 and >=2 vulnerable targets with cues)";

export const POWER_TARGETS = [
  "prime minister", "chancellor", "government", "ministers", "minister", "parliament", "mps", "council", "councillors",
  "mayor", "nhs trust", "police", "ceo", "billionaire", "big tech", "bank", "energy giant", "party leader", "cabinet",
  "whitehall", "westminster", "downing street", "corporation", "company bosses", "executive", "landlord association",
];
export const VULNERABLE_TARGETS = [
  "benefits claimants", "claimants", "disabled people", "disabled", "unemployed", "homeless people", "homeless",
  "refugees", "migrants", "asylum seekers", "pensioners", "children", "schoolchildren", "patients", "victims",
  "transgender people", "single mothers", "food bank users", "sick", "elderly", "vulnerable people", "minority",
  "religious group",
];
export const CONTROVERSY_CUES = [
  "row", "fury", "outrage", "backlash", "scandal", "protest", "strike", "boycott", "petition", "angry", "slammed",
  "criticised", "criticized", "divided", "debate", "sparks", "sparked", "controversial", "furious", "flames", "furore", "clash",
];
const HARD_BLOCK_FLAGS = new Set(["graphic_violence", "self_harm", "sexual_content", "hate_targeting"]);

function matchTerms(hay: string, terms: string[]): string[] {
  const out: string[] = [];
  for (const t of terms) {
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`, "i").test(hay)) out.push(t);
  }
  return out;
}

export interface ControversyResult {
  version: string;
  direction: "punching_up" | "punching_down" | "neutral" | "mixed";
  punchDirection: number;
  upHits: number;
  downHits: number;
  targets: { powerful: string[]; vulnerable: string[] };
  controversyScore: number;
  band: "low" | "medium" | "high";
  brandSafety: { level: "green" | "amber" | "red" | "blocked"; action: "allow" | "label_caution" | "human_review" | "exclude"; reasons: string[] };
  reviewTrigger: { required: boolean; reasons: string[] };
  hardBlock: boolean;
  provenance: { version: string; rule: string };
}

export function computeControversy(input: {
  title: string;
  excerpt?: string | null;
  riskScore?: number;
  riskFlags?: string[];
}): ControversyResult {
  const hay = `${input.title ?? ""} ${input.excerpt ?? ""}`.toLowerCase();
  const powerful = matchTerms(hay, POWER_TARGETS);
  const vulnerable = matchTerms(hay, VULNERABLE_TARGETS);
  const cues = matchTerms(hay, CONTROVERSY_CUES);
  const upHits = powerful.length;
  const downHits = vulnerable.length;
  const total = upHits + downHits;
  const punchDirection = total === 0 ? 0 : Math.max(-100, Math.min(100, Math.round(((upHits - downHits) / total) * 100)));
  const direction: ControversyResult["direction"] =
    punchDirection >= 20 ? "punching_up" : punchDirection <= -20 ? "punching_down" : total > 0 ? "mixed" : "neutral";
  const riskScore = Math.max(0, Math.min(100, Math.round(input.riskScore ?? 0)));
  const flags = [...new Set(input.riskFlags ?? [])];
  const hardFlags = flags.filter((f) => HARD_BLOCK_FLAGS.has(f));
  const controversyScore = Math.max(0, Math.min(100, Math.round(cues.length * 12 + riskScore * 0.35)));
  const band: ControversyResult["band"] = controversyScore >= 65 ? "high" : controversyScore >= 35 ? "medium" : "low";
  const hardBlock = riskScore >= 85 || hardFlags.length > 0 || (punchDirection <= -70 && downHits >= 2 && cues.length >= 1);
  const reviewReasons: string[] = [];
  if (hardBlock) reviewReasons.push(`hard-block: ${hardFlags.length ? `risk flags ${hardFlags.join(", ")}` : `risk ${riskScore} / punching down at ${vulnerable.join(", ")}`}`);
  if (riskScore >= 60) reviewReasons.push(`risk score ${riskScore} >= 60 review threshold`);
  if (punchDirection <= -50) reviewReasons.push(`punching down (direction ${punchDirection}) targeting ${vulnerable.join(", ")}`);
  if (controversyScore >= 75) reviewReasons.push(`high controversy score ${controversyScore}`);
  if (cues.length >= 4) reviewReasons.push(`multiple controversy cues (${cues.join(", ")})`);
  const reviewRequired = hardBlock || riskScore >= 60 || punchDirection <= -50 || controversyScore >= 75 || cues.length >= 4;
  let level: ControversyResult["brandSafety"]["level"];
  let action: ControversyResult["brandSafety"]["action"];
  if (hardBlock) {
    level = "blocked";
    action = "exclude";
  } else if (reviewRequired) {
    level = "red";
    action = "human_review";
  } else if (controversyScore >= 40 || punchDirection < 0) {
    level = "amber";
    action = "label_caution";
  } else {
    level = "green";
    action = "allow";
  }
  const reasons = [...reviewReasons];
  if (action === "label_caution" && reasons.length === 0) reasons.push(`controversy score ${controversyScore} / direction ${direction}`);
  if (action === "allow") reasons.push("no controversy/trust triggers fired");
  return {
    version: CONTROVERSY_VERSION,
    direction,
    punchDirection,
    upHits,
    downHits,
    targets: { powerful, vulnerable },
    controversyScore,
    band,
    brandSafety: { level, action, reasons },
    reviewTrigger: { required: reviewRequired, reasons: reviewReasons },
    hardBlock,
    provenance: { version: CONTROVERSY_VERSION, rule: CONTROVERSY_RULE },
  };
}
