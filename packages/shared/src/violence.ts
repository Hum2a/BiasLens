/**
 * Violence / tragedy severity model, part of risk-v6.
 *
 * risk-v1 treated all violence as one flat 35-point category matched on a few exact words, so
 * "US launches 'precision strike'" or "killers of seven civilians" scored like a mild topic and could be
 * recommended as meme material. risk-v2 grades severity and understands inflections, armed-conflict phrasing
 * and figurative uses ("price war", "strike action", "killed it").
 *
 * Violence on its own never reaches the 85 hard block: war and crime are legitimate news and must stay visible in
 * the reader. It does cross the 60 review line, which is what keeps it out of meme picks.
 *
 * risk-v3 adds harm to children and phrasings that risk-v2 scored 0, such as "three children die".
 * risk-v4 adds sexual offences (rubrics.ts); the violence grading is unchanged.
 * risk-v5 adds children who are beaten, burned, starved or bullied.
 * risk-v6 adds people who are trafficked, and Epstein named by surname only (rubrics.ts).
 */
export const VIOLENCE_RUBRIC_VERSION = "violence-v2";
export const RISK_MODEL_VERSION = "risk-v6";

export type ViolenceTier = "mass_violence" | "armed_conflict" | "lethal" | "child_harm" | "death_tragedy" | "injury_crime" | "conflict_context";
export type ViolenceBand = "none" | "low" | "medium" | "high" | "severe";

export const VIOLENCE_TIER_SCORES: Record<ViolenceTier, number> = {
  mass_violence: 80,
  lethal: 72,
  child_harm: 70,
  armed_conflict: 68,
  death_tragedy: 64,
  injury_crime: 45,
  conflict_context: 20,
};

/** Violence-only risk ceiling: below the 85 hard block, above the 60 human-review line. */
export const VIOLENCE_RISK_CEILING = 84;

/** Figurative or non-violent phrases removed before matching. */
const FIGURATIVE: RegExp[] = [
  /\b(price|bidding|trade|culture|turf|ratings|streaming|console|tariff|words?) wars?\b/g,
  /\bwars? of (words|attrition)\b/g,
  /\bstar wars\b/g,
  /\b(war|death) (chest|metal|stranding|star)\b/g,
  /\bgod of war\b/g,
  /\b(heart|panic|asthma|anxiety|cyber|ransomware|phishing) ?-?attacks?\b/g,
  /\bdead ?-?(heat|end|ends|line|lines|ringer|weight|wood|lift|lifts|sea|rubber|ball|cert)\b/g,
  /\b(murder mystery|murder on the dancefloor|only murders in the building)\b/g,
  /\b(killer (whale|heels|app|feature|instinct|sudoku|look|looks|recipe|deal)s?|kill ?-?switch|kill time|killing time|killed it|killing it|dressed to kill|killjoy)\b/g,
  /\b(box office|bath|photo|f|cherry|carbs?|sugar|calorie|stink) ?-?bombs?\b/g,
  /\bbomb cyclone\b/g,
  /\bshooting (stars?|guard|schedule|location|script|hoops)\b/g,
  /\bexplosions? (of|in) (colou?r|flavou?r|interest|demand|popularity|sales)\b/g,
  /\b(to die for|die ?-?hards?|never say die|diecast|die cut|die (down|out)|habits die|hill (i|you|we|he|she|they)('ll| will|'d| would)? ?die on|die on (this|that|the|every) hill|dying (to (know|see|meet|hear|try|get)|art|trade|breed|embers|minutes|seconds))\b/g,
  /'s body (language|clock|positivity|image|confidence|shape|fat)\b/g,
  /\b(dead|death) (pool|by chocolate)\b/g,
  /\b(sketches?|jokes?|gags?|shots?) fired\b/g,
  /\bmissile command\b/g,
  /\bthe killers (guitarist|frontman|singer|drummer|bassist|gig|tour|album|concert)\b/g,
  /\bstop ?'?killing'? (the players|man utd|the vibe|the game)\b/g,
];

interface TierRule {
  tier: ViolenceTier;
  pattern: RegExp;
}

/** Countries and territories used only to disambiguate "strike"/"attack" from labour disputes and sport. */
const PLACES =
  "afghanistan|armenia|azerbaijan|belarus|britain|china|colombia|congo|cuba|egypt|estonia|ethiopia|finland|gaza|georgia|greenland|havana|india|iran|iraq|israel|jordan|kashmir|kyiv|latvia|lebanon|libya|lithuania|mali|mexico|moldova|moscow|myanmar|nato|niger|nigeria|north korea|pakistan|palestine|panama|poland|qatar|russia|rwanda|saudi arabia|somalia|south korea|sudan|syria|taiwan|tehran|the us|turkey|ukraine|venezuela|west bank|yemen";

const RULES: TierRule[] = [
  { tier: "mass_violence", pattern: /\b(genocid(e|al)|ethnic cleansing|mass (shooting|stabbing|killing|murder|grave)s?|war crimes?|terror(ist)? attacks?|suicide bomb(er|ing|ings|ers)?|school shootings?|killing spree)\b/g },
  { tier: "lethal", pattern: /\b(kill(s|ed|ers?|ings?)?|murder(s|ed|er|ers|ing|ous)?|homicides?|manslaughter|assassinat(e|ed|ion|ions)|shot dead|stabbed to death|beaten to death|lynch(ed|ing|ings)|femicides?|infanticide)\b/g },
  { tier: "armed_conflict", pattern: /\b(air ?-?strikes?|(precision|military|missile|drone|retaliatory|us|u\.s\.|israeli|russian|american|cuban|iranian|ukrainian) (strikes?|attacks?)|missiles?|warheads?|shell(ing|ed) (of|by|in|on|kill\w*)|bomb(s|ed|er|ers|ing|ings|ardment)?|invasion|invad(e|ed|es|ing)|incursions?|war|wars|warfare|warzone|hostages?|genocidal|terror(ism|ists?)?)\b/g },
  { tier: "armed_conflict", pattern: new RegExp(`\\b(strikes?|attacks?|assault|offensive|raids?) (on|against|in) (${PLACES})\\b`, "g") },
  { tier: "armed_conflict", pattern: new RegExp(`\\b(attack(ed|s|ing)?|struck|str(ikes|iking)) (${PLACES})\\b`, "g") },
  { tier: "armed_conflict", pattern: new RegExp(`\\b(${PLACES}) (attacks?|strikes?|offensive|raids?)\\b`, "g") },
  { tier: "child_harm", pattern: /\b(child(ren)?|baby|babies|infant|toddler|minor)( sex(ual)?)? (abuse|cruelty|neglect|exploitation|trafficking)\b|\b(abus(e|ed|ing)|grooming|groomed) (of )?(a )?(child(ren)?|girls?|boys?|pupils?|minors?)\b|\bgrooming gangs?\b/g },
  { tier: "death_tragedy", pattern: /\b(dead|deaths?|dies?|died|dying|deadly|fatal(ly|ity|ities)?|death toll|bod(y|ies) (found|recovered|discovered)|(?:'s|man|woman|boy|girl|baby|teenager) body|(?:lost|losing|loses?) (?:his|her|their) li(fe|ves)|mourn(s|ed|ers|ing)?|perish(ed)?|funerals?|bereaved|obituar(y|ies)|drown(s|ed|ing|ings)?|plane crash|stillb(orn|irth))\b/g },
  { tier: "injury_crime", pattern: /\b(shootings?|shot (at|by|in|and|several|multiple|twice)|gun(man|men|fire|shots?)|open(ed|s) fire|stab(bed|bing|bings|s)?|knife (attack|crime)s?|explosions?|explosives?|assault(s|ed|ing)?|attacker|attacked|wounded|casualt(y|ies)|injur(ed|ies|es|ing)|violen(t|ce|tly)|riot(s|ed|ers|ing)?|kidnap(s|ped|ping|pers?)?|abduct(s|ed|ion|ions)?|tortur(e|ed|ing)|domestic abuse|raci(al|ally|st) abus(e|ed|ing)|(shark|dog|bear|crocodile|animal|acid|sex) attacks?|hurt (in|after|as|by|when)|in hospital (after|with)|hospitalis(ed|es)|arson(ist)?|massacred?)\b/g },
  { tier: "conflict_context", pattern: /\b(troops?|soldiers?|militants?|insurgents?|paramilitar(y|ies)|ceasefire|truce|armed forces|military (action|base|facility|operation|force|campaign)|warships?|weapons?|airspace|sanctions|hamas|hezbollah|taliban|isis|islamic state)\b/g },
];

export interface ViolenceAssessment {
  version: string;
  score: number;
  band: ViolenceBand;
  tier: ViolenceTier | null;
  matches: { tier: ViolenceTier; term: string }[];
}

function bandFor(score: number): ViolenceBand {
  if (score >= 78) return "severe";
  if (score >= 60) return "high";
  if (score >= 40) return "medium";
  return score > 0 ? "low" : "none";
}

const CHILD = /\b(child(ren)?|baby|babies|infants?|toddlers?|(school)?(boys?|girls?)|pupils?)\b/;

/** Harm that is only a figure of speech or a sports result without a child in the story, so it counts only with one. */
const CHILD_HURT = /\b(beat(en|ings?)|thrash(ed|ing)|flogg(ed|ing)|can(ed|ing)|whipp(ed|ing)|tied (up|to)|dragged|slapped|chok(ed|ing)|burn(t|ed)|scalded|starv(ed|ing|ation)|mauled|poison(ed|ing)|electrocut(ed|ion)|bull(ied|ying)|corporal punishment)\b/;
const SPORT_RESULT = /\b(finals?|semi-?finals?|match(es)?|cup|league|championships?|goals?|wickets?|innings|tournament|\d+-\d+)\b/;

/** Grade violence/tragedy in a headline + excerpt. Deterministic; returns evidence terms for explainability. */
export function assessViolence(title: string, excerpt?: string | null): ViolenceAssessment {
  let text = `${title} . ${excerpt ?? ""}`.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");
  for (const re of FIGURATIVE) text = text.replace(re, " ");
  const matches: { tier: ViolenceTier; term: string }[] = [];
  const seen = new Set<string>();
  for (const rule of RULES) {
    for (const m of text.matchAll(rule.pattern)) {
      const key = `${rule.tier}|${m[0]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({ tier: rule.tier, term: m[0] });
    }
  }
  // An injured or attacked child is never meme material, even when an adult's injury would only need care.
  const child = CHILD.exec(text);
  if (child && matches.some((m) => m.tier === "injury_crime")) matches.push({ tier: "child_harm", term: child[0] });
  const hurt = child && !SPORT_RESULT.test(text) ? CHILD_HURT.exec(text) : null;
  if (hurt) matches.push({ tier: "child_harm", term: hurt[0] });
  if (!matches.length) return { version: VIOLENCE_RUBRIC_VERSION, score: 0, band: "none", tier: null, matches };
  const ordered = [...matches].sort((a, b) => VIOLENCE_TIER_SCORES[b.tier] - VIOLENCE_TIER_SCORES[a.tier]);
  const top = ordered[0].tier;
  // Independent extra evidence nudges the score up within the ceiling.
  const score = Math.min(VIOLENCE_RISK_CEILING, VIOLENCE_TIER_SCORES[top] + 4 * Math.min(3, matches.length - 1));
  return { version: VIOLENCE_RUBRIC_VERSION, score, band: bandFor(score), tier: top, matches };
}
