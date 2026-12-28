/** Relatability personas + absurdity rubric (PRJ-5758). */
export const PERSONAS_VERSION = "personas-v1";

export const RELATABILITY_PERSONAS = ["commuter", "renter", "worker", "fan", "parent", "student"] as const;
export type PersonaName = (typeof RELATABILITY_PERSONAS)[number];

export interface PersonaDefinition {
  id: PersonaName;
  label: string;
  description: string;
  anchors: { term: string; weight: number }[];
}

export const PERSONA_DEFINITIONS: PersonaDefinition[] = [
  {
    id: "commuter",
    label: "Commuter",
    description: "Travel delays, public transport, roads and rush-hour pain.",
    anchors: [
      { term: "commute", weight: 12 }, { term: "commuter", weight: 12 }, { term: "commuters", weight: 12 },
      { term: "train", weight: 8 }, { term: "trains", weight: 8 }, { term: "tube", weight: 8 }, { term: "bus", weight: 6 },
      { term: "traffic", weight: 10 }, { term: "roadworks", weight: 10 }, { term: "rail strike", weight: 14 },
      { term: "tube strike", weight: 14 }, { term: "rush hour", weight: 12 }, { term: "motorist", weight: 10 },
      { term: "motorists", weight: 10 }, { term: "parking", weight: 6 }, { term: "delays", weight: 6 },
      { term: "airport", weight: 5 }, { term: "flight", weight: 5 }, { term: "rail", weight: 7 }, { term: "station", weight: 4 },
    ],
  },
  {
    id: "renter",
    label: "Renter",
    description: "Rent, landlords, deposits and housing costs.",
    anchors: [
      { term: "rent", weight: 12 }, { term: "renters", weight: 12 }, { term: "renter", weight: 12 },
      { term: "landlord", weight: 12 }, { term: "landlords", weight: 12 }, { term: "tenant", weight: 12 },
      { term: "tenants", weight: 12 }, { term: "deposit", weight: 8 }, { term: "eviction", weight: 12 },
      { term: "flatshare", weight: 10 }, { term: "letting agency", weight: 10 }, { term: "damp", weight: 6 },
      { term: "mould", weight: 6 }, { term: "housing", weight: 5 }, { term: "mortgage", weight: 6 }, { term: "flat", weight: 4 },
    ],
  },
  {
    id: "worker",
    label: "Worker",
    description: "Jobs, pay, bosses, shifts and workplace life.",
    anchors: [
      { term: "worker", weight: 10 }, { term: "workers", weight: 10 }, { term: "job", weight: 8 }, { term: "jobs", weight: 8 },
      { term: "boss", weight: 10 }, { term: "office", weight: 6 }, { term: "shift", weight: 8 }, { term: "wages", weight: 10 },
      { term: "pay rise", weight: 10 }, { term: "strike", weight: 8 }, { term: "union", weight: 7 }, { term: "redundancy", weight: 10 },
      { term: "workplace", weight: 8 }, { term: "overtime", weight: 8 }, { term: "minimum wage", weight: 10 }, { term: "staff", weight: 4 },
    ],
  },
  {
    id: "fan",
    label: "Fan",
    description: "Sport, music, film, TV, gaming and fandoms.",
    anchors: [
      { term: "fan", weight: 8 }, { term: "fans", weight: 8 }, { term: "football", weight: 8 }, { term: "match", weight: 6 },
      { term: "club", weight: 6 }, { term: "team", weight: 5 }, { term: "band", weight: 8 }, { term: "album", weight: 8 },
      { term: "film", weight: 6 }, { term: "movie", weight: 6 }, { term: "series", weight: 6 }, { term: "game", weight: 6 },
      { term: "gaming", weight: 8 }, { term: "comic", weight: 8 }, { term: "anime", weight: 10 }, { term: "fandom", weight: 12 },
      { term: "concert", weight: 8 }, { term: "festival", weight: 6 }, { term: "premier league", weight: 8 }, { term: "world cup", weight: 8 },
    ],
  },
  {
    id: "parent",
    label: "Parent",
    description: "Children, schools, family life and childcare.",
    anchors: [
      { term: "parent", weight: 12 }, { term: "parents", weight: 12 }, { term: "school", weight: 8 }, { term: "schools", weight: 8 },
      { term: "child", weight: 8 }, { term: "children", weight: 8 }, { term: "kids", weight: 10 }, { term: "nursery", weight: 10 },
      { term: "pram", weight: 10 }, { term: "nappy", weight: 10 }, { term: "homework", weight: 10 }, { term: "half term", weight: 10 },
      { term: "family", weight: 5 }, { term: "mum", weight: 6 }, { term: "dad", weight: 6 }, { term: "baby", weight: 8 },
    ],
  },
  {
    id: "student",
    label: "Student",
    description: "University, exams, tuition and student life.",
    anchors: [
      { term: "student", weight: 12 }, { term: "students", weight: 12 }, { term: "university", weight: 10 },
      { term: "uni", weight: 10 }, { term: "a-levels", weight: 12 }, { term: "gcses", weight: 10 }, { term: "exams", weight: 8 },
      { term: "tuition", weight: 8 }, { term: "halls", weight: 8 }, { term: "graduate", weight: 8 }, { term: "dissertation", weight: 10 },
      { term: "campus", weight: 8 }, { term: "ucas", weight: 10 }, { term: "clearing", weight: 8 }, { term: "lecture", weight: 6 },
      { term: "student loan", weight: 12 },
    ],
  },
];

/** Absurdity rubric anchors (separate from relatability personas). */
export const ABSURDITY_ANCHORS: { term: string; weight: number }[] = [
  { term: "bizarre", weight: 10 }, { term: "strange", weight: 8 }, { term: "weird", weight: 10 }, { term: "unusual", weight: 8 },
  { term: "accidentally", weight: 10 }, { term: "mistakenly", weight: 10 }, { term: "giant", weight: 8 }, { term: "tiny", weight: 6 },
  { term: "cat", weight: 8 }, { term: "goat", weight: 10 }, { term: "penguin", weight: 10 }, { term: "cheese", weight: 8 },
  { term: "mayor", weight: 6 }, { term: "zoo", weight: 8 }, { term: "escaped", weight: 10 }, { term: "record", weight: 5 },
  { term: "stunt", weight: 10 }, { term: "vending machine", weight: 10 }, { term: "potato", weight: 8 }, { term: "llama", weight: 10 },
  { term: "raccoon", weight: 10 }, { term: "hilarious", weight: 8 }, { term: "ridiculous", weight: 10 }, { term: "absurd", weight: 12 },
];

export const PERSONA_TAG_THRESHOLD = 15;
