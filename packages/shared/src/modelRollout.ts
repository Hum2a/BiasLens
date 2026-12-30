import { z } from "zod";

/** A change to the model version on trial (PRJ-5715). */
export const ModelRolloutRequestSchema = z.object({
  stage: z.enum(["off", "shadow", "canary", "full"]),
  candidate: z.string().min(1).max(80).optional(),
  percent: z.number().int().min(1).max(100).optional(),
  reason: z.string().trim().min(5).max(300),
});
