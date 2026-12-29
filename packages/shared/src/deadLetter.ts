/** Dead-letter queue records for failed ingestion fetches/items with replay/discard lifecycle (PRJ-5604). */
import { hashText64 } from "./memeDedupe";

export const DEAD_LETTER_VERSION = "ingest-dlq-v1";
export type DeadLetterStatus = "pending" | "replayed" | "discarded";
export type DeadLetterKind = "feed_error" | "item_rejected";

export interface DeadLetterRecord {
  dlqId: string;
  feedId: string;
  sourceId: string;
  kind: DeadLetterKind;
  errorClass: string;
  errorMessage: string;
  itemUrl?: string | null;
  itemTitle?: string | null;
  attempts: number;
  status: DeadLetterStatus;
  firstFailedAt: string;
  lastFailedAt: string;
  replayedAt?: string | null;
  replayedRunId?: string | null;
  replayedStories?: number | null;
  discardedAt?: string | null;
}

export function makeDeadLetterId(feedId: string, sourceId: string, errorClass: string, errorMessage: string, at: string): string {
  return `dlq_${hashText64(`${feedId}|${sourceId}|${errorClass}|${errorMessage}|${at}`).slice(0, 16)}`;
}

export function createDeadLetterRecord(input: {
  feedId: string;
  sourceId: string;
  kind?: DeadLetterKind;
  errorClass?: string;
  errorMessage?: string;
  itemUrl?: string | null;
  itemTitle?: string | null;
  at: string;
}): DeadLetterRecord {
  const errorClass = input.errorClass || "Error";
  const errorMessage = (input.errorMessage || "Unknown ingestion failure").slice(0, 500);
  return {
    dlqId: makeDeadLetterId(input.feedId, input.sourceId, errorClass, errorMessage, input.at),
    feedId: input.feedId,
    sourceId: input.sourceId,
    kind: input.kind ?? "feed_error",
    errorClass,
    errorMessage,
    itemUrl: input.itemUrl ?? null,
    itemTitle: input.itemTitle ?? null,
    attempts: 1,
    status: "pending",
    firstFailedAt: input.at,
    lastFailedAt: input.at,
    replayedAt: null,
    replayedRunId: null,
    replayedStories: null,
    discardedAt: null,
  };
}
