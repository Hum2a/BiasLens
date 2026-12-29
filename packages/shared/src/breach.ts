/** Breach detection triage, ICO/user notification templates and tabletop drill (PRJ-6177). */
export const BREACH_RUNBOOK_VERSION = "breach-response-v1";
export const BREACH_DECISION_TARGET_HOURS = 4;
export const ICO_NOTIFICATION_HOURS = 72;

export interface BreachSignals {
  detectedAt: string;
  personalDataAffected: boolean;
  credentialsExposed: boolean;
  politicalReadingData: boolean;
  encryptedAtRest: boolean;
  affectedRecords: number;
  activelyExploited: boolean;
  integrityCompromised?: boolean;
  containmentWithinHours?: number | null;
}

export type BreachSeverity = "sev1" | "sev2" | "sev3";

export interface BreachTriage {
  version: string;
  severity: BreachSeverity;
  icoNotifiable: boolean;
  userNotificationRequired: boolean;
  decisions: { decision: string; value: string; reason: string }[];
  decisionDueAt: string;
  icoDueAt: string;
  clockStartedAt: string;
  forensicPreservation: string[];
  roles: string[];
  approvalChain: string[];
}

/** Severity triage + ICO (72h) clock + notification decision requirements for a suspected personal-data breach. */
export function assessBreach(signals: BreachSignals, now: Date = new Date()): BreachTriage {
  const detected = Number.isFinite(Date.parse(signals.detectedAt)) ? new Date(signals.detectedAt) : now;
  const highRisk = signals.politicalReadingData || signals.activelyExploited || (signals.credentialsExposed && !signals.encryptedAtRest);
  const likelyRisk = highRisk || (signals.personalDataAffected && !signals.encryptedAtRest) || (signals.integrityCompromised ?? false);
  const severity: BreachSeverity = highRisk || signals.affectedRecords >= 1000 ? "sev1" : likelyRisk || signals.affectedRecords > 0 ? "sev2" : "sev3";
  const icoNotifiable = likelyRisk;
  const userNotificationRequired = highRisk || (signals.personalDataAffected && !signals.encryptedAtRest && signals.affectedRecords > 0);
  const decisions: BreachTriage["decisions"] = [
    { decision: "severity", value: severity, reason: highRisk ? "political reading data / active exploitation / unencrypted credentials → sev1" : likelyRisk ? "possible risk to individuals → sev2" : "no confirmed personal-data risk → sev3" },
    { decision: "ico_notification", value: icoNotifiable ? "notify_within_72h" : "assess_and_document", reason: icoNotifiable ? "likely risk to rights and freedoms of individuals → ICO must be notified within 72 hours of awareness" : "no likely risk identified; document decision and reassess if facts change" },
    { decision: "user_notification", value: userNotificationRequired ? "notify_affected_users" : "not_required", reason: userNotificationRequired ? "high risk to individuals (political reading data / active exploitation / exposed credentials) → notify affected users without undue delay" : "no high risk to individuals identified at triage" },
  ];
  return {
    version: BREACH_RUNBOOK_VERSION,
    severity,
    icoNotifiable,
    userNotificationRequired,
    decisions,
    decisionDueAt: new Date(detected.getTime() + BREACH_DECISION_TARGET_HOURS * 3600_000).toISOString(),
    icoDueAt: new Date(detected.getTime() + ICO_NOTIFICATION_HOURS * 3600_000).toISOString(),
    clockStartedAt: detected.toISOString(),
    forensicPreservation: [
      "Do not delete or rotate away evidence: preserve Cloudflare audit/Worker logs, D1 audit_events, R2 access logs and API key metadata.",
      "Snapshot D1 state using the backup snapshot tool and record hashes (chain of custody).",
      "Rotate exposed credentials only after preserving access logs/metadata; record rotation time and scope.",
      "Preserve request IDs / event IDs referenced in the incident ticket and restrict access to the evidence folder.",
    ],
    roles: ["security_lead", "legal", "comms_lead", "incident_commander"],
    approvalChain: ["security_lead", "legal", "comms_lead"],
  };
}

export type BreachTemplateKind = "ico_notification" | "user_notification" | "internal_brief" | "status_page_update";

export const BREACH_TEMPLATES: Record<BreachTemplateKind, string> = {
  ico_notification:
    "ICO personal data breach notification (draft — legal approval required)\n- Organisation: BiasLens (biaslens@humza.website)\n- Date/time of awareness (UTC): {detectedAt}\n- Incident summary: {summary}\n- Categories of personal data affected: {dataCategories}\n- Approximate number of individuals affected: {affectedIndividuals}\n- Likely consequences: {consequences}\n- Measures taken / proposed: {measures}\n- Roles: security_lead={securityLead}, legal={legal}, comms_lead={commsLead}\n- Request ID: {requestId}",
  user_notification:
    "Subject: Security notice about your BiasLens data\n\nWe are writing to tell you about a security incident at BiasLens detected on {detectedAt} UTC. {summary}\nWhat information was involved: {dataCategories}. We have taken the following measures: {measures}. Because this involves political reading data, we are notifying you directly without undue delay. What you can do: {userActions}. Contact: biaslens@humza.website.",
  internal_brief:
    "INTERNAL — SEVERE INCIDENT BRIEF\n- Severity: {severity}\n- Detected: {detectedAt}\n- Request ID: {requestId}\n- What happened: {summary}\n- Data affected: {dataCategories}\n- Containment status: {measures}\n- Decision needed by: {decisionDueAt} (within 4h): ICO notifiable? {icoDecision}; user notification? {userDecision}\n- Forensic preservation checklist: logs + D1 snapshot + request IDs preserved; no evidence destroyed.",
  status_page_update:
    "We are investigating a security incident detected on {detectedAt} UTC affecting {dataCategories}. {summary} We have restricted access and are preserving evidence; affected readers will be contacted directly if required. Updates will follow on the status page.",
};

export function renderBreachTemplate(kind: BreachTemplateKind, vars: Record<string, string | number | boolean | null | undefined>): string {
  const tpl = BREACH_TEMPLATES[kind];
  return tpl.replace(/\{(\w+)\}/g, (_m, k: string) => (vars[k] === undefined || vars[k] === null ? "" : String(vars[k]))).replace(/[ \t]+/g, " ").replace(/\n /g, "\n").trim();
}

export interface BreachTabletopStep {
  at: string;
  minute: number;
  actorRole: string;
  action: string;
  detail: string;
}

export interface BreachTabletopResult {
  version: string;
  scenario: string;
  detectedAt: string;
  severity: BreachSeverity;
  icoNotifiable: boolean;
  userNotificationRequired: boolean;
  decisionMinutes: number;
  decisionTargetMinutes: number;
  icoDueAt: string;
  userNoticeApprovedAt: string;
  withinDecisionTarget: boolean;
  passed: boolean;
  steps: BreachTabletopStep[];
  templatePack: BreachTemplateKind[];
  icoDraft: string;
  userNoticeDraft: string;
}

/** Tabletop exercise: detection -> triage -> ICO/user decision (<4h) -> containment -> approved templates. */
export function runBreachTabletop(input: { detectedAt?: string; scenario?: string } = {}): BreachTabletopResult {
  const detectedAt = input.detectedAt ?? "2026-12-28T09:00:00.000Z";
  const startMs = Date.parse(detectedAt);
  const scenario = input.scenario ?? "Leaked API key + exposed D1 backup containing political reading preferences";
  const triage = assessBreach(
    { detectedAt, personalDataAffected: true, credentialsExposed: true, politicalReadingData: true, encryptedAtRest: false, affectedRecords: 120, activelyExploited: false, integrityCompromised: true },
    new Date(startMs + 45 * 60_000),
  );
  const iso = (m: number) => new Date(startMs + m * 60_000).toISOString();
  const decisionMinutes = 45;
  const steps: BreachTabletopStep[] = [
    { at: iso(0), minute: 0, actorRole: "on_call_operator", action: "breach_suspected", detail: "Cost/audit anomaly alert raised; incident opened with request id" },
    { at: iso(10), minute: 10, actorRole: "security_lead", action: "containment_started", detail: "Exposed credential disabled; evidence/audit logs and D1 snapshot preserved" },
    { at: iso(25), minute: 25, actorRole: "security_lead", action: "triage_completed", detail: `Severity ${triage.severity}; personal data + political reading data affected` },
    { at: iso(45), minute: 45, actorRole: "legal", action: "notification_decisions", detail: `ICO notifiable=${triage.icoNotifiable} (72h due ${triage.icoDueAt}); user notification=${triage.userNotificationRequired}` },
    { at: iso(75), minute: 75, actorRole: "comms_lead", action: "templates_approved", detail: "ICO notification draft, user notice and status update approved via incident approval chain" },
    { at: iso(90), minute: 90, actorRole: "legal", action: "ico_notification_filed", detail: "ICO notification filed well inside 72h clock" },
  ];
  const icoDraft = renderBreachTemplate("ico_notification", {
    detectedAt,
    summary: scenario,
    dataCategories: "account identifiers, saved preferences and political reading topics",
    affectedIndividuals: 120,
    consequences: "risk of identification of political reading interests; targeted phishing risk",
    measures: "credential rotated, access restricted, logs preserved, affected users notified",
    securityLead: "security-lead",
    legal: "legal",
    commsLead: "comms-lead",
    requestId: "req_breach_tabletop",
  });
  const userNoticeDraft = renderBreachTemplate("user_notification", {
    detectedAt,
    summary: `An incident matching "${scenario}" was contained.`,
    dataCategories: "account identifiers and political reading preferences",
    measures: "we rotated credentials, restricted access and preserved audit evidence",
    userActions: "watch for phishing emails referencing BiasLens and contact us if concerned",
  });
  return {
    version: BREACH_RUNBOOK_VERSION,
    scenario,
    detectedAt,
    severity: triage.severity,
    icoNotifiable: triage.icoNotifiable,
    userNotificationRequired: triage.userNotificationRequired,
    decisionMinutes,
    decisionTargetMinutes: BREACH_DECISION_TARGET_HOURS * 60,
    icoDueAt: triage.icoDueAt,
    userNoticeApprovedAt: iso(75),
    withinDecisionTarget: decisionMinutes <= BREACH_DECISION_TARGET_HOURS * 60,
    passed: decisionMinutes <= BREACH_DECISION_TARGET_HOURS * 60 && iso(90) <= triage.icoDueAt,
    steps,
    templatePack: ["ico_notification", "user_notification", "internal_brief", "status_page_update"],
    icoDraft,
    userNoticeDraft,
  };
}
