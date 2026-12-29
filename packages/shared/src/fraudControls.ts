/** Free-tier abuse caps, fraud alerts and chargeback evidence process (PRJ-6223). */
import { assessAgentAbuse, resolveAbusePolicy, type AbuseAssessment, type AbuseClaimLite, type AbuseFeedbackLite } from "./abuse";

export const FRAUD_CONTROLS_VERSION = "free-tier-fraud-v1";
export const FREE_TIER_CAPS = {
  pickPerDay: 200,
  claimPerDay: 50,
  handoffPerDay: 50,
  feedbackPerHour: 30,
  maxActiveClaims: 10,
  maxActiveKeysPerAgent: 3,
} as const;
export const CHARGEBACK_EVIDENCE_PROCESS_DOC = "docs/ops/FREE_TIER_ABUSE_FRAUD_CHARGEBACK.md";

export type FraudAlertCode = "key_burst" | "claim_hoarding" | "feedback_spam" | "usage_spike" | "chargeback_risk";

export interface FraudAlert {
  id: string;
  code: FraudAlertCode;
  severity: "warning" | "high";
  agent: string;
  message: string;
  evidence: Record<string, unknown>;
  recommendedAction: string;
  detectedAt: string;
}

export interface FraudAgentInput {
  agent: string;
  claims: AbuseClaimLite[];
  feedback: AbuseFeedbackLite[];
  activeKeyCount?: number;
  keysCreatedLast24h?: number;
  usageSpikeRatio?: number | null;
  chargebackFlag?: { transactionRef: string; reason: string } | null;
}

export interface FraudAlertsResult {
  version: string;
  generatedAt: string;
  caps: typeof FREE_TIER_CAPS;
  alerts: FraudAlert[];
  summary: { total: number; high: number; warning: number; agentsFlagged: number };
  abusePolicy: ReturnType<typeof resolveAbusePolicy>;
}

/** Live fraud alerts derived from abuse guardrails, key spread/burst, usage spikes and chargeback flags. */
export function evaluateFraudAlerts(input: { agents: FraudAgentInput[]; now?: Date }, env: Record<string, string | undefined> = {}): FraudAlertsResult {
  const now = input.now ?? new Date();
  const abusePolicy = resolveAbusePolicy(env);
  const alerts: FraudAlert[] = [];
  const push = (a: Omit<FraudAlert, "id" | "detectedAt">) => {
    alerts.push({ ...a, id: `fraud_${a.code}_${a.agent}`.replace(/[^a-z0-9_]/gi, "_"), detectedAt: now.toISOString() });
  };
  for (const a of input.agents) {
    const assessment: AbuseAssessment = assessAgentAbuse({ agent: a.agent, claims: a.claims, feedback: a.feedback, now, policy: abusePolicy });
    for (const flag of assessment.flags) {
      if (flag.type === "claim_hoarding") {
        push({
          code: "claim_hoarding",
          severity: flag.severity === "high" ? "high" : "warning",
          agent: a.agent,
          message: flag.reasons[0] ?? "Claim hoarding detected",
          evidence: flag.metrics,
          recommendedAction: "Apply claim cap/TTL soft-throttle and review agent conversion; revoke key if repeated.",
        });
      } else if (flag.type === "feedback_spam") {
        push({
          code: "feedback_spam",
          severity: flag.severity === "high" ? "high" : "warning",
          agent: a.agent,
          message: flag.reasons[0] ?? "Feedback spam burst detected",
          evidence: flag.metrics,
          recommendedAction: "Feedback cooldown/throttle active; review burst source and warn or revoke key.",
        });
      }
    }
    if ((a.activeKeyCount ?? 0) > FREE_TIER_CAPS.maxActiveKeysPerAgent || (a.keysCreatedLast24h ?? 0) > 2) {
      push({
        code: "key_burst",
        severity: (a.keysCreatedLast24h ?? 0) > 3 ? "high" : "warning",
        agent: a.agent,
        message: `Unusual API key spread/burst: ${a.activeKeyCount ?? 0} active keys, ${a.keysCreatedLast24h ?? 0} created in 24h (cap ${FREE_TIER_CAPS.maxActiveKeysPerAgent}).`,
        evidence: { activeKeyCount: a.activeKeyCount ?? 0, keysCreatedLast24h: a.keysCreatedLast24h ?? 0, maxActiveKeysPerAgent: FREE_TIER_CAPS.maxActiveKeysPerAgent },
        recommendedAction: "Suspend new key issuance for the agent, verify ownership and revoke unused keys.",
      });
    }
    if (typeof a.usageSpikeRatio === "number" && a.usageSpikeRatio >= 2) {
      push({
        code: "usage_spike",
        severity: a.usageSpikeRatio >= 3 ? "high" : "warning",
        agent: a.agent,
        message: `Usage spike ${a.usageSpikeRatio.toFixed(1)}x baseline; spending/calls capped at free-tier limits.`,
        evidence: { usageSpikeRatio: a.usageSpikeRatio, caps: FREE_TIER_CAPS },
        recommendedAction: "Check usage headroom/budget alerts; keep hard cap and contact owner before any paid upgrade.",
      });
    }
    if (a.chargebackFlag) {
      push({
        code: "chargeback_risk",
        severity: "high",
        agent: a.agent,
        message: `Chargeback/dispute flagged for ${a.chargebackFlag.transactionRef}: ${a.chargebackFlag.reason}`,
        evidence: { transactionRef: a.chargebackFlag.transactionRef, reason: a.chargebackFlag.reason },
        recommendedAction: "Freeze paid entitlements (none required on free tier), assemble evidence pack using documented checklist and respond within processor deadline.",
      });
    }
  }
  return {
    version: FRAUD_CONTROLS_VERSION,
    generatedAt: now.toISOString(),
    caps: FREE_TIER_CAPS,
    alerts,
    summary: {
      total: alerts.length,
      high: alerts.filter((x) => x.severity === "high").length,
      warning: alerts.filter((x) => x.severity === "warning").length,
      agentsFlagged: new Set(alerts.map((x) => x.agent)).size,
    },
    abusePolicy,
  };
}

export interface ChargebackEvidence {
  version: string;
  accountId: string;
  transactionRef: string;
  assembledAt: string;
  processDocumented: true;
  processDoc: string;
  complete: boolean;
  missing: string[];
  items: {
    termsVersion: string;
    usageSummary: string;
    apiKeyInventory: string;
    auditTrail: string;
    deliveryProof: string;
    communicationLog: string;
  };
  checklist: string[];
}

/** Build a structured chargeback evidence pack from account/usage/audit evidence (PRJ-6223). */
export function buildChargebackEvidence(input: {
  accountId: string;
  transactionRef: string;
  now?: Date;
  termsVersion?: string | null;
  usageSummary?: string | null;
  apiKeyInventory?: string | null;
  auditTrail?: string | null;
  deliveryProof?: string | null;
  communicationLog?: string | null;
}): ChargebackEvidence {
  const items = {
    termsVersion: input.termsVersion ?? "",
    usageSummary: input.usageSummary ?? "",
    apiKeyInventory: input.apiKeyInventory ?? "",
    auditTrail: input.auditTrail ?? "",
    deliveryProof: input.deliveryProof ?? "",
    communicationLog: input.communicationLog ?? "",
  };
  const missing = Object.entries(items).filter(([, v]) => !v.trim()).map(([k]) => k);
  return {
    version: FRAUD_CONTROLS_VERSION,
    accountId: input.accountId,
    transactionRef: input.transactionRef,
    assembledAt: (input.now ?? new Date()).toISOString(),
    processDocumented: true,
    processDoc: CHARGEBACK_EVIDENCE_PROCESS_DOC,
    complete: missing.length === 0,
    missing,
    items,
    checklist: [
      "Record dispute/chargeback reference, amount, date and processor deadline",
      "Export account terms acceptance + version and privacy notice acknowledgement",
      "Export usage ledger (API calls, units, timestamps) proving service delivery",
      "Export API key inventory/rotation/revocation audit trail (hashes/prefixes only, no secrets)",
      "Attach communication log, cancellation/refund history and delivery proof",
      "Submit evidence via processor portal before deadline; retain copy in restricted legal folder",
    ],
  };
}
