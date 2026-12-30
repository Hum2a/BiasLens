/** Reader reports: anonymous reports, decisions with a reason code, and one appeal to a different reviewer (PRJ-6183). */
export const CONTENT_REPORT_VERSION = "content-reports-v1";
export const REPORT_TARGET_HOURS = 24;
export const REPORT_APPEAL_TARGET_HOURS = 72;
export const REPORT_APPEAL_WINDOW_DAYS = 30;
export const REPORT_RETENTION_DAYS = 365;
export const REPORT_DAILY_LIMIT = 200;
/** Alerts to reviewers about harmful stories: one per story in this many hours, and this many in all. Anyone can send a report. */
export const REPORT_ALERT_REPEAT_HOURS = 6;
export const REPORT_ALERT_LIMIT = 10;

export const REPORT_REASONS = {
  wrong_lean: "The lean score looks wrong",
  wrong_facts: "A fact is wrong",
  bad_summary: "The summary is misleading",
  wrong_group: "These stories are not about the same thing",
  harmful: "It is harmful or unsafe",
  other: "Something else",
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

export const REPORT_DECISION_REASONS = {
  confirmed_error: "We found the error you described",
  confirmed_harm: "We agree it is harmful",
  no_error_found: "We checked and found no error",
  difference_of_opinion: "The score is an estimate, and we found no mistake in how it was made",
  outlet_responsible: "The outlet wrote it, so please contact the outlet",
  duplicate: "We already dealt with this in another report",
  not_enough_detail: "There was not enough detail to check",
} as const;
export type ReportDecisionReason = keyof typeof REPORT_DECISION_REASONS;
export type ReportOutcome = "upheld" | "rejected";

export interface ReportDecision {
  outcome: ReportOutcome;
  reasonCode: ReportDecisionReason;
  note: string | null;
  reviewer: string;
  at: string;
}

export interface ContentReportRecord {
  reportId: string;
  clusterId: string;
  storyId: string;
  reason: ReportReason;
  note: string | null;
  status: "open" | "decided" | "appealed" | "closed";
  createdAt: string;
  dueAt: string;
  decision: ReportDecision | null;
  appeal: { statement: string; at: string; dueAt: string; decision: ReportDecision | null } | null;
}

const HOUR = 3_600_000;
export const addHours = (iso: string, hours: number): string => new Date(Date.parse(iso) + hours * HOUR).toISOString();

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export interface ContentReportStats {
  received: number;
  awaitingDecision: number;
  overdue: number;
  decided: number;
  medianHoursToDecision: number | null;
  targetHours: number;
  meetsTarget: boolean | null;
  appeals: number;
  appealsDecided: number;
  appealsOverturned: number;
}

export function contentReportStats(records: ContentReportRecord[], now: Date): ContentReportStats {
  const decided = records.filter((r) => r.decision);
  const hours = median(decided.map((r) => (Date.parse(r.decision!.at) - Date.parse(r.createdAt)) / HOUR));
  const appeals = records.filter((r) => r.appeal);
  const appealsDecided = appeals.filter((r) => r.appeal!.decision);
  return {
    received: records.length,
    awaitingDecision: records.filter((r) => r.status === "open" || r.status === "appealed").length,
    overdue: records.filter((r) => (r.status === "open" && Date.parse(r.dueAt) < now.getTime()) || (r.status === "appealed" && Date.parse(r.appeal!.dueAt) < now.getTime())).length,
    decided: decided.length,
    medianHoursToDecision: hours === null ? null : Math.round(hours * 10) / 10,
    targetHours: REPORT_TARGET_HOURS,
    meetsTarget: hours === null ? null : hours < REPORT_TARGET_HOURS,
    appeals: appeals.length,
    appealsDecided: appealsDecided.length,
    appealsOverturned: appealsDecided.filter((r) => r.appeal!.decision!.outcome !== r.decision!.outcome).length,
  };
}
