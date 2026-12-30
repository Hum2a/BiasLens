/**
 * Words that say what a headline is about (PRJ-6061). `strong` words settle it nearly every time and count double;
 * `hint` words need company or no competition. Tested on hand-labelled headlines in fixtures/evals/topic-headlines.json.
 */
export const TOPIC_TERMS: Record<string, { strong: string[]; hint: string[]; not?: string[] }> = {
  politics: {
    strong: [
      "elections?", "by-elections?", "parliament(?:ary)?", "prime minister", "chancellor of the exchequer", "ministers?", "mps?", "msps?", "labour", "tor(?:y|ies)", "lib dems?", "reform uk", "farage", "burnham", "starmer", "badenoch", "downing street", "house of (?:lords|commons|representatives)", "peers",
      "councillors?", "cllr", "council (?:leader|tax)", "mayor(?:al)?", "congress", "senat(?:e|ors?)", "republicans?", "democrats?", "white house", "lok sabha", "rajya sabha", "bjp", "mlas?", "aap", "nda", "ldf", "udf", "cpi", "tvk", "dmk", "samajwadi", "(?:rahul|sonia) gandhi", "pm modi", "chief minister", "(?:deputy|ex-)?\\s?cm",
      "voters?", "vote-rigging", "ballots?", "referendum", "manifesto", "legislation", "lawmakers", "immigration", "asylum", "small boats?", "welfare reforms?", "holyrood", "senedd", "stormont", "by the opposition", "political", "politicians?", "polls?", "first minister", "union minister", "government", "govt", "cabinet",
    ],
    hint: ["trump", "biden", "vance", "modi", "budget", "tax", "policy", "party", "chancellor", "president", "law", "bill", "council", "governor", "opposition", "protest(?:s|ers)?", "coalition", "campaign", "civil servants?", "activists?", "reforms?", "centre", "panel", "state papers", "act 20\\d\\d", "migrants?", "vote[ds]?", "union"],
  },
  world: {
    strong: [
      "war", "ceasefire", "(?:air)?strikes? (?:on|in|against)", "airstrikes?", "attack on cuba", "missiles?", "troops", "militants?", "foreign (?:policy|minister|secretary)", "un security council", "u\\.n\\.", "united nations", "nato", "kremlin", "putin", "zelensk\\w+", "netanyahu", "gaza", "hezbollah", "hamas", "houthis?", "west bank", "ukrain\\w+", "refugees?", "international law", "diplomats?", "embassy", "sanctions", "coup", "islamic state", "border clash\\w*",
      "cubans?", "cuba", "havana", "iran(?:ian)?s?", "sheikh hasina", "vatican", "pope", "taliban",
    ],
    hint: [
      "russian?", "israeli?s?", "palestinians?", "china", "chinese", "beijing", "taiwan", "europe(?:an)?", "eu", "africa", "asia", "america", "global", "un", "border", "summit", "syria", "iraq", "lebanon", "beirut", "yemen", "sudan", "ethiopia", "haiti", "libya", "venezuela", "bangladesh", "myanmar", "mongolia", "north korea", "south korea", "japan", "thailand", "philippines", "indonesia", "pakistan", "afghanistan",
      "mexico", "brazil", "chile", "argentina", "colombia", "nigeria", "kenya", "mozambique", "somalia", "congo", "egypt", "turkey", "saudi arabia", "uae", "qatar", "germany", "german", "france", "french", "italy", "spain", "poland", "hungary", "serbia", "greece", "finland", "sweden", "norway", "denmark", "greenland", "canada", "hong kong", "kyrgyzstan", "ivory coast", "world leaders", "navy", "military",
    ],
    not: ["world (?:cup|championships?|champions?|record|title|darts)", "european championship", "french open"],
  },
  business: {
    strong: [
      "econom(?:y|ic|ies|ists?)", "inflation", "interest rates?", "bank of england", "federal reserve", "gdp", "recession", "stock markets?", "ftse", "wall street", "shares", "profits?", "revenues?", "investors?", "retailers?", "high street", "stores? (?:to clos\\w+|clos\\w+)", "clos\\w+ (?:\\w+ ){0,3}stores?", "administrators", "bankruptcy", "bank branches", "banking", "mortgages?", "house prices", "unemployment", "jobs? at risk", "redundanc\\w+", "lay-?offs", "tariffs?", "exports?", "imports?", "energy (?:bills?|prices?)", "price (?:cap|rises?|warning)", "petrol", "diesel", "startups?", "cost of living",
      "ceo", "supermarkets?", "(?:gold|silver|oil|share|petrol|food) prices?", "consumers?", "wages?", "minimum wage", "pensions?", "airlines?", "customer service", "foreign investment",
    ],
    hint: ["markets?", "banks?", "compan(?:y|ies)", "business(?:es)?", "trade", "jobs", "finance", "budget", "sales", "customers?", "prices?", "bosses", "bonus", "farmers?", "farming", "industry", "union chief", "strikes?(?= by|: | begins| to )", "economy", "investment", "supplier\\w*", "gold", "silver", "shoppers?", "stores?", "boss", "brand", "bills?", "electric cars?", "ev"],
    not: ["silver medal\\w*", "gold medal\\w*", "transfer market"],
  },
  tech: {
    strong: ["ai", "a\\.i\\.", "artificial intelligence", "openai", "anthropic", "chatgpt", "gemini ai", "chatbots?", "cyber(?:security|\\s?-?attacks?)", "hackers?", "hacked", "data breach", "ransomware", "malware", "semiconductors?", "ai chips?", "smartphones?", "iphones?", "tiktok", "instagram", "snapchat", "whatsapp", "social media", "algorithms?", "data centres?", "software", "technology", "microsoft", "nvidia", "robots?", "xbox", "playstation"],
    hint: ["tech", "apple", "google", "meta", "chips?", "app", "internet", "cyber", "online", "computers?", "drones?", "devices?", "elon musk", "streaming platform", "electric cars?", "streaming"],
    not: ["tech(?:ie|ies)"],
  },
  science: {
    strong: ["scientists?", "researchers", "study (?:finds|estimates|suggests|shows|links)", "space (?:agency|mission|station|telescope)", "spacewalk", "nasa", "isro", "gaganyaan", "satellites?", "cubesat", "rockets?", "astronauts?", "orbital", "meteors?", "telescope", "planets?", "astronomy", "species", "dinosaurs?", "fossils?", "biodiversity", "conservation(?:ists?)?", "climate(?: change)?", "emissions", "wind (?:farms?|turbines?)", "solar", "renewables?", "biogas", "pollution", "wildlife", "hatchlings", "invasive", "fungus", "leopards?", "dolphins?", "whales?", "animal welfare", "environment(?:al)?"],
    hint: ["study", "research", "space", "discovery", "crabs?", "nests?", "nature", "species", "scientific", "experiment", "spill", "power lines?", "oceans?", "el nino", "energy", "beach clean", "river"],
    not: ["research and development tax"],
  },
  health: {
    strong: ["nhs", "health", "hospital (?:admissions|waiting|beds|trusts?|wards?|staff)", "cancer", "diseases?", "vaccin\\w+", "virus", "outbreak", "mental health", "suicide", "dementia", "diagnosis", "terminal(?:ly)?", "medicines?", "medical", "heart attacks?", "cardiac", "smoking", "tobacco ban", "vap(?:es?|ing)", "obesity", "glp-1s?", "weight[- ]loss", "surgery", "surgeons?", "symptoms", "ambulances?", "waiting lists?", "hospitalised", "midwi\\w+", "social care", "gps", "wellbeing", "maternity"],
    hint: ["hospitals?", "doctors?", "patients?", "nurses?", "diagnos\\w+", "treatment", "therapy", "fitness", "exercise", "drugs?", "flu", "disabled", "disability", "longevity"],
    not: ["health and safety"],
  },
  sport: {
    strong: [
      "football(?:ers?)?", "soccer", "premier league", "champions league", "europa league", "fa cup", "carabao cup", "efl", "world cup", "cricket(?:ers?)?", "rugby", "tennis", "olympi\\w+", "paralympi\\w+", "arsenal", "chelsea (?:players?|fans?|stars?|injury|boss|squad)", "tottenham", "spurs", "man(?:chester)? (?:utd|united|city)", "everton", "aston villa", "west ham", "fulham", "newcastle united", "crystal palace", "nottingham forest", "sunderland", "swansea city", "hibs", "celtic", "psg", "ac milan", "inter milan", "real madrid", "barcelona",
      "transfers? (?:news|window|targets?|battle|decision|stance|deal|gossip)", "strikers?", "wingers?", "midfielders?", "goalkeepers?", "centre-back", "equaliser", "hat-trick", "penalty shootout", "injury (?:update|latest|news)", "team news", "starting lineup", "lineups?", "relegation", "bottom three", "last 16", "(?:quarter|semi)-?finals?", "(?:third|second|first|fourth|fifth|boxing day) test", "test (?:match|chase|series|squad|side)", "ashes", "(?:test|one-day|world|level) series", "batters?", "batting", "bowled", "bowlers?", "wickets?", "innings", "odi", "t20", "ipl", "mcg", "all-rounder", "darts", "littler", "pdc", "world (?:rapid |darts )?championship", "world (?:champion|title)", "chess",
      "grand national", "grand prix", "formula (?:1|one)", "f1", "boxer", "heavyweight", "ufc", "golf(?:er)?", "wimbledon", "atp", "wta", "grand slam", "socceroos", "afl", "aussie rules", "australian rules", "hawthorn", "nrl", "all blacks", "six nations", "scrum", "athletics", "marathon", "trail runner", "anti-doping", "nba", "nfl", "playoffs?", "quarterback", "fpl", "pochettino", "arteta", "de zerbi", "swans", "head coach", "world's (?:best|worst|second-worst) team", "'?gossip'?$", "sport nz",
    ],
    hint: ["coach", "manager", "match", "goals?", "boxing(?! day)", "chelsea", "liverpool", "brighton", "leicester", "captain", "players?", "squad", "pitch", "fans", "league", "tournament", "champions?", "championship", "win(?:s|ning)? over", "defeats?", "medals?", "sports?", "wins?", "season", "january (?:target|move|battle)", "race", "tries", "club", "all-?rounder", "scored", "former captain"],
    not: ["transport and sport", "(?:sequel|anime|tv|drama) season", "(?:second|third|final|new) season of"],
  },
  culture: {
    strong: [
      "films?", "movies?", "documentar(?:y|ies)", "actors?", "actress(?:es)?", "singers?", "albums?", "songs?", "musicians?", "netflix", "eastenders", "coronation street", "emmerdale", "hollyoaks", "spoilers?", "strictly", "strictly come dancing", "made in chelsea", "love island", "gavin and stacey", "harry potter", "red carpet", "celebrit(?:y|ies)", "co-stars?", "podcasts?", "novels?", "novelist", "authors?", "review –", "exhibitions?", "museums?", "galler(?:y|ies)", "artists?", "theatre", "playwright", "punk", "rappers?", "concerts?", "video games?", "gaming", "gamers", "nintendo", "recipes?", "chefs?", "restaurants?", "wines?", "champagne", "pudding", "burgers?", "fashion",
      "hollywood", "oscars?", "baftas?", "golden globes?", "grammys?", "taylor swift", "comedian", "comedy", "cartoon(?:s|ists?)", "photograph(?:y|er)", "animation", "(?:shows?|series) to watch", "on tv", "quiz", "amazon (?:deals|boxing day)", "boxing day deals", "handpicked", "chosen by experts", "best .{0,30} for (?:new year|christmas|reducing|men|women)", "crime drama", "tv (?:show|series|presenter|star|drama)", "voldemort", "marriage", "co-host",
    ],
    hint: ["art", "books?", "music", "tv", "television", "series", "show", "star", "stars", "cast", "drama", "game", "games", "anime", "manga", "comic", "festival", "travel", "band", "tour", "bbc", "family", "relationship", "love", "birthday", "bakery", "church", "cathedral", "photos?", "royal", "king charles", "prince(?:ss)?", "christmas", "new year[’']?s eve", "tribute", "awards?", "culture", "diaries", "couple", "holiday", "food", "drinks?", "cassette"],
    not: ["game against", "state show", "(?:test|one-day|world|level) series", "show (?:courage|that|how)"],
  },
  crime: {
    strong: [
      "murder(?:ed|er|s|ing)?", "manslaughter", "arrest(?:s|ed)?", "(?:man|woman|teenager|boy|girl|men|teen|two|three|driver) (?:is )?charged", "charged (?:with|after|over|in)", "stabb\\w+", "stabbing", "shot dead", "gunman", "gunmen", "fatal shooting", "mass shooting", "burglar(?:y|s|ies)", "robber(?:y|s|ies)", "thie(?:f|ves)", "stolen", "shoplift\\w+", "fraud(?:ster)?", "scams?", "brib(?:e|es|ery)", "rap(?:e|ed|ist)", "sexual(?:ly)? (?:assault|abus|harass)\\w*", "assault(?:ed)?", "jailed", "sentenced", "life term", "life sentence", "convict(?:ed|ion|ions)", "in court", "(?:supreme|high|crown|delhi|magistrates[’']?) court", "courts?", "murder trial", "on trial", "judge", "inquest", "coroner", "prosecut(?:or|ors|ion)",
      "in custody", "bail", "smugglers?", "smuggling", "trafficking", "kidnap\\w*", "detectives?", "stalk(?:ed|er|ing)", "domestic violence", "extortion", "drug (?:dealer|bust|gang)", "seized", "racket", "fir against", "crime(?! drama)", "criminals?", "police (?:say|said|chief|officers?|identify|inspector|hunt|probe|investigat\\w+|appeal)", "lawsuit", "observation home",
      "heddlu", "llofruddi\\w+", "arestio", "cwest", "llys",
    ],
    hint: ["police", "suspects?", "accused", "trial", "killed", "firing", "probe", "victims?", "theft", "legal challenge", "lawyers?", "gangs?", "violen(?:t|ce)", "detained", "detention", "cctv", "guilty", "allege[ds]?ly"],
    not: ["crime (?:drama|thriller|novel)", "killed in action"],
  },
  emergencies: {
    strong: [
      "house fire", "in flames", "(?:bush|wild)fires?", "firefighters?", "fire (?:chief|crews?|brigade|service)", "blaze", "evacuat\\w+", "crash(?:es|ed)?", "collision", "plough(?:s|ed) into", "run over", "boating accident", "accidents?", "storms?", "thunderstorms?", "snow\\w*", "blizzard", "flood(?:s|ed|ing)?", "earthquakes?", "tremors", "avalanches?", "landslides?", "cyclone", "hurricane", "tornado(?:es)?", "heatwaves?", "extreme heat", "drought(?:-affected)?", "weather", "emergency services", "rescued?", "drown\\w*", "explosions?", "mine blast", "death toll", "derail\\w*", "nor[’']?easter", "found alive", "buried under", "capsiz\\w+", "severe weather", "hit by (?:a )?trains?",
      "gwrthdrawiad", "tywydd",
    ],
    hint: ["fires?", "rain", "wind", "dies in", "dead after", "killed (?:in|after|when|as)", "blast", "injured", "sewage", "forecast(?:ers)?", "el nino", "monsoons?", "heat", "disruptions?", "emergency", "workers? who died", "dead"],
    not: ["weather(?:ing|ed)? the (?:\\S+ )?storm", "perfect storm", "crash diet", "market crash", "firestorm", "snow patrol", "storm (?:back|to victory|into)"],
  },
  weird: {
    strong: ["world record", "bizarre", "weird(?:est)?", "escaped (?:goat|zebra|wallaby|monkey|snake|penguin|emu|pig)", "elects cat", "zombie", "oddest", "strangest", "giant (?:pumpkin|vegetable|cheese|crab|rat|snail)", "lost for \\d+ years", "ploughing"],
    hint: ["cats?", "dogs?", "pupp(?:y|ies)", "goats?", "zoo", "unusual", "strange", "odd", "accidentally", "mistakenly", "tiny", "hedgehogs?", "cockroach(?:es)?", "cheese", "competitive"],
  },
};
