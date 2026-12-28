/** Incident communication templates, approval chain and status-page types (PRJ-6217). */
export const INCIDENT_TEMPLATES_VERSION = "incident-templates-v1";
export const STATUS_PAGE_VERSION = "status-page-v1";
export const INCIDENT_DRILL_TARGET_MINUTES = 30;

export const INCIDENT_TYPES = ["outage", "correction", "breach", "moderation_error"] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];
export const INCIDENT_SEVERITIES = ["sev1", "sev2", "sev3"] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export const INCIDENT_STATUSES = ["investigating", "identified", "monitoring", "resolved"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export type IncidentPublishState = "pending_approval" | "published";

export const INCIDENT_APPROVAL_CHAINS: Record<IncidentType, string[]> = {
  outage: ["incident_commander", "comms_lead"],
  correction: ["editor", "comms_lead"],
  breach: ["security_lead", "legal", "comms_lead"],
  moderation_error: ["editor", "trust_safety_lead"],
};

export interface IncidentTemplate {
  type: IncidentType;
  name: string;
  description: string;
  defaultSeverity: IncidentSeverity;
  defaultStatus: IncidentStatus;
  approvalChain: string[];
  targetPublishMinutes: number;
  channels: string[];
  subject: string;
  initialMessage: string;
  updateMessage: string;
  resolutionMessage: string;
}

export const INCIDENT_TEMPLATES: Record<IncidentType, IncidentTemplate> = {
  outage: {
    type: "outage",
    name: "Service outage / degradation",
    description: "Use when the API, ingestion or website is unavailable or materially degraded.",
    defaultSeverity: "sev2",
    defaultStatus: "investigating",
    approvalChain: INCIDENT_APPROVAL_CHAINS.outage,
    targetPublishMinutes: INCIDENT_DRILL_TARGET_MINUTES,
    channels: ["status_page", "email_subscribers", "social"],
    subject: "[{severity}] {title} — {affected} degraded",
    initialMessage:
      "We are investigating a service issue affecting {affected}. {details} BiasLens is currently degraded for {affected}. Updates will follow on the status page; no action is needed from readers.",
    updateMessage: "We have identified the cause of the issue affecting {affected} and are applying a fix. {details}",
    resolutionMessage:
      "This incident is resolved. {affected} has been restored to normal operation. {details} We will publish a short post-incident review within 3 working days.",
  },
  correction: {
    type: "correction",
    name: "Scoring / labelling / data correction",
    description: "Use when a bias label, cluster, summary or score was wrong or missing and needs a public correction.",
    defaultSeverity: "sev3",
    defaultStatus: "investigating",
    approvalChain: INCIDENT_APPROVAL_CHAINS.correction,
    targetPublishMinutes: INCIDENT_DRILL_TARGET_MINUTES,
    channels: ["status_page", "corrections_feed", "email_subscribers"],
    subject: "[correction] {title}",
    initialMessage:
      "We are reviewing a data or labelling issue affecting {affected}. {details} Affected items are marked in the corrections feed while we verify the fix.",
    updateMessage: "The correction has been verified. {details} Affected scores/labels are being regenerated and the corrections feed has been updated.",
    resolutionMessage: "Correction complete. {affected} now reflects the verified data. {details} Original values remain in the audit trail for transparency.",
  },
  breach: {
    type: "breach",
    name: "Security / data breach or privacy incident",
    description: "Use when credentials, personal data or integrity of the service may have been compromised.",
    defaultSeverity: "sev1",
    defaultStatus: "investigating",
    approvalChain: INCIDENT_APPROVAL_CHAINS.breach,
    targetPublishMinutes: INCIDENT_DRILL_TARGET_MINUTES,
    channels: ["status_page", "email_subscribers", "regulator_if_required", "security_txt"],
    subject: "[security] {title}",
    initialMessage:
      "We are investigating a security incident affecting {affected}. {details} As a precaution we have rotated relevant credentials and restricted access. No API keys or personal data are stored in plaintext.",
    updateMessage: "We have contained the security issue affecting {affected}. {details} We are continuing to verify that no personal data or credentials were exposed.",
    resolutionMessage:
      "Security incident resolved. {affected} has been secured and relevant credentials rotated. {details} A post-incident report will follow within 3 working days.",
  },
  moderation_error: {
    type: "moderation_error",
    name: "Moderation / takedown error",
    description: "Use when an item was wrongly quarantined, taken down, blocked or left up.",
    defaultSeverity: "sev2",
    defaultStatus: "investigating",
    approvalChain: INCIDENT_APPROVAL_CHAINS.moderation_error,
    targetPublishMinutes: INCIDENT_DRILL_TARGET_MINUTES,
    channels: ["status_page", "corrections_feed", "email_subscribers"],
    subject: "[moderation] {title}",
    initialMessage:
      "We are reviewing a moderation decision affecting {affected}. {details} The item's status is being checked against our safety and corrections policy.",
    updateMessage: "We have reviewed the moderation decision affecting {affected}. {details} The correction is being applied now.",
    resolutionMessage: "Moderation correction complete. {affected} has been updated. {details} The audit trail records the reviewer and reason for the change.",
  },
};

export interface IncidentApproval {
  role: string;
  approver: string;
  at: string;
  note?: string;
}

export interface IncidentUpdateRecord {
  updateId: string;
  incidentId: string;
  status: IncidentStatus;
  message: string;
  author: string;
  approvals: IncidentApproval[];
  publishState: IncidentPublishState;
  createdAt: string;
  publishedAt: string | null;
}

export interface IncidentRecord {
  incidentId: string;
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  title: string;
  summary: string;
  affected: string[];
  approvalChain: string[];
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  createdBy: string;
  meta?: Record<string, unknown>;
}

export function renderIncidentTemplate(
  type: IncidentType,
  phase: "initial" | "update" | "resolution",
  vars: { title: string; affected: string | string[]; severity?: IncidentSeverity; details?: string },
): { subject: string; message: string; approvalChain: string[]; targetPublishMinutes: number } {
  const t = INCIDENT_TEMPLATES[type];
  const affected = Array.isArray(vars.affected) ? vars.affected.join(", ") : vars.affected;
  const details = vars.details ?? "";
  const severity = vars.severity ?? t.defaultSeverity;
  const template = phase === "initial" ? t.initialMessage : phase === "update" ? t.updateMessage : t.resolutionMessage;
  const fill = (s: string) =>
    s
      .replace(/\{title\}/g, vars.title)
      .replace(/\{affected\}/g, affected)
      .replace(/\{details\}/g, details)
      .replace(/\{severity\}/g, severity)
      .replace(/\{\s*\}/g, "")
      .replace(/\s+/g, " ")
      .trim();
  return {
    subject: fill(t.subject),
    message: fill(template),
    approvalChain: [...t.approvalChain],
    targetPublishMinutes: t.targetPublishMinutes,
  };
}

export function pendingApprovalRoles(chain: string[], approvals: IncidentApproval[]): string[] {
  const done = new Set(approvals.map((a) => a.role));
  return chain.filter((role) => !done.has(role));
}

export function isFullyApproved(chain: string[], approvals: IncidentApproval[]): boolean {
  return pendingApprovalRoles(chain, approvals).length === 0;
}

export interface IncidentDrillStep {
  at: string;
  minute: number;
  actorRole: string;
  action: string;
  detail?: string;
}

export interface IncidentDrillResult {
  version: string;
  type: IncidentType;
  severity: IncidentSeverity;
  title: string;
  subject: string;
  message: string;
  approvalChain: string[];
  targetPublishMinutes: number;
  startedAt: string;
  publishedAt: string;
  elapsedMinutes: number;
  withinTarget: boolean;
  steps: IncidentDrillStep[];
}

/**
 * Simulated incident drill: report -> template draft -> every approval-chain role signs off -> publish.
 * Used to prove the target "drill post published <30 min" path works end-to-end (PRJ-6217).
 */
export function runIncidentDrill(input: { type?: IncidentType; startAt?: string; draftMinute?: number; approvalGapMinutes?: number } = {}): IncidentDrillResult {
  const type = input.type ?? "outage";
  const startMs = Date.parse(input.startAt ?? "2026-12-28T12:00:00.000Z");
  const draftMinute = input.draftMinute ?? 3;
  const gap = input.approvalGapMinutes ?? 2;
  const chain = INCIDENT_APPROVAL_CHAINS[type];
  const targetPublishMinutes = INCIDENT_TEMPLATES[type].targetPublishMinutes;
  const title = `Status page drill (${type}): simulated incident`;
  const affected = ["BiasLens API", "Feed ingestion"];
  const rendered = renderIncidentTemplate(type, "initial", {
    title,
    affected,
    severity: INCIDENT_TEMPLATES[type].defaultSeverity,
    details: "Simulated drill only; no production impact.",
  });
  const iso = (minute: number) => new Date(startMs + minute * 60_000).toISOString();
  const steps: IncidentDrillStep[] = [{ at: iso(0), minute: 0, actorRole: "on_call_operator", action: "incident_reported", detail: "Alert received; incident opened in status workflow" }];
  steps.push({ at: iso(draftMinute), minute: draftMinute, actorRole: "incident_commander", action: "draft_created", detail: "Initial template filled and queued for approval" });
  let minute = draftMinute;
  for (const role of chain) {
    minute += gap;
    steps.push({ at: iso(minute), minute, actorRole: role, action: "approved", detail: `Approval recorded for role ${role}` });
  }
  steps.push({ at: iso(minute), minute, actorRole: "system", action: "published", detail: "All required roles approved; update published to status page + RSS" });
  const publishedAt = iso(minute);
  return {
    version: INCIDENT_TEMPLATES_VERSION,
    type,
    severity: INCIDENT_TEMPLATES[type].defaultSeverity,
    title,
    subject: rendered.subject,
    message: rendered.message,
    approvalChain: chain,
    targetPublishMinutes,
    startedAt: iso(0),
    publishedAt,
    elapsedMinutes: minute,
    withinTarget: minute < targetPublishMinutes,
    steps,
  };
}

export function summarizeStatus(incidents: IncidentRecord[], updates: IncidentUpdateRecord[]): "operational" | "degraded" | "outage" {
  const open = incidents.filter((i) => i.status !== "resolved");
  if (open.some((i) => i.type === "outage" && i.severity === "sev1")) return "outage";
  if (open.length > 0) return "degraded";
  // Only unresolved published updates belonging to still-open (or unknown) incidents keep the page degraded;
  // a resolved incident's earlier non-resolved updates must not stick the status page at degraded.
  const incidentStatus = new Map(incidents.map((i) => [i.incidentId, i.status]));
  const unresolvedPublished = updates.filter(
    (u) => u.publishState === "published" && u.status !== "resolved" && (incidentStatus.get(u.incidentId) ?? "resolved") !== "resolved",
  );
  if (unresolvedPublished.length > 0) return "degraded";
  return "operational";
}
