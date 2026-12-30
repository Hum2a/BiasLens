import {
  SOURCE_REGISTRY_SEED,
  SourceRegistrySchema,
  termsRefusal,
  type Feed,
  type Publisher,
  type SourceRegistry,
} from "@biaslens/shared";

export class RegistryValidationError extends Error {
  errors: string[];
  constructor(errors: string[]) {
    super(`Invalid source registry: ${errors.length} error(s)`);
    this.name = "RegistryValidationError";
    this.errors = errors;
  }
}

export function loadRegistry(json: unknown = SOURCE_REGISTRY_SEED): SourceRegistry {
  return SourceRegistrySchema.parse(json);
}

export function validateRegistry(registry: SourceRegistry, now: Date = new Date()): { ok: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const publisherIds = new Set<string>();
  for (const p of registry.publishers) {
    if (publisherIds.has(p.id)) errors.push(`duplicate publisher id ${p.id}`);
    publisherIds.add(p.id);
  }
  const feedIds = new Set<string>();
  for (const f of registry.feeds) {
    if (feedIds.has(f.id)) errors.push(`duplicate feed id ${f.id}`);
    feedIds.add(f.id);
    if (!publisherIds.has(f.sourceId)) errors.push(`feed ${f.id} references unknown publisher ${f.sourceId}`);
    if (f.excerptLimit > 280) errors.push(`feed ${f.id} excerptLimit ${f.excerptLimit} exceeds 280`);
    if (!f.enabled) {
      if (f.licenceExpiresAt) {
        const exp = Date.parse(f.licenceExpiresAt);
        if (Number.isFinite(exp) && exp <= now.getTime()) warnings.push(`disabled feed ${f.id} licence expired at ${f.licenceExpiresAt}; keep disabled and review stored items`);
      }
      continue;
    }
    if (f.licenceStatus === "unknown") errors.push(`enabled feed ${f.id} has unknown licence`);
    if (f.licenceStatus === "metadata_only" || f.licenceStatus === "licensed_wire") errors.push(`enabled feed ${f.id} has metadata-only/licensed_wire licence`);
    if (f.licenceStatus === "terms_forbid") errors.push(`enabled feed ${f.id} is ruled out by the publisher's terms; get written permission first`);
    const refusal = termsRefusal(URL.canParse(f.url) ? new URL(f.url).hostname : "");
    if (refusal) errors.push(`enabled feed ${f.id} belongs to ${refusal.name}, whose terms rule it out (${refusal.tosUrl})`);
    if (f.paywall) errors.push(`enabled feed ${f.id} is paywalled; must be disabled or metadata-only`);
    if (!f.tosUrl || !f.tosCheckedAt) errors.push(`enabled feed ${f.id} missing ToS check record`);
    if (!f.robotsStatus || f.robotsStatus === "pending") errors.push(`enabled feed ${f.id} robots status not checked`);
    if (f.kind === "json") errors.push(`enabled feed ${f.id} uses unimplemented json kind`);
    if (f.tosCheckedAt) {
      const t = Date.parse(f.tosCheckedAt);
      if (Number.isFinite(t) && (now.getTime() - t) / 86400_000 > 365) warnings.push(`feed ${f.id} ToS check older than 1 year`);
    }
    if (f.licenceExpiresAt) {
      const exp = Date.parse(f.licenceExpiresAt);
      if (Number.isFinite(exp)) {
        const daysLeft = (exp - now.getTime()) / 86400_000;
        if (daysLeft <= 0) errors.push(`enabled feed ${f.id} licence expired at ${f.licenceExpiresAt}; polling must stop`);
        else if (daysLeft <= 14) warnings.push(`feed ${f.id} licence expires within 14 days (${f.licenceExpiresAt})`);
      }
    }
    if (f.imageRights !== "none") warnings.push(`feed ${f.id} has imageRights=${f.imageRights}; ensure licence record exists`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function findPublisher(registry: SourceRegistry, sourceId: string): Publisher | undefined {
  return registry.publishers.find((p) => p.id === sourceId);
}

export function findFeed(registry: SourceRegistry, feedId: string): Feed | undefined {
  return registry.feeds.find((f) => f.id === feedId);
}

export function enabledFeeds(registry: SourceRegistry): Feed[] {
  return registry.feeds.filter((f) => f.enabled);
}

export interface SourceMaps {
  sourceNameBySource: Record<string, string>;
  trustTierBySource: Record<string, number>;
  ownershipTypeBySource: Record<string, string>;
}

export function buildSourceMaps(registry: SourceRegistry): SourceMaps {
  const sourceNameBySource: Record<string, string> = {};
  const trustTierBySource: Record<string, number> = {};
  const ownershipTypeBySource: Record<string, string> = {};
  for (const p of registry.publishers) {
    sourceNameBySource[p.id] = p.name;
    trustTierBySource[p.id] = p.trustTier;
    ownershipTypeBySource[p.id] = p.ownershipType;
  }
  return { sourceNameBySource, trustTierBySource, ownershipTypeBySource };
}
