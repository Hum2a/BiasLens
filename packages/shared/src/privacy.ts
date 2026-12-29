/** Privacy DSAR (data subject access request), export and erasure flow helpers (PRJ-6173). */
import { hashText64 } from "./memeDedupe";

export const PRIVACY_DSAR_VERSION = "dsar-v1";
export const DSAR_TARGET_DAYS = 7;
export const DSAR_STATUTORY_DAYS = 30;
export const BACKUP_RESIDUAL_DAYS = 30;
export const BACKUP_DAILY_COPIES = 14;
export const BACKUP_WEEKLY_COPIES = 4;
export const DSAR_REQUEST_TYPES = ["export", "erasure", "export_and_erasure"] as const;
export type DsarRequestType = (typeof DSAR_REQUEST_TYPES)[number];
export type DsarStatus = "received" | "exported" | "completed" | "rejected";

export interface DsarRequest {
  dsarId: string;
  subjectId: string;
  requestType: DsarRequestType;
  contact?: string | null;
  status: DsarStatus;
  receivedAt: string;
  targetDueAt: string;
  statutoryDueAt: string;
  completedAt?: string | null;
  handlingDays?: number | null;
  exportHash?: string | null;
  deletionSummary?: Record<string, number> | null;
  backupsTimetable?: BackupsTimetable | null;
  note?: string | null;
}

export interface BackupsTimetable {
  version: string;
  policyDoc: string;
  primaryDeletion: string;
  copies: { store: string; retention: string; maxResidualDays: number; deletionHandling: string }[];
  maxResidualDays: number;
  restorationRule: string;
}

export function computeDsarDates(receivedAt: string, now: Date = new Date()): { receivedAt: string; targetDueAt: string; statutoryDueAt: string; overdueTarget: boolean; overdueStatutory: boolean } {
  const startMs = Number.isFinite(Date.parse(receivedAt)) ? Date.parse(receivedAt) : now.getTime();
  const receivedIso = new Date(startMs).toISOString();
  const targetDueAt = new Date(startMs + DSAR_TARGET_DAYS * 86_400_000).toISOString();
  const statutoryDueAt = new Date(startMs + DSAR_STATUTORY_DAYS * 86_400_000).toISOString();
  return {
    receivedAt: receivedIso,
    targetDueAt,
    statutoryDueAt,
    overdueTarget: now.getTime() > Date.parse(targetDueAt),
    overdueStatutory: now.getTime() > Date.parse(statutoryDueAt),
  };
}

export function buildBackupsTimetable(now: Date = new Date()): BackupsTimetable {
  return {
    version: PRIVACY_DSAR_VERSION,
    policyDoc: "docs/legal/RETENTION_POLICY.md",
    primaryDeletion: "Immediate hard delete/pseudonymisation of live D1 records on DSAR completion (no soft-delete recovery path).",
    copies: [
      { store: "D1 primary (live)", retention: "until DSAR completion", maxResidualDays: 0, deletionHandling: "delete claims/feedback/handoffs/api keys/cost events/reputation resets; audit actor pseudonymised" },
      { store: "D1 automated backups / Time Travel", retention: `${BACKUP_DAILY_COPIES} daily + ${BACKUP_WEEKLY_COPIES} weekly copies, max 30 days`, maxResidualDays: BACKUP_RESIDUAL_DAYS, deletionHandling: "expires naturally within 30 days; any restore replays DSAR erasure log before serving traffic" },
      { store: "R2 raw archive", retention: "30 days (content-addressed, no DSAR-only data)", maxResidualDays: BACKUP_RESIDUAL_DAYS, deletionHandling: "expired by retention sweep; no agent subject identifiers in raw payloads" },
      { store: "Audit/event logs", retention: "30-90 days (PII-scrubbed; actor pseudonymised on erasure)", maxResidualDays: 90, deletionHandling: "actor/target replaced with erased_subject; timestamps/actions retained for legal audit" },
      { store: "Derived backups/exports", retention: "operator secure deletion on completion", maxResidualDays: 0, deletionHandling: "delete local DSAR export copies after delivery except restricted evidence log" },
    ],
    maxResidualDays: BACKUP_RESIDUAL_DAYS,
    restorationRule: "Every restore from backup/raw archive must re-apply DSAR erasure records (erased_subject tombstones) before serving or exporting data.",
  };
}

export function computeHandlingDays(receivedAt: string, completedAt: string): number {
  const a = Date.parse(receivedAt);
  const b = Date.parse(completedAt);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return Math.round(((b - a) / 86_400_000) * 100) / 100;
}

export function hashExportBundle(bundle: unknown): string {
  return hashText64(JSON.stringify(bundle));
}

export function summarizeDsarDrill(handlingDays: number[]): { count: number; medianDays: number; maxDays: number; targetDays: number; statutoryDays: number; within7DayTarget: boolean; backupResidualDays: number; passed: boolean } {
  const sorted = [...handlingDays].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  const count = sorted.length;
  const medianDays = count === 0 ? 0 : count % 2 === 1 ? sorted[Math.floor(count / 2)] : Math.round(((sorted[count / 2 - 1] + sorted[count / 2]) / 2) * 100) / 100;
  const maxDays = count ? sorted[count - 1] : 0;
  const within7DayTarget = count > 0 && medianDays < DSAR_TARGET_DAYS;
  return {
    count,
    medianDays,
    maxDays,
    targetDays: DSAR_TARGET_DAYS,
    statutoryDays: DSAR_STATUTORY_DAYS,
    within7DayTarget,
    backupResidualDays: BACKUP_RESIDUAL_DAYS,
    passed: count > 0 && within7DayTarget && maxDays < DSAR_STATUTORY_DAYS,
  };
}
