/** Satire/parody source registry + article classifier constants (PRJ-5674). */
export const SATIRE_VERSION = "satire-v2";

export interface SatireSourceDef {
  id: string;
  name: string;
  domains: string[];
  aliases: string[];
}

export const SATIRE_SOURCES: SatireSourceDef[] = [
  { id: "the-onion", name: "The Onion", domains: ["theonion.com"], aliases: ["the onion"] },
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

/** The story says it is satire: a label at either end of the headline, or a plain statement in the summary. A review of a satire does not. */
export const SATIRE_TITLE_LABEL = /^\s*[[(]?(?:satire|parody|spoof)(?:[\])]|\s*[:|–—-])|[[(](?:satire|parody|spoof)[\])]\s*$/i;
export const SATIRE_STATEMENT = /\bthis (?:article|story|post|piece|column) is (?:a )?(?:satire|satirical|parody|spoof)\b|\bthis is (?:a )?(?:satire|satirical article|parody|spoof)\b/i;
export const SATIRE_URL_SECTION = /\/(?:satire|parody|spoof)\//i;

/** Phrases common in satire. Real news uses them too, so together they can only make a story "possibly satirical". */
export const SATIRE_TEMPLATE_CUES: { cue: string; weight: number; label: string }[] = [
  { cue: "area man", weight: 0.5, label: "area man template" },
  { cue: "area woman", weight: 0.5, label: "area woman template" },
  { cue: "local man", weight: 0.25, label: "local man template" },
  { cue: "local woman", weight: 0.25, label: "local woman template" },
  { cue: "everyone agrees", weight: 0.35, label: "everyone agrees" },
  { cue: "nobody asked for", weight: 0.35, label: "nobody asked for" },
  { cue: "study finds what everyone already knew", weight: 0.55, label: "study finds what everyone already knew" },
];

export const SATIRE_BORDERLINE_THRESHOLD = 0.5;
export const SATIRE_BORDERLINE_MAX = 0.55;
