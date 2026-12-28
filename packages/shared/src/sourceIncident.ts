/** Source feed outage / poisoning quarantine model and runbook templates (PRJ-6213). */
export const SOURCE_QUARANTINE_VERSION = "source-quarantine-v1";
export const SOURCE_QUARANTINE_TARGET_MINUTES = 15;

export interface SourceQuarantineRecord {
  sourceId: string;
  reason: string;
  quarantinedAt: string;
  quarantinedBy: string;
  releasedAt: string | null;
  releasedBy: string | null;
  incidentOpenedAt: string | null;
}

export function quarantineElapsedSeconds(incidentOpenedAt: string | null | undefined, quarantinedAt: string): number {
  if (!incidentOpenedAt) return 0;
  const a = Date.parse(incidentOpenedAt);
  const b = Date.parse(quarantinedAt);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 1000));
}

export const SOURCE_OUTAGE_RUNBOOK = {
  version: SOURCE_QUARANTINE_VERSION,
  targetQuarantineMinutes: SOURCE_QUARANTINE_TARGET_MINUTES,
  steps: [
    "Detect: source health down/stale, sudden duplicate volume, injected/instruction-like headlines, or publisher report; open incident time.",
    "Quarantine: POST /api/v1/admin/sources/:sourceId/quarantine { reason, incidentOpenedAt } (admin scope); target <15 minutes from detection.",
    "Contain: ingestion skips quarantined feeds; feed/rank exclude stories from the quarantined source and drop clusters with no remaining sources.",
    "Communicate: status page + /api/v1/status/incidents show the source-quarantine banner; contact publisher via verified address.",
    "Rebalance: confirm retained clusters still carry other outlets; review diversity metrics; release via DELETE /api/v1/admin/sources/:sourceId/quarantine after fix.",
    "Review: post-incident review within 3 working days; record cause, timeline, coverage impact and follow-ups.",
  ],
  publisherContactTemplate:
    "Subject: BiasLens feed issue — {sourceName}\n\nHello {publisher},\n\nWe detected an issue with your feed ({feedUrl}) at {detectedAt}: {summary}. As a precaution we have temporarily paused ingestion from this source while we review (quarantine started {quarantinedAt}). Our reader-facing status page notes the temporary review. Please reply with any known feed changes or corrected URLs so we can restore the source.\n\nBiasLens editorial (biaslens@humza.website)",
  postIncidentReviewTemplate:
    "Subject: Post-incident review — {sourceName} feed quarantine ({incidentId})\n\n- Detected at: {detectedAt}\n- Quarantined at: {quarantinedAt} ({elapsedSeconds}s, target <900s)\n- Released at: {releasedAt}\n- What happened:\n- Reader/coverage impact (clusters hidden or rebalanced):\n- What went well / what was slow:\n- Follow-up actions (owner, due date):",
} as const;
