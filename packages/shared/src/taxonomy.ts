/** Two-level topic taxonomy v1: definitions, examples, subtopics and thresholds (PRJ-5686). */

export const TOPIC_TAXONOMY_VERSION = "taxonomy-v2";

export interface TopicDefinition {
  label: string;
  name: string;
  description: string;
  examples: string[];
}

export const TOPIC_DEFINITIONS: Record<string, TopicDefinition> = {
  politics: {
    label: "politics",
    name: "Politics & government",
    description: "Elections, parties, parliaments/assemblies, ministers, legislation, budgets/tax policy and public administration.",
    examples: ["MPs debate the finance bill in the Commons", "Council election results announced overnight", "Minister unveils new housing policy"],
  },
  world: {
    label: "world",
    name: "World & international",
    description: "International affairs, conflicts, diplomacy, borders, migration and global institutions.",
    examples: ["Ceasefire talks resume at the UN", "Leaders meet for G7 summit", "Border crossing reopens after talks"],
  },
  business: {
    label: "business",
    name: "Economy & business",
    description: "Markets, inflation, companies, jobs, trade, personal finance and economic policy (economy is a subtopic).",
    examples: ["Bank of England holds interest rates", "Retailer reports higher profits", "Inflation falls to three-year low"],
  },
  tech: {
    label: "tech",
    name: "Technology",
    description: "AI, software, devices, cybersecurity, social platforms and startups.",
    examples: ["AI chatbot update rolls out", "Cyber attack hits council systems", "New smartphone launch"],
  },
  science: {
    label: "science",
    name: "Science & environment",
    description: "Research, space, climate, discovery and scientific studies.",
    examples: ["Study finds microplastics in rivers", "Space agency launches climate satellite", "Researchers map ancient fossil"],
  },
  health: {
    label: "health",
    name: "Health",
    description: "NHS, hospitals, public health, vaccines, medicines, mental health and patients.",
    examples: ["NHS waiting lists fall for second month", "Hospital opens new cancer unit", "Vaccine trial expands"],
  },
  sport: {
    label: "sport",
    name: "Sport",
    description: "Football, cricket, rugby, tennis, motorsport, Olympics and results/transfers.",
    examples: ["Premier League title race tightens", "England win Test match at Lord's", "Olympic medal hopes rise"],
  },
  culture: {
    label: "culture",
    name: "Culture & entertainment",
    description: "Film/TV, music, gaming, books, arts, celebrity and media.",
    examples: ["Film festival announces lineup", "Band announces reunion tour", "Gaming studio delays release"],
  },
  weird: {
    label: "weird",
    name: "Weird & offbeat",
    description: "Quirky, unusual, animal or accidental stories.",
    examples: ["Village elects cat as mayor", "Giant pumpkin wins record", "Escaped goat joins commuters"],
  },
  crime: {
    label: "crime",
    name: "Crime & courts",
    description: "Police, arrests, charges, trials, sentences, inquests, fraud and court rulings.",
    examples: ["Man charged with murder after stabbing", "Judge jails fraudster for six years", "Inquest opens into teenager's death"],
  },
  emergencies: {
    label: "emergencies",
    name: "Emergencies & weather",
    description: "Fires, crashes, storms, floods, earthquakes, rescues and severe weather.",
    examples: ["Homes evacuated as bushfire spreads", "Two die in motorway crash", "Snow warning issued for Scotland"],
  },
  general: {
    label: "general",
    name: "General",
    description: "Fallback label when no top-level topic meets its classification threshold (low confidence).",
    examples: ["Council publishes annual road maintenance budget", "Committee schedules meeting for Tuesday"],
  },
};

/** Top-level → subtopic → anchor terms (used by multi-label classifier and docs). */
export const TOPIC_SUBTOPICS: Record<string, Record<string, string[]>> = {
  politics: {
    elections: ["election", "vote", "ballot", "poll", "referendum"],
    parliament: ["parliament", "westminster", "commons", "lords", "bill", "mp", "mps"],
    local_government: ["council", "councillors", "mayor", "town hall"],
    devolved: ["holyrood", "senedd", "stormont", "scottish government", "welsh government"],
  },
  world: {
    europe: ["eu", "europe", "ukraine", "nato", "brussels"],
    americas: ["united states", "washington", "congress", "canada", "brazil"],
    asia_pacific: ["china", "india", "japan", "australia", "asia"],
    africa: ["africa", "nigeria", "kenya", "south africa"],
    middle_east: ["israel", "gaza", "iran", "saudi", "qatar"],
  },
  business: {
    economy: ["economy", "economic", "inflation", "gdp", "interest rates", "recession"],
    markets: ["market", "markets", "shares", "stocks", "ftse", "wall street"],
    jobs: ["jobs", "unemployment", "redundancy", "layoffs", "strike"],
    cost_of_living: ["cost of living", "energy bills", "council tax", "prices"],
    trade: ["trade", "tariff", "tariffs", "exports", "imports"],
  },
  tech: {
    ai: ["ai", "artificial intelligence", "chatbot", "llm", "openai"],
    cybersecurity: ["cyber", "hack", "hacking", "malware", "ransomware", "data breach"],
    consumer_tech: ["smartphone", "app", "gadget", "laptop", "device"],
    platforms: ["social media", "platform", "algorithm"],
  },
  science: {
    climate: ["climate", "emissions", "global warming", "weather"],
    space: ["space", "nasa", "planet", "astronomy", "satellite", "rocket"],
    research: ["study", "research", "scientists", "discovery", "fossil", "dinosaur"],
    health_science: ["vaccine", "medicine", "clinical trial", "health"],
  },
  health: {
    nhs: ["nhs", "hospital", "hospitals", "waiting lists", "ambulance", "gp"],
    public_health: ["public health", "vaccine", "vaccination", "flu", "disease", "outbreak"],
    research: ["cancer", "trial", "treatment", "patients"],
    mental_health: ["mental health", "wellbeing", "therapy"],
  },
  sport: {
    football: ["football", "premier league", "goal", "match", "transfer"],
    cricket: ["cricket", "test match", "wicket"],
    rugby: ["rugby", "six nations", "scrum"],
    tennis: ["tennis", "wimbledon", "grand slam"],
    motorsport: ["formula 1", "f1", "grand prix"],
    olympics: ["olympic", "olympics", "paralympics"],
  },
  culture: {
    film_tv: ["film", "movie", "series", "netflix", "tv", "actor", "actress", "oscar"],
    music: ["music", "album", "singer", "band", "tour"],
    gaming: ["game", "gaming", "anime", "manga", "console"],
    books_arts: ["book", "novel", "art", "theatre", "museum"],
    celebrity: ["celebrity", "red carpet", "paparazzi"],
  },
  weird: {
    animals: ["cat", "dog", "zoo", "escaped", "goat", "penguin"],
    records: ["world record", "giant", "tiniest", "longest", "record"],
    mishaps: ["accidentally", "mistakenly", "bizarre", "strange", "odd"],
  },
  crime: {
    courts: ["court", "trial", "judge", "jailed", "sentenced", "inquest", "coroner"],
    police: ["police", "arrested", "detectives", "charged"],
    fraud: ["fraud", "scam", "bribe", "bribery"],
  },
  emergencies: {
    weather: ["storm", "storms", "snow", "flood", "floods", "flooding", "heatwave", "drought", "weather"],
    fires: ["fire", "fires", "bushfire", "wildfire", "blaze", "firefighters"],
    accidents: ["crash", "collision", "accident", "derailment"],
    natural_disasters: ["earthquake", "avalanche", "landslide", "cyclone", "hurricane"],
  },
  general: { general: [] },
};

/** Per-label score thresholds for multi-label classification (score = 2 × settling words + loose words + 0.25 × subtopics). */
export const TOPIC_LABEL_THRESHOLDS: Record<string, number> = {
  politics: 1,
  world: 1,
  business: 1,
  tech: 1,
  science: 1,
  health: 1,
  sport: 1,
  culture: 1,
  weird: 1,
  crime: 1,
  emergencies: 1,
};
