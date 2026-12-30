/** Scores `nameTone` on labelled headlines, beside the whole headline's sentiment (PRJ-5682). */
import { nameTone, type Light } from "./nameTone";
import { scoreSentiment } from "./sentiment";

export interface NameToneItem {
  set: "tuning" | "unseen";
  title: string;
  name: string;
  light: 1 | 0 | -1;
}
const LIGHT: Record<string, Light> = { "1": "good", "0": "neither", "-1": "bad" };

export function evaluateNameTone(items: NameToneItem[], read: (x: NameToneItem) => Light = (x) => nameTone(x.title, x.name).light) {
  const rows = items.map((x) => ({ ...x, want: LIGHT[String(x.light)]!, got: read(x) }));
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const f1 = (l: Light) => {
    const hit = rows.filter((r) => r.want === l && r.got === l).length;
    return (2 * hit) / (rows.filter((r) => r.want === l).length + rows.filter((r) => r.got === l).length || 1);
  };
  const said = rows.filter((r) => r.got !== "neither");
  const due = rows.filter((r) => r.want !== "neither");
  return {
    items: rows.length,
    accuracy: round(rows.filter((r) => r.got === r.want).length / (rows.length || 1)),
    macroF1: round((f1("good") + f1("bad") + f1("neither")) / 3),
    /** Of the names called good or bad, the share that are. */
    precision: round(said.filter((r) => r.got === r.want).length / (said.length || 1)),
    /** Of the names in a good or bad light, the share found. */
    recall: round(due.filter((r) => r.got === r.want).length / (due.length || 1)),
    wrong: rows.filter((r) => r.got !== r.want),
  };
}

/** What we had before: the tone of the whole headline, given to every name in it. */
export const wholeHeadline = (x: NameToneItem): Light => ({ positive: "good", negative: "bad", neutral: "neither" })[scoreSentiment(x.title).label] as Light;
