/** Meme jobs and artifacts with headline/cluster lineage and rights/moderation metadata (PRJ-6059). */
import { z } from "zod";
import { memeDisclosure, MemeDepictionSchema, type MemeDisclosure } from "./impersonation";
import { hashText64 } from "./memeDedupe";

export const MEME_ARTIFACT_VERSION = "meme-artifact-v1";
export const MEME_JOB_VERSION = "meme-job-v1";
export const MEME_ARTIFACT_DEFAULT_TTL_DAYS = 30;
export const MEME_ARTIFACT_MAX_TTL_DAYS = 90;
export const MEME_ARTIFACT_STATUSES = ["pending", "approved", "rejected", "quarantined"] as const;
export type MemeArtifactStatus = (typeof MEME_ARTIFACT_STATUSES)[number];
export const MEME_JOB_STATUSES = ["queued", "running", "completed", "failed"] as const;
export type MemeJobStatus = (typeof MEME_JOB_STATUSES)[number];

const safeR2Key = /^(?!.*\.\.)[A-Za-z0-9._/-]+$/;

export const MemeArtifactLicenceSchema = z.object({
  templateLicence: z.string().min(1).max(120),
  sourceAttribution: z.string().min(1).max(300),
  sourceUrl: z.string().url().nullable().optional(),
  rightsNote: z.string().max(300).nullable().optional(),
});
export type MemeArtifactLicence = z.infer<typeof MemeArtifactLicenceSchema>;

export const MemeArtifactInputSchema = z.object({
  storyId: z.string().regex(/^st_[a-z0-9]+$/),
  clusterId: z.string().regex(/^cl_[a-z0-9]+$/).nullable().optional(),
  briefId: z.string().regex(/^br_[a-z0-9]+$/).nullable().optional(),
  claimId: z.string().regex(/^clm_[a-z0-9]+$/).nullable().optional(),
  templateId: z.string().min(1).max(80).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  templateVersion: z.string().min(1).max(40).optional(),
  caption: z.string().min(1).max(1000),
  captionVariantId: z.string().max(120).nullable().optional(),
  captionStyle: z.string().max(60).nullable().optional(),
  modelVersion: z.string().min(1).max(80).optional(),
  r2Keys: z.array(z.string().min(1).max(200).regex(safeR2Key)).max(20).optional(),
  dimensions: z.object({ width: z.number().int().min(64).max(4096), height: z.number().int().min(64).max(4096) }),
  licence: MemeArtifactLicenceSchema,
  attribution: z.string().min(1).max(300),
  /** What the picture shows. Say so when it was made with AI or shows a real person (PRJ-6186). */
  depiction: MemeDepictionSchema.optional(),
  sourceUrl: z.string().url().nullable().optional(),
  expiryDays: z.number().int().min(1).max(MEME_ARTIFACT_MAX_TTL_DAYS).optional(),
  sourceStoryIds: z.array(z.string().regex(/^st_[a-z0-9]+$/)).max(50).optional(),
});
export type MemeArtifactInput = z.infer<typeof MemeArtifactInputSchema>;

export interface MemeArtifact {
  version: string;
  artifactId: string;
  jobId: string;
  storyId: string;
  clusterId: string | null;
  briefId: string | null;
  claimId: string | null;
  templateId: string;
  templateVersion: string;
  inputStoryIds: string[];
  inputClusterIds: string[];
  caption: string;
  captionVariantId: string | null;
  captionStyle: string | null;
  modelVersion: string;
  r2Keys: string[];
  dimensions: { width: number; height: number };
  moderationStatus: MemeArtifactStatus;
  moderationReason: string | null;
  licence: MemeArtifactLicence;
  attribution: string;
  /** Print `label` on the exported image or in the post. */
  disclosure: MemeDisclosure;
  sourceUrl: string | null;
  agent: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface MemeJob {
  version: string;
  jobId: string;
  storyId: string;
  clusterId: string | null;
  agent: string;
  templateId: string;
  status: MemeJobStatus;
  artifactId: string | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export function makeMemeJobId(input: { storyId: string; templateId: string; agent: string; createdAt: string; caption: string }): string {
  return `mj_${hashText64(JSON.stringify(input)).slice(0, 16)}`;
}

export function makeMemeArtifactId(input: { jobId: string; storyId: string; templateId: string; createdAt: string }): string {
  return `ma_${hashText64(JSON.stringify(input)).slice(0, 16)}`;
}

/** Build job + artifact records from validated input; deterministic ids for the same payload/time. */
export function buildMemeArtifactRecords(
  req: MemeArtifactInput,
  ctx: { agent: string; now: Date; clusterId: string | null; clusterStoryIds?: string[]; sourceUrlFallback?: string },
): { job: MemeJob; artifact: MemeArtifact } {
  const nowIso = ctx.now.toISOString();
  const expiryDays = Math.min(MEME_ARTIFACT_MAX_TTL_DAYS, Math.max(1, req.expiryDays ?? MEME_ARTIFACT_DEFAULT_TTL_DAYS));
  const expiresAt = new Date(ctx.now.getTime() + expiryDays * 86_400_000).toISOString();
  const templateVersion = req.templateVersion?.trim() || "1.0";
  const jobId = makeMemeJobId({ storyId: req.storyId, templateId: req.templateId, agent: ctx.agent, createdAt: nowIso, caption: req.caption });
  const artifactId = makeMemeArtifactId({ jobId, storyId: req.storyId, templateId: req.templateId, createdAt: nowIso });
  const inputStoryIds = [...new Set([req.storyId, ...(ctx.clusterStoryIds ?? []), ...(req.sourceStoryIds ?? [])])];
  const inputClusterIds = ctx.clusterId ? [ctx.clusterId] : [];
  const sourceUrl = req.sourceUrl ?? req.licence.sourceUrl ?? ctx.sourceUrlFallback ?? null;
  const licence: MemeArtifactLicence = { ...req.licence, sourceUrl: sourceUrl ?? null };
  const job: MemeJob = {
    version: MEME_JOB_VERSION,
    jobId,
    storyId: req.storyId,
    clusterId: ctx.clusterId,
    agent: ctx.agent,
    templateId: req.templateId,
    status: "completed",
    artifactId,
    error: null,
    createdAt: nowIso,
    completedAt: nowIso,
  };
  const artifact: MemeArtifact = {
    version: MEME_ARTIFACT_VERSION,
    artifactId,
    jobId,
    storyId: req.storyId,
    clusterId: ctx.clusterId,
    briefId: req.briefId ?? null,
    claimId: req.claimId ?? null,
    templateId: req.templateId,
    templateVersion,
    inputStoryIds,
    inputClusterIds,
    caption: req.caption,
    captionVariantId: req.captionVariantId ?? null,
    captionStyle: req.captionStyle ?? null,
    modelVersion: req.modelVersion?.trim() || "deterministic-v1",
    r2Keys: [...(req.r2Keys ?? [])],
    dimensions: { width: req.dimensions.width, height: req.dimensions.height },
    moderationStatus: "pending",
    moderationReason: null,
    licence,
    attribution: req.attribution,
    disclosure: memeDisclosure(req.caption, req.depiction),
    sourceUrl,
    agent: ctx.agent,
    createdAt: nowIso,
    updatedAt: nowIso,
    expiresAt,
  };
  return { job, artifact };
}

export function isMemeArtifactExpired(artifact: Pick<MemeArtifact, "expiresAt">, now: Date = new Date()): boolean {
  const t = Date.parse(artifact.expiresAt);
  return Number.isFinite(t) ? t <= now.getTime() : false;
}

/** Public artifact view: internal R2 keys are represented by count only (bucket keys are not public URLs). */
export function publicMemeArtifactView(artifact: MemeArtifact, now: Date = new Date()): Omit<MemeArtifact, "r2Keys"> & { r2KeyCount: number; hasStorage: boolean; expired: boolean } {
  const { r2Keys, ...rest } = artifact;
  return { ...rest, r2KeyCount: r2Keys.length, hasStorage: r2Keys.length > 0, expired: isMemeArtifactExpired(artifact, now) };
}
