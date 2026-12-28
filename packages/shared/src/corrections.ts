import { z } from "zod";

export const CORRECTION_TYPES = ["correction", "retraction"] as const;
export type CorrectionType = (typeof CORRECTION_TYPES)[number];
export const CORRECTION_SEVERITIES = ["minor", "major", "critical"] as const;
export type CorrectionSeverity = (typeof CORRECTION_SEVERITIES)[number];

/** Admin request to record a publisher correction/retraction against a source + cluster/story (PRJ-5980). */
export const CreateCorrectionRequestSchema = z.object({
  sourceId: z.string().min(1).max(80),
  clusterId: z.string().max(120).optional(),
  storyId: z.string().max(120).optional(),
  type: z.enum(CORRECTION_TYPES),
  severity: z.enum(CORRECTION_SEVERITIES),
  correctedHeadline: z.string().max(500).optional(),
  note: z.string().min(1).max(1000),
  sourceUrl: z.string().url().optional(),
  publishedAt: z.string().max(80).optional(),
});
export type CreateCorrectionRequest = z.infer<typeof CreateCorrectionRequestSchema>;

export interface CorrectionRecord {
  id: string;
  sourceId: string;
  clusterId: string | null;
  storyId: string | null;
  type: CorrectionType;
  severity: CorrectionSeverity;
  originalHeadline: string;
  correctedHeadline: string | null;
  note: string;
  sourceUrl: string | null;
  /** When the source published the correction/retraction. */
  publishedAt: string;
  detectedAt: string;
  /** Minutes between original story publication and correction publication (null when unknown). */
  responseTimeMinutes: number | null;
  createdBy: string;
}

export interface CorrectionView extends CorrectionRecord {
  /** Bidirectional links: correction → affected cluster/story and back to filtered correction feed (PRJ-5980). */
  links: {
    self: string;
    cluster: string | null;
    story: string | null;
    correctionsForCluster: string | null;
    correctionsForSource: string;
  };
}

export function correctionView(record: CorrectionRecord, sourceName?: string): CorrectionView {
  return {
    ...record,
    ...(sourceName ? { sourceName } : {}),
    links: {
      self: `/api/v1/corrections?clusterId=${encodeURIComponent(record.clusterId ?? "")}`.replace(/clusterId=$/, `id=${encodeURIComponent(record.id)}`),
      cluster: record.clusterId ? `/api/v1/stories/${encodeURIComponent(record.clusterId)}` : null,
      story: record.storyId ? `/api/v1/stories/${encodeURIComponent(record.storyId)}` : null,
      correctionsForCluster: record.clusterId ? `/api/v1/corrections?clusterId=${encodeURIComponent(record.clusterId)}` : null,
      correctionsForSource: `/api/v1/corrections?sourceId=${encodeURIComponent(record.sourceId)}`,
    },
  };
}
