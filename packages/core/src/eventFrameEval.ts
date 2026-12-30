/** Scores event frames against hand-labelled headlines, field by field (PRJ-5633). */
import { eventFrame, type EventType } from "./eventFrame";

export interface EventFrameGoldItem {
  id: string;
  title: string;
  excerptWords: string;
  type: EventType | "none";
  who: string[];
  where: string[];
}
export interface EventFrameGold {
  version: string;
  labelledAt: string;
  note: string;
  items: EventFrameGoldItem[];
}

export const EVENT_FRAME_FLOOR = { type: 0.8, who: 0.65, where: 0.85 };

const plain = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'");

export function evaluateEventFrames(items: EventFrameGoldItem[]) {
  const counts = { who: { hit: 0, read: 0, labelled: 0 }, where: { hit: 0, read: 0, labelled: 0 } };
  const wrongTypes: { title: string; read: string; labelled: string }[] = [];
  for (const x of items) {
    const frame = eventFrame({ title: x.title, excerpt: x.excerptWords });
    const type = frame.type?.value ?? "none";
    if (type !== x.type) wrongTypes.push({ title: x.title, read: type, labelled: x.type });
    for (const field of ["who", "where"] as const) {
      const want = new Set(x[field].map(plain));
      counts[field].read += frame[field].length;
      counts[field].labelled += want.size;
      counts[field].hit += frame[field].filter((e) => want.has(plain(e.name))).length;
    }
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  const score = ({ hit, read, labelled }: (typeof counts)["who"]) => ({ precision: round(hit / (read || 1)), recall: round(hit / (labelled || 1)), f1: round((2 * hit) / (read + labelled || 1)) });
  return { items: items.length, type: { right: items.length - wrongTypes.length, share: round(1 - wrongTypes.length / items.length) }, who: score(counts.who), where: score(counts.where), wrongTypes };
}
