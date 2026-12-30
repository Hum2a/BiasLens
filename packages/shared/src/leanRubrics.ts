/** Lean axes rubrics v1: separate topic lean, framing lean and institutional trust (PRJ-5737, PRJ-5740, PRJ-5743). */

export const LEAN_AXES_VERSION = "lean-axes-v2";
export const NEUTRAL_LEAN_MIDPOINT = 0;

export const TOPIC_LEAN_ANCHORS = {
  left: [
    "tax the rich", "wealth tax", "windfall tax", "corporate greed", "profiteering", "workers' rights", "union rights",
    "minimum wage rise", "public ownership", "nationalise", "nationalise railways", "renationalise", "austerity cuts",
    "slashed benefits", "welfare cuts", "privatisation", "privatised", "inequality", "cost of living crisis",
    "housing crisis", "renters", "homelessness", "trade union", "strike action", "public services", "nhs funding",
    "climate action", "net zero", "tax avoidance", "loopholes", "billionaires", "big business", "migrant rights",
    "refugees welcome", "social housing", "child poverty", "food banks", "living wage", "sick pay", "universal credit cut",
  ],
  right: [
    "tax cuts", "tax burden", "lower taxes", "small state", "deregulation", "red tape", "cut red tape", "free market",
    "free trade", "enterprise", "entrepreneurs", "small business", "backing business", "job creators", "wealth creation",
    "growth plan", "taxpayer", "taxpayers", "hardworking families", "hard-working families", "benefit cap",
    "welfare reform", "work incentives", "law and order", "strong borders", "border control", "illegal migration",
    "stop the boats", "national security", "defence spending", "armed forces", "private sector",
    "choice in public services", "parental choice", "planning reform", "housebuilding", "nuclear power", "fracking",
    "oil and gas", "motorists", "fuel duty cut", "farmers", "common sense", "balanced budget", "fiscal responsibility",
  ],
  centre: [
    "published", "announced", "confirmed", "said in a statement", "figures show", "report finds", "according to",
    "official data", "official figures", "meeting", "committee", "consultation", "scheduled", "quarterly", "annual",
    "review", "evidence", "analysis", "survey", "statistics", "spokesperson", "document", "filed", "listed", "noted",
    "reported", "stated", "held", "appointed", "resigned", "resignation", "election result", "court ruling", "hearing",
    "inquiry", "audit", "budget document", "policy paper", "white paper", "press release", "data release",
    "monthly figures",
  ],
} as const;

export const FRAMING_LEAN_ANCHORS = {
  left: [
    "slashed", "slammed", "blasted", "hammered", "gutted", "devastating cuts", "cruel", "heartless", "shameful",
    "disgraceful", "scandal", "outrage", "fury", "betrayal", "broken promise", "failed", "shambles", "chaos", "cover-up",
    "profiteering", "greed", "exploiting", "punishing", "attack on", "war on", "assault on", "demonised", "neglected",
    "abandoned", "left behind", "struggling families", "vulnerable", "victims", "ordinary people", "working people",
    "frontline", "underfunded", "crumbling", "sold off", "giveaway", "handout", "loophole", "tax dodge",
  ],
  right: [
    "red tape", "nanny state", "nanny-state", "woke", "left-wing", "remoaner", "snowflake", "politically correct",
    "tax raid", "tax grab", "war on motorists", "war on drivers", "war on farmers", "benefit scroungers", "skivers",
    "shirkers", "illegal migrants", "invasion", "swamped", "bureaucrats", "unelected", "quango", "bloated", "wasteful",
    "wasted millions", "botched", "shambolic", "toxic", "hard-left", "marxist", "liberal elite", "mainstream media",
    "msm", "big government", "nanny", "stealth tax", "jobs tax", "tax bombshell", "common sense", "silent majority",
    "law-abiding", "hardworking taxpayers", "backing business", "pro-growth",
  ],
  centre: [
    "published", "announced", "confirmed", "said", "statement", "figures", "data", "report", "analysis", "survey",
    "review", "committee", "hearing", "inquiry", "audit", "according to", "official", "statistics", "document", "listed",
    "filed", "noted", "reported", "stated", "scheduled", "annual", "quarterly", "consultation", "minutes", "transcript",
    "spokesperson", "evidence", "findings", "summary", "briefing", "press conference", "released", "recorded",
    "measured", "estimated", "projected",
  ],
} as const;

export const INSTITUTIONAL_TRUST_ANCHORS = {
  trust: [
    "independent watchdog", "official data", "official figures", "official statistics", "regulator confirmed",
    "court ruled", "judge ruled", "peer-reviewed", "auditors found", "public inquiry", "statistics show", "experts said",
    "scientists found", "commission concluded", "independent review", "transparent", "accountable", "published report",
    "open data", "cross-party", "ombudsman", "judicial review", "parliamentary committee", "select committee",
    "evidence session", "audited accounts", "published figures", "independent regulator", "verified", "confirmed by",
    "footage shows", "documents show", "records show", "data shows", "survey found", "study found", "inquiry heard",
    "watchdog said", "audit found", "review found",
  ],
  distrust: [
    "cover-up", "cover up", "scandal-hit", "corrupt", "broken promise", "failed watchdog", "toothless regulator",
    "bureaucrats", "unelected", "quango", "propaganda", "mainstream media", "msm", "experts wrong", "so-called experts",
    "government shambles", "ministers hiding", "obstructed", "stonewalled", "wasted millions", "botched contract",
    "cronyism", "stitch-up", "ruling elite", "deep state", "police state", "nanny state", "big tech censorship",
    "big pharma", "hidden agenda", "conspiracy", "coverup", "failed", "chaos", "shambles", "corruption", "scandal",
    "spin", "lie", "lies", "lied", "whitewash", "swept under the rug", "trust deficit", "snout in the trough",
    "jobs for the boys", "old boys network", "secretive", "behind closed doors", "not accountable", "no accountability",
    "unaccountable",
  ],
} as const;
