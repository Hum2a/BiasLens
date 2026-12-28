/** Satire/parody source registry + article classifier constants (PRJ-5674). */
export const SATIRE_VERSION = "satire-v1";

export interface SatireSourceDef {
  id: string;
  name: string;
  domains: string[];
  aliases: string[];
}

export const SATIRE_SOURCES: SatireSourceDef[] = [
  { id: "the-onion", name: "The Onion", domains: ["theonion.com"], aliases: ["the onion", "onion"] },
  { id: "babylon-bee", name: "The Babylon Bee", domains: ["babylonbee.com"], aliases: ["babylon bee"] },
  { id: "daily-mash", name: "The Daily Mash", domains: ["thedailymash.co.uk"], aliases: ["the daily mash", "daily mash"] },
  { id: "newsthump", name: "NewsThump", domains: ["newsthump.com"], aliases: ["newsthump"] },
  { id: "the-poke", name: "The Poke", domains: ["thepoke.co.uk", "thepoke.com"], aliases: ["the poke"] },
  { id: "private-eye", name: "Private Eye", domains: ["private-eye.co.uk"], aliases: ["private eye"] },
  { id: "reductress", name: "Reductress", domains: ["reductress.com"], aliases: ["reductress"] },
  { id: "the-beaverton", name: "The Beaverton", domains: ["thebeaverton.com"], aliases: ["the beaverton", "beaverton"] },
  { id: "the-chaser", name: "The Chaser", domains: ["thechaser.com.au"], aliases: ["the chaser"] },
  { id: "betoota-advocate", name: "The Betoota Advocate", domains: ["betootaadvocate.com"], aliases: ["betoota advocate"] },
  { id: "waterford-whispers", name: "Waterford Whispers News", domains: ["waterfordwhispersnews.com"], aliases: ["waterford whispers"] },
  { id: "the-borowitz-report", name: "The Borowitz Report", domains: ["borowitzreport.com"], aliases: ["borowitz report"] },
  { id: "satirewire", name: "SatireWire", domains: ["satirewire.com"], aliases: ["satirewire"] },
];

/** Explicit satire markers + satirical headline templates for article-level classification on general outlets. */
export const SATIRE_EXPLICIT_MARKERS = ["satire", "satirical", "parody", "spoof", "not real", "fictional", "this is a joke", "fake news (satire)"];

export const SATIRE_TEMPLATE_CUES: { cue: string; weight: number; label: string }[] = [
  { cue: "area man", weight: 0.5, label: "area man template" },
  { cue: "area woman", weight: 0.5, label: "area woman template" },
  { cue: "local man", weight: 0.35, label: "local man template" },
  { cue: "local woman", weight: 0.35, label: "local woman template" },
  { cue: "nation's", weight: 0.4, label: "nation's framing" },
  { cue: "experts baffled", weight: 0.55, label: "experts baffled" },
  { cue: "scientists baffled", weight: 0.55, label: "scientists baffled" },
  { cue: "officials confirm that", weight: 0.35, label: "officials confirm that" },
  { cue: "in a stunning move", weight: 0.4, label: "stunning move" },
  { cue: "reportedly", weight: 0.2, label: "reportedly" },
  { cue: "everyone agrees", weight: 0.45, label: "everyone agrees" },
  { cue: "nobody asked", weight: 0.5, label: "nobody asked" },
  { cue: "study finds what everyone already knew", weight: 0.6, label: "study finds what everyone already knew" },
  { cue: "man who", weight: 0.45, label: "man who template" },
  { cue: "woman who", weight: 0.45, label: "woman who template" },
  { cue: "in a shocking turn", weight: 0.45, label: "shocking turn" },
  { cue: "unsurprisingly", weight: 0.25, label: "unsurprisingly" },
];

export const SATIRE_THRESHOLD = 0.6;
export const SATIRE_BORDERLINE_THRESHOLD = 0.25;
