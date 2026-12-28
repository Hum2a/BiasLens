/** UK calendar hooks for headlines: bank holidays, exams, football, weather and transport (PRJ-5796). */
export const UK_CALENDAR_VERSION = "uk-calendar-v1";

export interface UkCalendarCategoryDef {
  id: "bank_holidays" | "exams" | "football" | "weather" | "transport";
  label: string;
  weight: number;
  terms: { term: string; weight?: number; hint?: string }[];
}

export const UK_CALENDAR_HOOKS: UkCalendarCategoryDef[] = [
  {
    id: "bank_holidays",
    label: "Bank holidays & seasonal",
    weight: 8,
    terms: [
      { term: "bank holiday", hint: "UK bank holiday" },
      { term: "boxing day", hint: "26 Dec" },
      { term: "christmas", hint: "25 Dec" },
      { term: "new year", hint: "1 Jan" },
      { term: "easter", hint: "Easter weekend" },
      { term: "may bank holiday", hint: "early May" },
      { term: "summer bank holiday", hint: "late Aug" },
      { term: "bonfire night", hint: "5 Nov" },
      { term: "guy fawkes", hint: "5 Nov" },
      { term: "half term", hint: "school holiday" },
    ],
  },
  {
    id: "exams",
    label: "Exams & results",
    weight: 7,
    terms: [
      { term: "gcse", hint: "GCSE exams/results" },
      { term: "gcses", hint: "GCSE exams/results" },
      { term: "a-level", hint: "A-level exams/results" },
      { term: "a-levels", hint: "A-level exams/results" },
      { term: "exam results", hint: "results day" },
      { term: "results day", hint: "results day" },
      { term: "ucas", hint: "university admissions" },
      { term: "clearing", hint: "university clearing" },
      { term: "sats", hint: "primary school tests" },
    ],
  },
  {
    id: "football",
    label: "Football & major sport",
    weight: 7,
    terms: [
      { term: "premier league", hint: "football season" },
      { term: "fa cup", hint: "cup competition" },
      { term: "world cup", hint: "tournament" },
      { term: "euros", hint: "European Championship" },
      { term: "transfer deadline", hint: "transfer window" },
      { term: "derby", hint: "local rivalry" },
      { term: "boxing day fixtures", hint: "festive football" },
      { term: "wimbledon", hint: "tennis championships" },
      { term: "six nations", hint: "rugby tournament" },
    ],
  },
  {
    id: "weather",
    label: "Weather warnings & seasons",
    weight: 7,
    terms: [
      { term: "met office", hint: "UK forecast" },
      { term: "weather warning", hint: "Met Office warning" },
      { term: "heatwave", hint: "summer heat" },
      { term: "storm", hint: "severe weather" },
      { term: "flood warning", hint: "flood alert" },
      { term: "snow", hint: "winter weather" },
      { term: "gale", hint: "wind warning" },
      { term: "rain warning", hint: "weather warning" },
      { term: "cold snap", hint: "winter weather" },
    ],
  },
  {
    id: "transport",
    label: "Transport & travel",
    weight: 7,
    terms: [
      { term: "rail strike", hint: "industrial action" },
      { term: "tube strike", hint: "London Underground" },
      { term: "train strike", hint: "rail industrial action" },
      { term: "bank holiday traffic", hint: "peak travel" },
      { term: "roadworks", hint: "road disruption" },
      { term: "airport delays", hint: "travel disruption" },
      { term: "ferry disruption", hint: "crossings" },
      { term: "fuel duty", hint: "motoring costs" },
      { term: "bus strike", hint: "bus industrial action" },
      { term: "rail disruption", hint: "rail delays" },
    ],
  },
];
