/** How often the summary check stops an unfaithful summary, and how often it stops a good one (PRJ-5648). */
import { groundSummary } from "./groundedSummary";

export interface FaithfulnessItem {
  kind: string;
  source: string;
  summary: string;
  faithful: boolean;
}
export interface FaithfulnessGold {
  version: string;
  labelledAt: string;
  items: FaithfulnessItem[];
}

/** `goodStopped` leaves out full rewording, which the check withholds on purpose. The source headline is shown instead. */
export const FAITHFULNESS_FLOOR = { badStopped: 0.95, goodStopped: 0.1 };

export function evaluateFaithfulness(items: FaithfulnessItem[]) {
  const kinds: Record<string, { faithful: boolean; items: number; withheld: number }> = {};
  const wrong: FaithfulnessItem[] = [];
  for (const x of items) {
    const withheld = !groundSummary(x.summary, [{ id: "source", sourceId: "source", title: x.source, excerpt: null }]).text;
    const k = (kinds[x.kind] ??= { faithful: x.faithful, items: 0, withheld: 0 });
    k.items++;
    if (withheld) k.withheld++;
    if (withheld === x.faithful && x.kind !== "reworded") wrong.push(x);
  }
  const share = (pick: (kind: string, faithful: boolean) => boolean) => {
    const rows = Object.entries(kinds).filter(([k, v]) => pick(k, v.faithful)).map(([, v]) => v);
    return Math.round((rows.reduce((n, r) => n + r.withheld, 0) / (rows.reduce((n, r) => n + r.items, 0) || 1)) * 1000) / 1000;
  };
  return { items: items.length, badStopped: share((_, f) => !f), goodStopped: share((k, f) => f && k !== "reworded"), rewordedStopped: share((k) => k === "reworded"), kinds, wrong };
}
