import sourceRegistryJson from "../../../data/source-registry.seed.json";
import outletBiasJson from "../../../data/outlet-bias-seeds.json";
import { SourceRegistrySchema, type SourceRegistry } from "./schemas";

export const SOURCE_REGISTRY_SEED: SourceRegistry = SourceRegistrySchema.parse(sourceRegistryJson);

export interface OutletBiasSeed {
  id: string;
  name: string;
  seed: "left" | "center" | "right";
  score: number;
}

export const OUTLET_BIAS_SEEDS: OutletBiasSeed[] = (outletBiasJson as unknown as { outlets: OutletBiasSeed[] }).outlets;

const outletById = new Map(OUTLET_BIAS_SEEDS.map((o) => [o.id, o]));
const outletByName = new Map(OUTLET_BIAS_SEEDS.map((o) => [o.name.toLowerCase(), o]));

export function biasSeedFor(sourceId: string, sourceName?: string): { score: number; confidence: number; source: string } {
  const hit = outletById.get(sourceId) ?? (sourceName ? outletByName.get(sourceName.toLowerCase()) : undefined);
  if (!hit) return { score: 0, confidence: 0, source: "none" };
  return { score: hit.score, confidence: 0.25, source: "legacy-biaslens-table-2025" };
}

export const USER_AGENT = "BiasLensBot/1.0 (+https://biaslens.humza.website/bot)";
export const DEFAULT_EXCERPT_LIMIT = 280;
