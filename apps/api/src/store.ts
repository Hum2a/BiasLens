import type { Claim, Feedback, MemeBrief, Story, StoryCluster } from "@biaslens/shared";
import type { ApiKeyRecord } from "./auth";

export interface HandoffRecord {
  handoffId: string;
  briefId: string;
  storyId: string;
  clusterId: string;
  claimId: string | null;
  agent: string;
  preset: string;
  payload: MemeBrief;
  createdAt: string;
  expiresAt: string;
}

export interface IdempotencyRecord {
  key: string;
  scope: string;
  requestHash: string;
  responseStatus: number;
  responseBody: unknown;
  createdAt: string;
  expiresAt: string;
}

export interface Store {
  getStory(id: string): Promise<Story | undefined>;
  listStories(): Promise<Story[]>;
  getCluster(id: string): Promise<StoryCluster | undefined>;
  listClusters(): Promise<StoryCluster[]>;
  replaceDataset(stories: Story[], clusters: StoryCluster[]): Promise<void>;
  upsertStoriesAndClusters(stories: Story[], clusters: StoryCluster[]): Promise<void>;

  getClaim(claimId: string): Promise<Claim | undefined>;
  getActiveClaimForStory(storyId: string): Promise<Claim | undefined>;
  saveClaim(claim: Claim): Promise<void>;
  updateClaim(claim: Claim): Promise<void>;
  listClaimsByAgent(agent: string, includeInactive: boolean): Promise<Claim[]>;
  expireClaims(nowIso: string): Promise<void>;
  countActiveClaimsByAgent(agent: string): Promise<number>;

  addFeedback(feedback: Feedback): Promise<void>;
  listFeedback(storyId?: string): Promise<Feedback[]>;

  addHandoff(record: HandoffRecord): Promise<void>;
  getHandoff(handoffId: string): Promise<HandoffRecord | undefined>;

  getIdempotency(key: string): Promise<IdempotencyRecord | undefined>;
  setIdempotency(rec: IdempotencyRecord): Promise<void>;

  findApiKeyByPrefix(prefix: string): Promise<ApiKeyRecord | undefined>;
  saveApiKey(rec: ApiKeyRecord): Promise<void>;
  listApiKeys(): Promise<ApiKeyRecord[]>;
}

export class MemoryStore implements Store {
  private stories = new Map<string, Story>();
  private clusters = new Map<string, StoryCluster>();
  private claims = new Map<string, Claim>();
  private feedback: Feedback[] = [];
  private handoffs = new Map<string, HandoffRecord>();
  private idempotency = new Map<string, IdempotencyRecord>();
  private apiKeys = new Map<string, ApiKeyRecord>();

  constructor(init?: { stories?: Story[]; clusters?: StoryCluster[]; apiKeys?: ApiKeyRecord[] }) {
    if (init?.stories) for (const s of init.stories) this.stories.set(s.id, { ...s });
    if (init?.clusters) for (const c of init.clusters) this.clusters.set(c.id, { ...c });
    if (init?.apiKeys) for (const k of init.apiKeys) this.apiKeys.set(k.prefix, { ...k });
  }

  async replaceDataset(stories: Story[], clusters: StoryCluster[]) {
    this.stories.clear();
    this.clusters.clear();
    for (const s of stories) this.stories.set(s.id, { ...s });
    for (const c of clusters) this.clusters.set(c.id, { ...c });
  }

  async upsertStoriesAndClusters(stories: Story[], clusters: StoryCluster[]) {
    for (const s of stories) this.stories.set(s.id, { ...s });
    for (const c of clusters) this.clusters.set(c.id, { ...c });
  }

  async getStory(id: string) {
    const s = this.stories.get(id);
    return s ? { ...s } : undefined;
  }

  async listStories() {
    return [...this.stories.values()].map((s) => ({ ...s }));
  }

  async getCluster(id: string) {
    const c = this.clusters.get(id);
    return c ? { ...c } : undefined;
  }

  async listClusters() {
    return [...this.clusters.values()].map((c) => ({ ...c }));
  }

  async getClaim(claimId: string) {
    const c = this.claims.get(claimId);
    return c ? { ...c } : undefined;
  }

  async getActiveClaimForStory(storyId: string) {
    for (const c of this.claims.values()) {
      if (c.storyId === storyId && c.status === "active") return { ...c };
    }
    return undefined;
  }

  async saveClaim(claim: Claim) {
    for (const c of this.claims.values()) {
      if (c.storyId === claim.storyId && c.status === "active") throw new Error("CLAIM_CONFLICT");
    }
    this.claims.set(claim.claimId, { ...claim });
  }

  async updateClaim(claim: Claim) {
    this.claims.set(claim.claimId, { ...claim });
  }

  async listClaimsByAgent(agent: string, includeInactive: boolean) {
    return [...this.claims.values()]
      .filter((c) => c.agent === agent && (includeInactive || c.status === "active"))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((c) => ({ ...c }));
  }

  async expireClaims(nowIso: string) {
    for (const c of this.claims.values()) {
      if (c.status === "active" && c.expiresAt <= nowIso) {
        this.claims.set(c.claimId, { ...c, status: "expired" });
      }
    }
  }

  async countActiveClaimsByAgent(agent: string) {
    let n = 0;
    for (const c of this.claims.values()) if (c.agent === agent && c.status === "active") n++;
    return n;
  }

  async addFeedback(feedback: Feedback) {
    this.feedback.push({ ...feedback });
  }

  async listFeedback(storyId?: string) {
    return this.feedback.filter((f) => !storyId || f.storyId === storyId).map((f) => ({ ...f }));
  }

  async addHandoff(record: HandoffRecord) {
    this.handoffs.set(record.handoffId, { ...record });
  }

  async getHandoff(handoffId: string) {
    const h = this.handoffs.get(handoffId);
    return h ? { ...h } : undefined;
  }

  async getIdempotency(key: string) {
    const r = this.idempotency.get(key);
    return r ? { ...r } : undefined;
  }

  async setIdempotency(rec: IdempotencyRecord) {
    this.idempotency.set(rec.key, { ...rec });
  }

  async findApiKeyByPrefix(prefix: string) {
    const k = this.apiKeys.get(prefix);
    return k ? { ...k } : undefined;
  }

  async saveApiKey(rec: ApiKeyRecord) {
    this.apiKeys.set(rec.prefix, { ...rec });
  }

  async listApiKeys() {
    return [...this.apiKeys.values()].map((k) => ({ ...k }));
  }
}
