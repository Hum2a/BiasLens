/** Visual-potential and format-fit rubric for every headline (PRJ-5762, PRJ-5763, PRJ-5765, PRJ-5766, PRJ-5767, PRJ-5769). */
import { MEME_FORMATS, scoreFormatFit, type MemeFormatDef } from "./formatCatalogue";

export const VISUAL_POTENTIAL_VERSION = "visual-potential-v1";
export const VISUAL_POTENTIAL_RULE =
  "dimensions (scene/character/prop/imageability/originalAssetReadiness) from deterministic cue spans; structures map list/quote/versus/timeline/explainer to original-asset catalogue formats; score = round(0.25*scene + 0.2*character + 0.2*prop + 0.25*imageability + 0.1*readiness); copyrighted_stills/ripped_assets are non-viable and penalised";

export type HeadlineStructure = "list" | "quote" | "versus" | "timeline" | "explainer";

export interface AssetPolicyViability {
  policy: string;
  viableOriginalAsset: boolean;
  penalty: number;
  reason: string;
}

const ALLOWED_ORIGINAL_POLICIES = new Set(["original_layout_only", "cc0_assets_only", "user_owned_assets_only"]);

/** Evaluate whether a format asset policy can be produced with original/owned/CC0 assets only (PRJ-5769). */
export function assessFormatAssetPolicy(policy: string): AssetPolicyViability {
  const p = String(policy ?? "").trim();
  if (ALLOWED_ORIGINAL_POLICIES.has(p)) {
    return { policy: p, viableOriginalAsset: true, penalty: 0, reason: "uses original layouts/CC0/user-owned assets only" };
  }
  if (p === "copyrighted_stills" || p === "publisher_image_required") {
    return { policy: p, viableOriginalAsset: false, penalty: 45, reason: "requires copyrighted/publisher stills; penalised and excluded from viable formats" };
  }
  if (p === "ripped_assets") {
    return { policy: p, viableOriginalAsset: false, penalty: 60, reason: "requires ripped/unlicensed assets; hard penalty and excluded" };
  }
  return { policy: p, viableOriginalAsset: false, penalty: 30, reason: "unknown/unverified asset rights; excluded from viable original-asset formats" };
}

const SCENE_TERMS = [
  "protest", "march", "rally", "ceremony", "court", "parliament", "stadium", "market", "street", "factory", "village",
  "island", "station", "airport", "hospital", "school", "council", "stage", "red carpet", "press conference", "crash",
  "explosion", "rescue", "storm", "flood", "election", "budget", "strike", "final", "derby", "launch", "summit",
  "hearing", "trial", "probe", "raid", "evacuation", "festival", "parade", "match",
];
const CHARACTER_TERMS = [
  "cat", "dog", "mayor", "chancellor", "minister", "worker", "fan", "crowd", "soldier", "scientist", "doctor", "nurse",
  "teacher", "driver", "commuter", "pensioner", "family", "child", "pilot", "player", "coach", "actor", "singer",
  "robot", "penguin", "animal", "resident", "student", "farmer", "chef", "king", "queen", "boss", "voter",
];
const PROP_TERMS = [
  "box", "budget", "ball", "football", "trophy", "medal", "rocket", "train", "bus", "car", "plane", "boat", "ship", "cheese",
  "fossil", "bone", "phone", "laptop", "robot", "microphone", "flag", "sign", "placard", "letter", "book", "album",
  "guitar", "painting", "cake", "fish", "hat", "crown", "key", "door", "bridge", "tower", "map", "coin", "money",
  "bill", "document", "report", "ticket", "ballot",
];
const METAPHOR_TERMS: { term: string; kind: "metaphor" | "visual_gag" | "literal_scene" }[] = [
  { term: "u-turn", kind: "metaphor" }, { term: "uturn", kind: "metaphor" }, { term: "head on collision", kind: "metaphor" },
  { term: "car crash", kind: "metaphor" }, { term: "train wreck", kind: "metaphor" }, { term: "meltdown", kind: "metaphor" },
  { term: "storm", kind: "metaphor" }, { term: "flood", kind: "metaphor" }, { term: "wave", kind: "metaphor" },
  { term: "tsunami", kind: "metaphor" }, { term: "battle", kind: "metaphor" }, { term: "war", kind: "metaphor" },
  { term: "showdown", kind: "metaphor" }, { term: "clash", kind: "metaphor" }, { term: "rollercoaster", kind: "metaphor" },
  { term: "circus", kind: "metaphor" }, { term: "pantomime", kind: "metaphor" }, { term: "farce", kind: "visual_gag" },
  { term: "maze", kind: "metaphor" }, { term: "minefield", kind: "metaphor" }, { term: "tightrope", kind: "metaphor" },
  { term: "balancing act", kind: "metaphor" }, { term: "house of cards", kind: "metaphor" }, { term: "domino", kind: "metaphor" },
  { term: "bombshell", kind: "visual_gag" }, { term: "explosion", kind: "metaphor" }, { term: "earthquake", kind: "metaphor" },
  { term: "volcano", kind: "metaphor" }, { term: "climbdown", kind: "metaphor" }, { term: "climb down", kind: "metaphor" },
  { term: "own goal", kind: "visual_gag" }, { term: "political football", kind: "metaphor" }, { term: "hot potato", kind: "metaphor" },
  { term: "cat out of the bag", kind: "visual_gag" }, { term: "elephant in the room", kind: "metaphor" },
  { term: "david vs goliath", kind: "metaphor" }, { term: "david and goliath", kind: "metaphor" }, { term: "red tape", kind: "metaphor" },
  { term: "goalposts", kind: "metaphor" }, { term: "tug of war", kind: "metaphor" }, { term: "arms race", kind: "metaphor" },
  { term: "space race", kind: "metaphor" }, { term: "horse race", kind: "metaphor" }, { term: "knife edge", kind: "metaphor" },
  { term: "boiling point", kind: "metaphor" }, { term: "pressure cooker", kind: "metaphor" }, { term: "shipwreck", kind: "metaphor" },
  { term: "sinking ship", kind: "metaphor" }, { term: "lifeboat", kind: "metaphor" }, { term: "wake-up call", kind: "metaphor" },
  { term: "smoking gun", kind: "visual_gag" }, { term: "golden goose", kind: "metaphor" }, { term: "cash cow", kind: "metaphor" },
  { term: "war chest", kind: "metaphor" }, { term: "battle bus", kind: "visual_gag" }, { term: "groundhog day", kind: "metaphor" },
  { term: "sword of damocles", kind: "metaphor" }, { term: "sleight of hand", kind: "visual_gag" }, { term: "smokescreen", kind: "metaphor" },
  { term: "window dressing", kind: "visual_gag" }, { term: "kick in the teeth", kind: "visual_gag" }, { term: "shot in the arm", kind: "visual_gag" },
  { term: "cat", kind: "literal_scene" }, { term: "dog", kind: "literal_scene" }, { term: "penguin", kind: "literal_scene" },
  { term: "cheese", kind: "literal_scene" }, { term: "fossil", kind: "literal_scene" }, { term: "rocket", kind: "literal_scene" },
];

const STRUCTURE_DEFS: { structure: HeadlineStructure; mappedFormat: string; pattern: RegExp }[] = [
  { structure: "list", mappedFormat: "tier-list", pattern: /\b(top|best|worst|ranking|ranked|list|every|\d+\s+things|round-?up)\b/i },
  { structure: "quote", mappedFormat: "reaction-caption", pattern: /["“”']|\b(says|said|tells|quoted?|quote)\b|:/i },
  { structure: "versus", mappedFormat: "two-panel-pov", pattern: /\b(vs\.?|versus|against|faces?|clash|showdown|head-to-head|row over|battle)\b/i },
  { structure: "timeline", mappedFormat: "before-after", pattern: /\b(before|after|then|now|timeline|since|finally|reverses?|u-?turn|years?|decades?|delayed|launch)\b/i },
  { structure: "explainer", mappedFormat: "long-description", pattern: /\b(explained|explainer|how|why|what|guide|budget|policy|bill|act|reform|inflation|rates|economy|election)\b/i },
];

export type VisualDimension = "scene" | "character" | "prop" | "metaphor" | "gag" | "literal_scene";

export interface VisualEvidenceSpan {
  term: string;
  dimension: VisualDimension;
  field: "headline" | "excerpt";
  start: number;
  end: number;
}

export interface HeadlineStructureMatch {
  structure: HeadlineStructure;
  mappedFormat: string;
  matchedTerms: string[];
}

export interface VisualPotentialResult {
  version: string;
  score: number;
  band: "low" | "medium" | "high";
  dimensions: {
    sceneClarity: number;
    characterClarity: number;
    propClarity: number;
    imageability: number;
    originalAssetReadiness: number;
  };
  structures: HeadlineStructureMatch[];
  mappedFormats: { structure: HeadlineStructure; formatId: string; assetPolicy: string; viableOriginalAsset: boolean }[];
  topFormat: string;
  topFormatScore: number;
  viableOriginalAssetFormats: string[];
  metaphors: { term: string; kind: "metaphor" | "visual_gag" | "literal_scene"; field: "headline" | "excerpt"; start: number; end: number }[];
  props: string[];
  characters: string[];
  evidence: VisualEvidenceSpan[];
  rubric: { version: string; dimensions: string[]; note: string };
  provenance: { version: string; rule: string; computedAt: string };
}

export interface VisualPotentialInput {
  title: string;
  excerpt?: string | null;
  topics?: string[];
  now?: Date;
  /** Optional catalogue override for asset-policy viability scoring tests (defaults to MEME_FORMATS). */
  catalogue?: (MemeFormatDef & { assetPolicy: string })[];
}

function escapeRegex(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findSpans(text: string, field: "headline" | "excerpt", term: string, dimension: VisualDimension, out: VisualEvidenceSpan[]): boolean {
  if (!text) return false;
  const rx = new RegExp(`(?:^|[^a-z0-9])(${escapeRegex(term)})(?=$|[^a-z0-9])`, "i");
  const m = rx.exec(text);
  if (!m) return false;
  const matched = m[1];
  const start = m.index + m[0].length - matched.length;
  out.push({ term: matched.toLowerCase(), dimension, field, start, end: start + matched.length });
  return true;
}

/** Compute visual-potential + format-fit scores and structure-to-format mapping for a headline. */
export function computeVisualPotential(input: VisualPotentialInput): VisualPotentialResult {
  const now = input.now ?? new Date();
  const title = String(input.title ?? "");
  const excerpt = String(input.excerpt ?? "");
  const fields: { text: string; field: "headline" | "excerpt" }[] = [
    { text: title, field: "headline" },
    { text: excerpt, field: "excerpt" },
  ];
  const evidence: VisualEvidenceSpan[] = [];
  const metaphors: VisualPotentialResult["metaphors"] = [];
  const props: string[] = [];
  const characters: string[] = [];
  let sceneHits = 0;
  let characterHits = 0;
  let propHits = 0;
  let metaphorHits = 0;
  let gagHits = 0;
  const seenEvidence = new Set<string>();
  const addEvidence = (s: VisualEvidenceSpan) => {
    const key = `${s.dimension}:${s.term}`;
    if (seenEvidence.has(key)) return;
    seenEvidence.add(key);
    evidence.push(s);
  };
  for (const { text, field } of fields) {
    for (const t of SCENE_TERMS) {
      const tmp: VisualEvidenceSpan[] = [];
      if (findSpans(text, field, t, "scene", tmp)) {
        sceneHits++;
        addEvidence(tmp[0]);
      }
    }
    for (const t of CHARACTER_TERMS) {
      const tmp: VisualEvidenceSpan[] = [];
      if (findSpans(text, field, t, "character", tmp)) {
        characterHits++;
        addEvidence(tmp[0]);
        if (!characters.includes(t)) characters.push(t);
      }
    }
    for (const t of PROP_TERMS) {
      const tmp: VisualEvidenceSpan[] = [];
      if (findSpans(text, field, t, "prop", tmp)) {
        propHits++;
        addEvidence(tmp[0]);
        if (!props.includes(t)) props.push(t);
      }
    }
    for (const m of METAPHOR_TERMS) {
      const dim: VisualDimension = m.kind === "metaphor" ? "metaphor" : m.kind === "visual_gag" ? "gag" : "literal_scene";
      const tmp: VisualEvidenceSpan[] = [];
      if (findSpans(text, field, m.term, dim, tmp)) {
        if (m.kind === "metaphor") metaphorHits++;
        else if (m.kind === "visual_gag") gagHits++;
        addEvidence(tmp[0]);
        const span = tmp[0];
        const duplicate = metaphors.some((x) => x.term === span.term && x.field === span.field && x.start === span.start);
        if (!duplicate) metaphors.push({ term: span.term, kind: m.kind, field, start: span.start, end: span.end });
      }
    }
  }
  // Deduplicate literal-scene terms that also appear as props/characters (keep cue evidence but avoid double counting dimensions).
  const literalCount = new Set(metaphors.filter((m) => m.kind === "literal_scene").map((m) => m.term)).size;
  const sceneClarity = Math.max(0, Math.min(100, Math.round(20 + sceneHits * 20 + literalCount * 8)));
  const characterClarity = Math.max(0, Math.min(100, Math.round(15 + characterHits * 22)));
  const propClarity = Math.max(0, Math.min(100, Math.round(15 + propHits * 20)));
  const imageability = Math.max(0, Math.min(100, Math.round(15 + metaphorHits * 24 + gagHits * 18 + sceneHits * 5)));
  const catalogue = input.catalogue ?? MEME_FORMATS;
  const policyByFormat = new Map(catalogue.map((f) => [f.id, assessFormatAssetPolicy(f.assetPolicy)]));
  const viableOriginalAssetFormats = catalogue.filter((f) => policyByFormat.get(f.id)?.viableOriginalAsset !== false).map((f) => f.id);
  // Structures -> mapped formats (all catalogue formats carry original-asset policies; non-viable policies are flagged).
  const structures: HeadlineStructureMatch[] = [];
  const mappedFormats: VisualPotentialResult["mappedFormats"] = [];
  for (const def of STRUCTURE_DEFS) {
    const matches = new Set<string>();
    for (const { text } of fields) {
      const global = new RegExp(def.pattern.source, "gi");
      let m: RegExpExecArray | null;
      while ((m = global.exec(text))) {
        if (m[0].trim()) matches.add(m[0].trim().toLowerCase());
        if (global.lastIndex === m.index) global.lastIndex++;
      }
    }
    if (matches.size > 0) {
      structures.push({ structure: def.structure, mappedFormat: def.mappedFormat, matchedTerms: [...matches].slice(0, 5) });
      const fmt = catalogue.find((f) => f.id === def.mappedFormat);
      const viability = fmt ? assessFormatAssetPolicy(fmt.assetPolicy) : assessFormatAssetPolicy("unknown");
      mappedFormats.push({ structure: def.structure, formatId: def.mappedFormat, assetPolicy: fmt?.assetPolicy ?? "unknown", viableOriginalAsset: viability.viableOriginalAsset });
    }
  }
  const formatScores = scoreFormatFit(
    { title, excerpt, topics: input.topics, memberCount: 1, biasSpread: 0 },
    { catalogue: catalogue as MemeFormatDef[] },
  );
  const viableSet = new Set(viableOriginalAssetFormats);
  const viableScores = formatScores.filter((s) => viableSet.has(s.formatId));
  const top = viableScores[0] ?? formatScores[0] ?? { formatId: "headline-remix", score: 0 };
  const topViability = policyByFormat.get(top.formatId) ?? assessFormatAssetPolicy("unknown");
  const originalAssetReadiness = Math.max(0, Math.min(100, 100 - Math.max(0, ...mappedFormats.map((m) => (m.viableOriginalAsset ? 0 : 30)), topViability.viableOriginalAsset ? 0 : topViability.penalty)));
  const score = Math.max(
    0,
    Math.min(100, Math.round(0.25 * sceneClarity + 0.2 * characterClarity + 0.2 * propClarity + 0.25 * imageability + 0.1 * originalAssetReadiness)),
  );
  const band: VisualPotentialResult["band"] = score >= 60 ? "high" : score >= 30 ? "medium" : "low";
  return {
    version: VISUAL_POTENTIAL_VERSION,
    score,
    band,
    dimensions: { sceneClarity, characterClarity, propClarity, imageability, originalAssetReadiness },
    structures,
    mappedFormats,
    topFormat: top.formatId,
    topFormatScore: top.score,
    viableOriginalAssetFormats,
    metaphors,
    props,
    characters,
    evidence,
    rubric: {
      version: VISUAL_POTENTIAL_VERSION,
      dimensions: ["sceneClarity", "characterClarity", "propClarity", "imageability", "originalAssetReadiness"],
      note: "Visual potential is a deterministic cue estimate (0-100), not a guarantee of a good meme; every mapped/top format is checked for original-asset viability.",
    },
    provenance: { version: VISUAL_POTENTIAL_VERSION, rule: VISUAL_POTENTIAL_RULE, computedAt: now.toISOString() },
  };
}
