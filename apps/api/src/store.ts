import { picturesOf, type PictureFirstSeen, type LeadCandidate, type SearchGroup } from "@biaslens/core";
import type {
  Claim,
  Feedback,
  MemeBrief,
  Story,
  StoryCluster,
  WebhookDeliveryRecord,
  WebhookEventRecord,
  WebhookSubscription,
  SharedQueueRecord,
  SharedQueueEvent,
  AgentProfile,
  CorrectionRecord,
  ClusterMergeRecord,
  CannotLinkRecord,
  LabelOverrideRecord,
  RawArchiveRecord,
  AgentCostEvent,
  AgentJobKillRecord,
  IncidentRecord,
  IncidentUpdateRecord,
  ReputationReset,
  SourceQuarantineRecord,
  ContentReportRecord, ReviewDecisionRecord, SourceSuggestionRecord, AgentTask, AgentStrike, StoredPerformance, WeightProposal,
  OutletAppealRecord,
  MemeFingerprintRecord,
  CaptionVersion,
  DeadLetterRecord,
  DsarRequest,
  ApiKeyUsageRecord,
  MemeArtifact,
  MemeJob,
  MemeOutcome,
  ClaimReviewRecord,
  ClusterVersionSnapshot,
  UpdateEvent,
  AiCostEvent,
  SourceRegistryRevisionRecord,
  SourceRegistryRevisionSummary,
  SourceRegistryRevisionFilter,
} from "@biaslens/shared";
import { isActiveTask, strikeEndsAt, summariseRegistryRevision, type StoryVersion } from "@biaslens/shared";

export interface AuditEventRecord {
  ts: string;
  actor: string;
  actorProfile?: AgentProfile | null;
  action: string;
  targetType: string;
  targetId: string;
  meta: Record<string, unknown>;
  /** End-to-end request correlation id (PRJ-5856). */
  requestId?: string | null;
}
import type { FeedFetchResult, FeedSyncState } from "@biaslens/ingestion";
import type { AdminMfaRecord } from "./admin-mfa";
import type { ApiKeyRecord } from "./auth";
import type { RankingRun, RankingSnapshot } from "./ranking-snapshot";
import type { IngestionRunSummary } from "./ingest";

export interface ActivityStoryRow {
  /** The cluster or story id that was asked for. */
  ref: string;
  clusterId: string;
  storyId: string;
  headline: string;
  url: string;
  sourceId: string;
  confidence: number;
}

export interface HandoffRecord {
  handoffId: string;
  briefId: string;
  storyId: string;
  clusterId: string;
  claimId: string | null;
  agent: string;
  preset: string;
  payload: MemeBrief;
  targetSlot?: string | null;
  /** Current/final caption and immutable version history (PRJ-5886). */
  caption?: string | null;
  captionVersion?: number;
  captionHistory?: CaptionVersion[];
  /** Selected caption A/B variant attribution (PRJ-5897). */
  captionVariantId?: string | null;
  captionStyle?: string | null;
  createdAt: string;
  expiresAt: string;
  /** X-Request-Id of the call that created this handoff (PRJ-5856). */
  requestId?: string | null;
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

/** One update of the published stories (PRJ-6082). */
export interface EditionRecord {
  editionId: string;
  createdAt: string;
  stories: number;
  clusters: number;
  rolledBackAt: string | null;
  rolledBackBy: string | null;
}

export interface RankingStore {
  /** Changes with every write to stories, groups or their links. */
  readVersion(): Promise<string>;
  get(preset: string, stateKey: string, sinceIso: string): Promise<RankingSnapshot | null>;
  /** Saves all of them or none. */
  save(snapshots: RankingSnapshot[]): Promise<void>;
  /** Newest first. */
  runs(limit: number): Promise<RankingRun[]>;
}

/**
 * Without a filter, a list holds the live window: the last few days, which is all the feed, ranking and search need.
 * Loading everything kept for 30 days would not fit in a Worker's memory (docs/ops/LIVE_WINDOW.md).
 */
export interface StoryFilter {
  /** These stories, of any age. */
  ids?: string[];
  /** Every kept story from one outlet. */
  sourceId?: string;
  /** Kept stories set aside as copies of these. */
  copiesOf?: string[];
  /** Kept stories from these outlets published since a time. */
  from?: { sourceIds: string[]; since: string };
  /** Stories published since a time whose headline has any of these words. */
  headlineHas?: { words: string[]; since: string };
  /** Every kept story and group, but only their ids, links, dates and lifecycle. The rest of each record is blank. */
  outline?: boolean;
}

/** One story group as a search reads it. `letters` is its text from `searchLetters`. */
export interface SearchText {
  group: SearchGroup & Pick<StoryCluster, "representativeArticleId" | "lastSeenAt" | "lifecycle">;
  members: (LeadCandidate & Pick<Story, "clusterId">)[];
  /** How many stories the group lists, counting any that are hidden or belong to another group. */
  listed: number;
  letters: string;
}

export interface Store {
  /** Days of stories the unfiltered lists cover. Unset means everything kept. */
  liveDays?: number;
  /** Groups of any age whose text matches: every word ("all") or some ("any"). Null when there is no index to ask. */
  findClusterIds?(text: string, mode: "all" | "any"): Promise<string[] | null>;
  /** Size of the whole database, where the store can tell. */
  storageBytes?(): Promise<number | null>;
  getStory(id: string): Promise<Story | undefined>;
  listStories(filter?: StoryFilter): Promise<Story[]>;
  /** The text of every current story group, for finding matches without unpacking every story's scores. */
  searchText?(): Promise<SearchText[]>;
  /** Current groups by id, with all their stories. */
  listLiveGroups?(ids: Set<string>): Promise<{ clusters: StoryCluster[]; stories: Story[] }>;
  deleteStory(id: string): Promise<void>;
  getCluster(id: string): Promise<StoryCluster | undefined>;
  listClusters(filter?: Omit<StoryFilter, "sourceId">): Promise<StoryCluster[]>;
  /** Most recent cluster still listing a story; used when the story's own clusterId has no cluster row. */
  findClusterForStory(storyId: string): Promise<StoryCluster | undefined>;
  replaceDataset(stories: Story[], clusters: StoryCluster[]): Promise<void>;
  upsertStoriesAndClusters(stories: Story[], clusters: StoryCluster[]): Promise<void>;
  /** Stories by id in the order asked for, whatever their state. Ids with no story are left out. */
  getStories(ids: string[]): Promise<Story[]>;
  /** Headlines and excerpts an outlet has since replaced, oldest first (PRJ-5625). */
  listStoryVersions(storyIds: string[]): Promise<StoryVersion[]>;
  /**
   * The live window with only headlines, excerpts, dates, outlets, topics and links. Scores and the rest are blank. Use it to
   * search or compare wording: the full lists are many times larger.
   */
  listLiveHeadlines(): Promise<{ stories: Story[]; clusters: StoryCluster[] }>;
  /** The first story seen with each of these pictures (PRJ-5665). */
  listPicturesFirstSeen(fingerprints: string[]): Promise<PictureFirstSeen[]>;
  /** Recent updates that can be undone, newest first (PRJ-6082). Only the D1 store keeps them. */
  listEditions?(): Promise<EditionRecord[]>;
  rollbackEditions?(editionIds: string[], by: string, atIso: string): Promise<void>;
  /** Saved rankings (PRJ-6081). A store without them ranks on every request. */
  rankings?: RankingStore;

  getClaim(claimId: string): Promise<Claim | undefined>;
  /** With a cluster id, also finds a claim on another story about the same event. The story's own claim comes first. */
  getActiveClaimForStory(storyId: string, clusterId?: string | null): Promise<Claim | undefined>;
  /** Active claims, plus those created since `sinceIso` that were turned into a meme. */
  listCoveringClaims(sinceIso: string): Promise<Claim[]>;
  /** Moves active claims with their stories when stories change group. */
  moveActiveClaims(storyIds: string[], clusterId: string): Promise<void>;
  saveClaim(claim: Claim): Promise<void>;
  updateClaim(claim: Claim): Promise<void>;
  listClaimsByAgent(agent: string, includeInactive: boolean): Promise<Claim[]>;
  listActiveClaims(): Promise<Claim[]>;
  /** All claims (bounded) for abuse, reputation and weekly digest aggregation. */
  listAllClaims(): Promise<Claim[]>;
  expireClaims(nowIso: string): Promise<void>;
  countActiveClaimsByAgent(agent: string): Promise<number>;

  addFeedback(feedback: Feedback): Promise<void>;
  listFeedback(storyId?: string): Promise<Feedback[]>;

  // Subscriptions, events and webhook deliveries (PRJ-5906..5913)
  saveSubscription(sub: WebhookSubscription): Promise<void>;
  getSubscription(subId: string): Promise<WebhookSubscription | undefined>;
  listSubscriptions(agent?: string): Promise<WebhookSubscription[]>;
  updateSubscription(sub: WebhookSubscription): Promise<void>;
  deleteSubscription(subId: string): Promise<void>;
  addEvent(ev: WebhookEventRecord): Promise<void>;
  getEvent(eventId: string): Promise<WebhookEventRecord | undefined>;
  listEvents(opts: { agent?: string | null; sinceCreatedAt?: string; sinceEventId?: string; limit?: number }): Promise<WebhookEventRecord[]>;
  addDelivery(d: WebhookDeliveryRecord): Promise<void>;
  getDelivery(deliveryId: string): Promise<WebhookDeliveryRecord | undefined>;
  updateDelivery(d: WebhookDeliveryRecord): Promise<void>;
  listDeliveries(subscriptionId: string, limit?: number): Promise<WebhookDeliveryRecord[]>;
  listPendingDeliveries(nowIso: string, limit?: number): Promise<WebhookDeliveryRecord[]>;
  hasBreakingAlert(subscriptionId: string, clusterId: string): Promise<boolean>;
  recordBreakingAlert(subscriptionId: string, clusterId: string, alertedAt: string): Promise<void>;

  // Shared queues (PRJ-5996)
  saveSharedQueue(rec: SharedQueueRecord): Promise<void>;
  getSharedQueue(shareId: string): Promise<SharedQueueRecord | undefined>;
  getSharedQueueByToken(token: string): Promise<SharedQueueRecord | undefined>;
  listSharedQueues(ownerAgent: string): Promise<SharedQueueRecord[]>;
  updateSharedQueue(rec: SharedQueueRecord): Promise<void>;
  addSharedQueueEvent(ev: SharedQueueEvent): Promise<void>;
  listSharedQueueEvents(shareId: string, limit?: number): Promise<SharedQueueEvent[]>;

  /** Settings changed at runtime, such as kill switches. They must outlive the request that set them. */
  getRuntimeSetting(key: string): Promise<unknown>;
  saveRuntimeSetting(key: string, value: unknown, updatedBy: string, atIso: string): Promise<void>;

  // Internal audit trail (PRJ-5867)
  addAuditEvent(ev: AuditEventRecord): Promise<void>;
  listAuditEvents(limit?: number, filter?: { requestId?: string; action?: string; targetId?: string }): Promise<AuditEventRecord[]>;
  /** Latest events for the given actions, newest first (PRJ-5999). */
  listAuditEventsByActions(actions: string[], limit: number): Promise<AuditEventRecord[]>;
  /** Look up stories by cluster or story id in one go. Hidden and removed stories are left out (PRJ-5999). */
  findActivityStories(refs: string[]): Promise<ActivityStoryRow[]>;
  /** Delete audit events older than the cutoff (retention policy, PRJ-5856). */
  pruneAuditEvents?(cutoffIso: string): Promise<number>;

  // Reputation resets (PRJ-5901)
  saveReputationReset(rec: ReputationReset): Promise<void>;
  getReputationReset(agent: string): Promise<ReputationReset | undefined>;
  listReputationResets(): Promise<ReputationReset[]>;

  // Source feed quarantine (PRJ-6213)
  saveSourceQuarantine(rec: SourceQuarantineRecord): Promise<void>;
  getSourceQuarantine(sourceId: string): Promise<SourceQuarantineRecord | undefined>;
  listSourceQuarantines(activeOnly?: boolean): Promise<SourceQuarantineRecord[]>;

  // Review inbox decisions (PRJ-6001). Saving returns false when the call was already decided.
  saveReviewDecision(rec: ReviewDecisionRecord): Promise<boolean>;
  updateReviewDecision(rec: ReviewDecisionRecord): Promise<void>;
  listReviewDecisions(): Promise<ReviewDecisionRecord[]>;
  deleteReviewDecision(decisionId: string): Promise<void>;
  // Reader reports (PRJ-6183)
  saveSourceSuggestion(rec: SourceSuggestionRecord): Promise<void>;
  getSourceSuggestion(domain: string): Promise<SourceSuggestionRecord | undefined>;
  /** Newest change first. */
  listSourceSuggestions(): Promise<SourceSuggestionRecord[]>;
  countSourceSuggestions(since: string): Promise<number>;

  // Agent tasks (PRJ-6004)
  /** Saves revision n only over revision n - 1. False means someone changed the task first. */
  /** Adds measurements not stored yet and returns how many were new (PRJ-5829). */
  addPerformance(rows: StoredPerformance[]): Promise<number>;
  /** The latest measurements, newest first. */
  listPerformance(limit: number): Promise<StoredPerformance[]>;
  /** False when the same proposal is already there. */
  addWeightProposal(rec: WeightProposal): Promise<boolean>;
  getWeightProposal(proposalId: string): Promise<WeightProposal | undefined>;
  listWeightProposals(): Promise<WeightProposal[]>;
  /** False when someone has already decided it. */
  decideWeightProposal(rec: WeightProposal): Promise<boolean>;
  saveAgentStrike(rec: AgentStrike): Promise<void>;
  getAgentStrike(strikeId: string): Promise<AgentStrike | undefined>;
  /** Strikes given since then, newest first. */
  listAgentStrikes(since: string): Promise<AgentStrike[]>;
  saveAgentTask(rec: AgentTask): Promise<boolean>;
  getAgentTask(taskId: string): Promise<AgentTask | undefined>;
  /** Every unfinished task, and those changed since the given time. */
  listAgentTasks(since: string): Promise<AgentTask[]>;
  saveContentReport(rec: ContentReportRecord): Promise<void>;
  getContentReport(reportId: string): Promise<ContentReportRecord | undefined>;
  listContentReports(since: string): Promise<ContentReportRecord[]>;
  countContentReports(since: string): Promise<number>;
  pruneContentReports(before: string): Promise<void>;

  // Outlet correction / label appeals (PRJ-6192)
  saveOutletAppeal(rec: OutletAppealRecord): Promise<void>;
  getOutletAppeal(appealId: string): Promise<OutletAppealRecord | undefined>;
  listOutletAppeals(): Promise<OutletAppealRecord[]>;

  // Meme fingerprint dedupe + cooldown history (PRJ-5872, PRJ-5873)
  saveMemeFingerprint(rec: MemeFingerprintRecord): Promise<void>;
  listMemeFingerprints(opts?: { agent?: string; since?: string }): Promise<MemeFingerprintRecord[]>;
  deleteMemeFingerprint(handoffId: string): Promise<void>;

  // Ingestion dead-letter queue (PRJ-5604)
  saveDeadLetter(rec: DeadLetterRecord): Promise<void>;
  getDeadLetter(dlqId: string): Promise<DeadLetterRecord | undefined>;
  updateDeadLetter(rec: DeadLetterRecord): Promise<void>;
  listDeadLetters(opts?: { status?: string; feedId?: string; limit?: number }): Promise<DeadLetterRecord[]>;

  // Privacy DSAR export/erasure flow (PRJ-6173)
  saveDsarRequest(rec: DsarRequest): Promise<void>;
  getDsarRequest(dsarId: string): Promise<DsarRequest | undefined>;
  updateDsarRequest(rec: DsarRequest): Promise<void>;
  listDsarRequests(opts?: { subjectId?: string; status?: string; limit?: number }): Promise<DsarRequest[]>;
  eraseAgentData(agent: string, nowIso: string): Promise<Record<string, number>>;

  // Meme jobs & artifacts with lineage/metadata (PRJ-6059)
  saveMemeJob(rec: MemeJob): Promise<void>;
  getMemeJob(jobId: string): Promise<MemeJob | undefined>;
  listMemeJobs(opts?: { storyId?: string; clusterId?: string; status?: string; limit?: number }): Promise<MemeJob[]>;
  saveMemeArtifact(rec: MemeArtifact): Promise<void>;
  getMemeArtifact(artifactId: string): Promise<MemeArtifact | undefined>;
  listMemeArtifacts(opts?: { storyId?: string; clusterId?: string; status?: string; limit?: number }): Promise<MemeArtifact[]>;

  // Meme outcome feedback loop (PRJ-5973)
  saveMemeOutcome(rec: MemeOutcome): Promise<void>;
  getMemeOutcome(outcomeId: string): Promise<MemeOutcome | undefined>;
  listMemeOutcomes(opts?: { storyId?: string; clusterId?: string; agent?: string; state?: string; limit?: number }): Promise<MemeOutcome[]>;

  // Fact-check ClaimReview storage (PRJ-5661)
  saveClaimReview(rec: ClaimReviewRecord): Promise<void>;
  getClaimReview(recordId: string): Promise<ClaimReviewRecord | undefined>;
  listClaimReviews(opts?: { reviewId?: string; sourceId?: string; limit?: number }): Promise<ClaimReviewRecord[]>;

  // Story timeline snapshots and cursor updates feed (PRJ-5700..5705)
  saveClusterVersion(snapshot: ClusterVersionSnapshot): Promise<void>;
  getClusterVersion(clusterId: string, version: number): Promise<ClusterVersionSnapshot | undefined>;
  listClusterVersions(clusterId: string, opts?: { limit?: number }): Promise<ClusterVersionSnapshot[]>;
  saveUpdateEvent(event: UpdateEvent): Promise<void>;
  getUpdateEvent(eventId: string): Promise<UpdateEvent | undefined>;
  listUpdateEvents(opts?: { clusterId?: string; limit?: number }): Promise<UpdateEvent[]>;

  // AI cost accounting events (PRJ-5712)
  saveAiCostEvent(event: AiCostEvent): Promise<void>;
  listAiCostEvents(opts?: { day?: string; storyId?: string; clusterId?: string; limit?: number }): Promise<AiCostEvent[]>;

  // Publisher corrections / retractions (PRJ-5980)
  saveCorrection(rec: CorrectionRecord): Promise<void>;
  listCorrections(filter?: { sourceId?: string; clusterId?: string; storyId?: string; type?: string; severity?: string; since?: string; limit?: number }): Promise<CorrectionRecord[]>;

  addHandoff(record: HandoffRecord): Promise<void>;
  getHandoff(handoffId: string): Promise<HandoffRecord | undefined>;
  updateHandoffCaption(
    handoffId: string,
    patch: {
      caption: string;
      captionVersion: number;
      captionHistory: CaptionVersion[];
      payload?: MemeBrief;
      variantId?: string | null;
      style?: string | null;
    },
  ): Promise<void>;

  getIdempotency(key: string): Promise<IdempotencyRecord | undefined>;
  setIdempotency(rec: IdempotencyRecord): Promise<void>;

  findApiKeyByPrefix(prefix: string): Promise<ApiKeyRecord | undefined>;
  saveApiKey(rec: ApiKeyRecord): Promise<void>;
  listApiKeys(): Promise<ApiKeyRecord[]>;
  getAdminMfa(keyId: string): Promise<AdminMfaRecord | undefined>;
  listAdminMfa(): Promise<AdminMfaRecord[]>;
  saveAdminMfa(rec: AdminMfaRecord): Promise<void>;
  /** Marks a code as used and confirms the setup. False when that code was already used. */
  useAdminMfaStep(keyId: string, step: number, atIso: string): Promise<boolean>;
  deleteAdminMfa(keyId: string): Promise<boolean>;
  /** Per-key daily usage ledger (PRJ-6058). */
  recordKeyUsage?(keyId: string, agent: string, atIso: string, isWrite: boolean): Promise<void>;
  listKeyUsage?(opts?: { keyId?: string; agent?: string; fromDay?: string; toDay?: string; limit?: number }): Promise<ApiKeyUsageRecord[]>;

  // Optional ingestion persistence hooks (D1Store + MemoryStore implement these)
  getFeedStates?(): Promise<Record<string, FeedSyncState>>;
  saveFeedResult?(feedId: string, result: FeedFetchResult): Promise<void>;
  markFeedAutoDisabled?(feedId: string, at: string, reason: string): Promise<void>;
  clearFeedAutoDisabled?(feedId: string): Promise<void>;
  saveIngestionRun?(run: IngestionRunSummary): Promise<void>;
  listIngestionRuns?(): Promise<IngestionRunSummary[]>;
  countActiveClaims?(): Promise<number>;
  setClusterLifecycle?(clusterId: string, lifecycle: StoryCluster["lifecycle"]): Promise<void>;
  setClusterSummary?(
    clusterId: string,
    patch: {
      summary: string;
      summaryAsOf: string;
      summaryVersion: string;
      summaryMaterialHash: string;
      summaryStale: false;
      summaryStaleSince: null;
    },
  ): Promise<void>;
  setClusterBullets?(
    clusterId: string,
    patch: {
      bullets: NonNullable<StoryCluster["bullets"]>;
      bulletsAsOf: string;
      bulletsVersion: string;
      bulletsMaterialHash: string;
      bulletsStale: false;
      bulletsStaleSince: null;
    },
  ): Promise<void>;
  getDailyUsage?(agent: string, day: string, metric: string): Promise<number>;
  incrementDailyUsage?(agent: string, day: string, metric: string): Promise<number>;
  // Reversible cluster merges + cannot-links (PRJ-5622)
  saveClusterMerge?(record: ClusterMergeRecord): Promise<void>;
  updateClusterMerge?(mergeId: string, patch: Partial<ClusterMergeRecord>): Promise<void>;
  getClusterMerge?(mergeId: string): Promise<ClusterMergeRecord | undefined>;
  listClusterMerges?(): Promise<ClusterMergeRecord[]>;
  saveCannotLink?(record: CannotLinkRecord): Promise<void>;
  listCannotLinks?(): Promise<CannotLinkRecord[]>;
  // Editorial label overrides (PRJ-5720)
  saveLabelOverride?(record: LabelOverrideRecord): Promise<void>;
  updateLabelOverride?(overrideId: string, patch: Partial<LabelOverrideRecord>): Promise<void>;
  listLabelOverrides?(): Promise<LabelOverrideRecord[]>;

  // Raw payload archive metadata (PRJ-6089)
  saveRawArchive(rec: RawArchiveRecord): Promise<void>;
  getRawArchive(contentHash: string): Promise<RawArchiveRecord | undefined>;
  listRawArchive(): Promise<RawArchiveRecord[]>;
  deleteRawArchive(contentHash: string): Promise<void>;
  linkRawArchive(contentHash: string, articleId: string): Promise<void>;
  listRawArchiveLinks(contentHash?: string): Promise<{ contentHash: string; articleId: string }[]>;
  /** Stories last built from these feed copies, removed ones included (PRJ-6083). */
  listStoriesFromArchive(hashes: string[]): Promise<Story[]>;
  /** Save rebuilt article details on stories that are still live and still come from the same copy. Returns how many changed. */
  applyReplay(stories: Story[]): Promise<number>;

  // Agent cost analytics + runaway-job kill switch (PRJ-6210)
  addCostEvent(ev: AgentCostEvent): Promise<void>;
  listCostEvents(opts?: { day?: string; agent?: string; jobId?: string }): Promise<AgentCostEvent[]>;
  saveJobKill(rec: AgentJobKillRecord): Promise<void>;
  listJobKills(): Promise<AgentJobKillRecord[]>;

  // Incidents / status page (PRJ-6217)
  saveIncident(rec: IncidentRecord): Promise<void>;
  getIncident(incidentId: string): Promise<IncidentRecord | undefined>;
  listIncidents(): Promise<IncidentRecord[]>;
  addIncidentUpdate(rec: IncidentUpdateRecord): Promise<void>;
  updateIncidentUpdate(updateId: string, patch: Partial<IncidentUpdateRecord>): Promise<void>;
  listIncidentUpdates(incidentId?: string): Promise<IncidentUpdateRecord[]>;

  // Source registry admin CRUD revisions (PRJ-5487)
  getLatestSourceRegistryRevision(): Promise<SourceRegistryRevisionRecord | undefined>;
  getSourceRegistryRevision(revision: number): Promise<SourceRegistryRevisionRecord | undefined>;
  listSourceRegistryRevisions(filter?: SourceRegistryRevisionFilter): Promise<SourceRegistryRevisionSummary[]>;
  /** Must reject a revision number that already exists, so concurrent edits cannot overwrite each other. */
  saveSourceRegistryRevision(rec: SourceRegistryRevisionRecord): Promise<void>;
}

export class MemoryStore implements Store {
  private stories = new Map<string, Story>();
  private clusters = new Map<string, StoryCluster>();
  private claims = new Map<string, Claim>();
  private feedback: Feedback[] = [];
  private handoffs = new Map<string, HandoffRecord>();
  private idempotency = new Map<string, IdempotencyRecord>();
  private apiKeys = new Map<string, ApiKeyRecord>();
  private keyUsage = new Map<string, ApiKeyUsageRecord>();
  private feedStates = new Map<string, FeedSyncState>();
  private ingestionRuns: IngestionRunSummary[] = [];
  private dailyUsage = new Map<string, number>();
  private subscriptions = new Map<string, WebhookSubscription>();
  private events: WebhookEventRecord[] = [];
  private deliveries = new Map<string, WebhookDeliveryRecord>();
  private breakingAlerts = new Map<string, string>();
  private sharedQueues = new Map<string, SharedQueueRecord>();
  private sharedQueueEvents: SharedQueueEvent[] = [];
  private auditEvents: AuditEventRecord[] = [];
  private corrections: CorrectionRecord[] = [];
  private clusterMerges = new Map<string, ClusterMergeRecord>();
  private cannotLinks = new Map<string, CannotLinkRecord>();
  private labelOverrides = new Map<string, LabelOverrideRecord>();
  private rawArchive = new Map<string, RawArchiveRecord>();
  private rawArchiveLinks: { contentHash: string; articleId: string }[] = [];
  private costEvents: AgentCostEvent[] = [];
  private jobKills = new Map<string, AgentJobKillRecord>();
  private incidents = new Map<string, IncidentRecord>();
  private incidentUpdates = new Map<string, IncidentUpdateRecord>();
  private reputationResets = new Map<string, ReputationReset>();
  private sourceQuarantines = new Map<string, SourceQuarantineRecord>();
  private reviewDecisions = new Map<string, ReviewDecisionRecord>();
  private sourceSuggestions = new Map<string, SourceSuggestionRecord>();
  private agentTasks = new Map<string, AgentTask>();
  private contentReports = new Map<string, ContentReportRecord>();
  private outletAppeals = new Map<string, OutletAppealRecord>();
  private memeFingerprints: MemeFingerprintRecord[] = [];
  private deadLetters = new Map<string, DeadLetterRecord>();
  private dsarRequests = new Map<string, DsarRequest>();
  private memeJobs = new Map<string, MemeJob>();
  private memeArtifacts = new Map<string, MemeArtifact>();
  private memeOutcomes = new Map<string, MemeOutcome>();
  private clusterVersions = new Map<string, ClusterVersionSnapshot>();
  private updateEvents = new Map<string, UpdateEvent>();
  private aiCostEvents = new Map<string, AiCostEvent>();
  private sourceRegistryRevisions = new Map<number, SourceRegistryRevisionRecord>();
  private claimReviews = new Map<string, ClaimReviewRecord>();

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

  async getStories(ids: string[]) {
    return (await Promise.all(ids.map((id) => this.getStory(id)))).filter((s): s is Story => s !== undefined);
  }

  async listLiveHeadlines() {
    return { stories: await this.listStories(), clusters: await this.listClusters() };
  }

  private pictures = new Map<string, PictureFirstSeen>();

  async listPicturesFirstSeen(fingerprints: string[]) {
    return fingerprints.flatMap((f) => this.pictures.get(f) ?? []);
  }

  private storyVersions: StoryVersion[] = [];

  async listStoryVersions(storyIds: string[]) {
    const ids = new Set(storyIds);
    return this.storyVersions.filter((v) => ids.has(v.storyId)).map((v) => ({ ...v }));
  }

  async upsertStoriesAndClusters(stories: Story[], clusters: StoryCluster[]) {
    for (const p of picturesOf(stories)) if (!this.pictures.has(p.fingerprint)) this.pictures.set(p.fingerprint, p);
    for (const s of stories) {
      const old = this.stories.get(s.id);
      if (s.lifecycle === "takedown") this.storyVersions = this.storyVersions.filter((v) => v.storyId !== s.id);
      else if (old && (old.title !== s.title || (old.excerpt ?? null) !== (s.excerpt ?? null))) this.storyVersions.push({ storyId: s.id, title: old.title, excerpt: old.excerpt ?? null, replacedAt: s.fetchedAt });
      this.stories.set(s.id, { ...s });
    }
    for (const c of clusters) {
      const existing = this.clusters.get(c.id);
      if (
        existing?.summaryMaterialHash &&
        c.summaryMaterialHash &&
        existing.summaryMaterialHash !== c.summaryMaterialHash
      ) {
        // Material update (new member/headline/representative): keep the old summary but mark it stale immediately (PRJ-5649).
        const staleSince = existing.summaryStale ? (existing.summaryStaleSince ?? new Date().toISOString()) : new Date().toISOString();
        this.clusters.set(c.id, {
          ...c,
          summary: existing.summary,
          summaryAsOf: existing.summaryAsOf,
          summaryVersion: existing.summaryVersion,
          summaryMaterialHash: existing.summaryMaterialHash,
          summaryStale: true,
          summaryStaleSince: staleSince,
        });
      } else {
        this.clusters.set(c.id, { ...c });
      }
      // Bullets invalidation mirrors summary staleness (PRJ-5644).
      const nowStored = this.clusters.get(c.id)!;
      const prevBulletsHash = existing?.bulletsMaterialHash;
      if (prevBulletsHash && c.bulletsMaterialHash && prevBulletsHash !== c.bulletsMaterialHash) {
        const staleSince = existing?.bulletsStale
          ? (existing.bulletsStaleSince ?? new Date().toISOString())
          : new Date().toISOString();
        this.clusters.set(c.id, {
          ...nowStored,
          bullets: existing?.bullets,
          bulletsAsOf: existing?.bulletsAsOf,
          bulletsVersion: existing?.bulletsVersion,
          bulletsMaterialHash: prevBulletsHash,
          bulletsStale: true,
          bulletsStaleSince: staleSince,
        });
      }
    }
  }

  async getStory(id: string) {
    const s = this.stories.get(id);
    return s ? { ...s } : undefined;
  }

  async deleteStory(id: string): Promise<void> {
    this.stories.delete(id);
    this.storyVersions = this.storyVersions.filter((v) => v.storyId !== id);
  }

  async listStories(filter: StoryFilter = {}) {
    const ids = filter.ids && new Set(filter.ids);
    const { copiesOf, from, headlineHas: has } = filter;
    return [...this.stories.values()]
      .filter((s) => (!ids || ids.has(s.id)) && (!filter.sourceId || s.sourceId === filter.sourceId) && (!copiesOf || (!!s.duplicateOf && copiesOf.includes(s.duplicateOf))) && (!has || ((s.publishedAt ?? s.fetchedAt) >= has.since && has.words.some((w) => s.title.toLowerCase().includes(w.toLowerCase())))) && (!from || (from.sourceIds.includes(s.sourceId) && (s.publishedAt ?? s.fetchedAt) >= from.since)))
      .map((s) => ({ ...s }));
  }

  async getCluster(id: string) {
    const c = this.clusters.get(id);
    return c ? { ...c } : undefined;
  }

  async listClusters(filter: Omit<StoryFilter, "sourceId"> = {}) {
    const ids = filter.ids && new Set(filter.ids);
    return [...this.clusters.values()].filter((c) => !ids || ids.has(c.id)).map((c) => ({ ...c }));
  }

  async findClusterForStory(storyId: string) {
    const [c] = [...this.clusters.values()]
      .filter((x) => x.articleIds.includes(storyId))
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || a.id.localeCompare(b.id));
    return c ? { ...c } : undefined;
  }

  async getClaim(claimId: string) {
    const c = this.claims.get(claimId);
    return c ? { ...c } : undefined;
  }

  async getActiveClaimForStory(storyId: string, clusterId?: string | null) {
    const active = [...this.claims.values()].filter((c) => c.status === "active");
    const c = active.find((x) => x.storyId === storyId) ?? (clusterId ? active.find((x) => x.clusterId === clusterId) : undefined);
    return c ? { ...c } : undefined;
  }

  async listCoveringClaims(sinceIso: string) {
    return [...this.claims.values()].filter((c) => c.status === "active" || (c.status === "converted" && c.createdAt >= sinceIso)).map((c) => ({ ...c }));
  }

  async moveActiveClaims(storyIds: string[], clusterId: string) {
    const active = [...this.claims.values()].filter((c) => c.status === "active");
    if (active.some((c) => c.clusterId === clusterId)) return;
    const claim = active.find((c) => storyIds.includes(c.storyId));
    if (claim) this.claims.set(claim.claimId, { ...claim, clusterId });
  }

  async saveClaim(claim: Claim) {
    for (const c of this.claims.values()) {
      if (c.status === "active" && (c.storyId === claim.storyId || (claim.clusterId && c.clusterId === claim.clusterId))) throw new Error("CLAIM_CONFLICT");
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

  async listActiveClaims() {
    return [...this.claims.values()].filter((c) => c.status === "active").map((c) => ({ ...c }));
  }

  async listAllClaims() {
    return [...this.claims.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.claimId.localeCompare(b.claimId)).map((c) => ({ ...c }));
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

  async saveSubscription(sub: WebhookSubscription) {
    this.subscriptions.set(sub.subId, JSON.parse(JSON.stringify(sub)));
  }

  async getSubscription(subId: string) {
    const s = this.subscriptions.get(subId);
    return s ? JSON.parse(JSON.stringify(s)) : undefined;
  }

  async listSubscriptions(agent?: string) {
    return [...this.subscriptions.values()].filter((s) => !agent || s.agent === agent).map((s) => JSON.parse(JSON.stringify(s)));
  }

  async updateSubscription(sub: WebhookSubscription) {
    this.subscriptions.set(sub.subId, JSON.parse(JSON.stringify(sub)));
  }

  async deleteSubscription(subId: string) {
    this.subscriptions.delete(subId);
  }

  async addEvent(ev: WebhookEventRecord) {
    this.events.push(JSON.parse(JSON.stringify(ev)));
  }

  async getEvent(eventId: string) {
    const e = this.events.find((x) => x.eventId === eventId);
    return e ? JSON.parse(JSON.stringify(e)) : undefined;
  }

  async listEvents(opts: { agent?: string | null; sinceCreatedAt?: string; sinceEventId?: string; limit?: number } = {}) {
    const limit = Math.min(Math.max(opts.limit ?? 200, 1), 1000);
    let list = this.events.filter((e) => !opts.agent || e.agent === opts.agent || e.agent === null);
    if (opts.sinceCreatedAt && opts.sinceEventId) {
      const sc = opts.sinceCreatedAt;
      const sid = opts.sinceEventId;
      list = list.filter((e) => e.createdAt > sc || (e.createdAt === sc && e.eventId > sid));
    }
    return list
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.eventId.localeCompare(b.eventId))
      .slice(0, limit)
      .map((e) => JSON.parse(JSON.stringify(e)));
  }

  async addDelivery(d: WebhookDeliveryRecord) {
    this.deliveries.set(d.deliveryId, { ...d });
  }

  async getDelivery(deliveryId: string) {
    const d = this.deliveries.get(deliveryId);
    return d ? { ...d } : undefined;
  }

  async updateDelivery(d: WebhookDeliveryRecord) {
    this.deliveries.set(d.deliveryId, { ...d });
  }

  async listDeliveries(subscriptionId: string, limit = 100) {
    return [...this.deliveries.values()]
      .filter((d) => d.subscriptionId === subscriptionId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.deliveryId.localeCompare(a.deliveryId))
      .slice(0, Math.min(Math.max(limit, 1), 500))
      .map((d) => ({ ...d }));
  }

  async listPendingDeliveries(nowIso: string, limit = 50) {
    return [...this.deliveries.values()]
      .filter((d) => d.status === "pending" && (!d.nextAttemptAt || d.nextAttemptAt <= nowIso))
      .sort((a, b) => (a.nextAttemptAt ?? a.createdAt).localeCompare(b.nextAttemptAt ?? b.createdAt) || a.deliveryId.localeCompare(b.deliveryId))
      .slice(0, Math.min(Math.max(limit, 1), 500))
      .map((d) => ({ ...d }));
  }

  async hasBreakingAlert(subscriptionId: string, clusterId: string) {
    return this.breakingAlerts.has(`${subscriptionId}|${clusterId}`);
  }

  async recordBreakingAlert(subscriptionId: string, clusterId: string, alertedAt: string) {
    this.breakingAlerts.set(`${subscriptionId}|${clusterId}`, alertedAt);
  }

  async saveSharedQueue(rec: SharedQueueRecord) {
    this.sharedQueues.set(rec.shareId, JSON.parse(JSON.stringify(rec)));
  }

  async getSharedQueue(shareId: string) {
    const r = this.sharedQueues.get(shareId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async getSharedQueueByToken(token: string) {
    const r = [...this.sharedQueues.values()].find((q) => q.token === token);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listSharedQueues(ownerAgent: string) {
    return [...this.sharedQueues.values()]
      .filter((q) => q.ownerAgent === ownerAgent)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((q) => JSON.parse(JSON.stringify(q)));
  }

  async updateSharedQueue(rec: SharedQueueRecord) {
    this.sharedQueues.set(rec.shareId, JSON.parse(JSON.stringify(rec)));
  }

  async addSharedQueueEvent(ev: SharedQueueEvent) {
    this.sharedQueueEvents.push(JSON.parse(JSON.stringify(ev)));
  }

  async listSharedQueueEvents(shareId: string, limit = 100) {
    return this.sharedQueueEvents
      .filter((e) => e.shareId === shareId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)) // stable: preserves insertion order for same-millisecond events
      .slice(-Math.min(Math.max(limit, 1), 500))
      .map((e) => JSON.parse(JSON.stringify(e)));
  }

  private runtimeSettings = new Map<string, unknown>();

  async getRuntimeSetting(key: string): Promise<unknown> {
    return this.runtimeSettings.get(key);
  }

  async saveRuntimeSetting(key: string, value: unknown): Promise<void> {
    this.runtimeSettings.set(key, JSON.parse(JSON.stringify(value)));
  }

  async addAuditEvent(ev: AuditEventRecord) {
    this.auditEvents.push(JSON.parse(JSON.stringify(ev)));
    if (this.auditEvents.length > 1000) this.auditEvents.splice(0, this.auditEvents.length - 1000);
  }

  async listAuditEvents(limit = 100, filter: { requestId?: string; action?: string; targetId?: string } = {}) {
    let items = this.auditEvents;
    if (filter.requestId) items = items.filter((e) => e.requestId === filter.requestId || e.meta?.requestId === filter.requestId);
    if (filter.action) items = items.filter((e) => e.action === filter.action);
    if (filter.targetId) items = items.filter((e) => e.targetId === filter.targetId);
    return items.slice(-Math.min(Math.max(limit, 1), 500)).map((e) => JSON.parse(JSON.stringify(e)));
  }

  async listAuditEventsByActions(actions: string[], limit: number): Promise<AuditEventRecord[]> {
    return this.auditEvents.filter((e) => actions.includes(e.action)).slice(-limit).reverse().map((e) => JSON.parse(JSON.stringify(e)));
  }

  async findActivityStories(refs: string[]): Promise<ActivityStoryRow[]> {
    const out: ActivityStoryRow[] = [];
    for (const ref of refs) {
      const clusterId = this.clusters.has(ref) ? ref : this.stories.get(ref)?.clusterId;
      const cluster = clusterId ? this.clusters.get(clusterId) : undefined;
      const story = cluster ? this.stories.get(cluster.representativeArticleId) : undefined;
      if (!cluster || !story || [cluster.lifecycle, story.lifecycle].some((l) => l === "takedown" || l === "quarantined")) continue;
      out.push({ ref, clusterId: cluster.id, storyId: story.id, headline: story.title, url: story.url, sourceId: story.sourceId, confidence: cluster.confidence });
    }
    return out;
  }

  async pruneAuditEvents(cutoffIso: string): Promise<number> {
    const before = this.auditEvents.length;
    this.auditEvents = this.auditEvents.filter((e) => e.ts >= cutoffIso);
    return before - this.auditEvents.length;
  }

  async saveReputationReset(rec: ReputationReset): Promise<void> {
    this.reputationResets.set(rec.agent, { ...rec });
  }

  async getReputationReset(agent: string): Promise<ReputationReset | undefined> {
    const r = this.reputationResets.get(agent);
    return r ? { ...r } : undefined;
  }

  async listReputationResets(): Promise<ReputationReset[]> {
    return [...this.reputationResets.values()].sort((a, b) => a.agent.localeCompare(b.agent)).map((r) => ({ ...r }));
  }

  async saveSourceQuarantine(rec: SourceQuarantineRecord): Promise<void> {
    this.sourceQuarantines.set(rec.sourceId, { ...rec });
  }

  async getSourceQuarantine(sourceId: string): Promise<SourceQuarantineRecord | undefined> {
    const r = this.sourceQuarantines.get(sourceId);
    return r ? { ...r } : undefined;
  }

  async listSourceQuarantines(activeOnly = false): Promise<SourceQuarantineRecord[]> {
    return [...this.sourceQuarantines.values()]
      .filter((q) => !activeOnly || q.releasedAt === null)
      .sort((a, b) => b.quarantinedAt.localeCompare(a.quarantinedAt) || a.sourceId.localeCompare(b.sourceId))
      .map((q) => ({ ...q }));
  }

  async saveReviewDecision(rec: ReviewDecisionRecord): Promise<boolean> {
    if (this.reviewDecisions.has(rec.callKey)) return false;
    this.reviewDecisions.set(rec.callKey, structuredClone(rec));
    return true;
  }

  async updateReviewDecision(rec: ReviewDecisionRecord): Promise<void> {
    if (this.reviewDecisions.has(rec.callKey)) this.reviewDecisions.set(rec.callKey, structuredClone(rec));
  }

  async listReviewDecisions(): Promise<ReviewDecisionRecord[]> {
    return [...this.reviewDecisions.values()].sort((a, b) => b.decidedAt.localeCompare(a.decidedAt)).map((r) => structuredClone(r));
  }

  async deleteReviewDecision(decisionId: string): Promise<void> {
    for (const [key, r] of this.reviewDecisions) if (r.decisionId === decisionId) this.reviewDecisions.delete(key);
  }

  private performance = new Map<string, StoredPerformance>();
  private weightProposals = new Map<string, WeightProposal>();

  async addPerformance(rows: StoredPerformance[]): Promise<number> {
    const before = this.performance.size;
    for (const r of rows) if (!this.performance.has(r.recordId)) this.performance.set(r.recordId, structuredClone(r));
    return this.performance.size - before;
  }

  async listPerformance(limit: number): Promise<StoredPerformance[]> {
    return structuredClone([...this.performance.values()].sort((a, b) => b.measuredAt.localeCompare(a.measuredAt)).slice(0, limit));
  }

  async addWeightProposal(rec: WeightProposal): Promise<boolean> {
    if (this.weightProposals.has(rec.proposalId)) return false;
    this.weightProposals.set(rec.proposalId, structuredClone(rec));
    return true;
  }

  async getWeightProposal(proposalId: string): Promise<WeightProposal | undefined> {
    return structuredClone(this.weightProposals.get(proposalId));
  }

  async listWeightProposals(): Promise<WeightProposal[]> {
    return structuredClone([...this.weightProposals.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }

  async decideWeightProposal(rec: WeightProposal): Promise<boolean> {
    if (this.weightProposals.get(rec.proposalId)?.status !== "proposed") return false;
    this.weightProposals.set(rec.proposalId, structuredClone(rec));
    return true;
  }

  private agentStrikes = new Map<string, AgentStrike>();

  async saveAgentStrike(rec: AgentStrike): Promise<void> {
    this.agentStrikes.set(rec.strikeId, structuredClone(rec));
  }

  async getAgentStrike(strikeId: string): Promise<AgentStrike | undefined> {
    return structuredClone(this.agentStrikes.get(strikeId));
  }

  async listAgentStrikes(since: string): Promise<AgentStrike[]> {
    return structuredClone([...this.agentStrikes.values()].filter((s) => s.at >= since).sort((a, b) => b.at.localeCompare(a.at)));
  }

  async saveAgentTask(rec: AgentTask): Promise<boolean> {
    if ((this.agentTasks.get(rec.taskId)?.revision ?? 0) !== rec.revision - 1) return false;
    this.agentTasks.set(rec.taskId, structuredClone(rec));
    return true;
  }

  async getAgentTask(taskId: string): Promise<AgentTask | undefined> {
    return structuredClone(this.agentTasks.get(taskId));
  }

  async listAgentTasks(since: string): Promise<AgentTask[]> {
    return structuredClone([...this.agentTasks.values()].filter((t) => isActiveTask(t) || t.updatedAt >= since).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.taskId.localeCompare(b.taskId)));
  }

  async saveSourceSuggestion(rec: SourceSuggestionRecord): Promise<void> {
    this.sourceSuggestions.set(rec.domain, structuredClone(rec));
  }

  async getSourceSuggestion(domain: string): Promise<SourceSuggestionRecord | undefined> {
    return structuredClone(this.sourceSuggestions.get(domain));
  }

  async listSourceSuggestions(): Promise<SourceSuggestionRecord[]> {
    return structuredClone([...this.sourceSuggestions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.domain.localeCompare(b.domain)));
  }

  async countSourceSuggestions(since: string): Promise<number> {
    return [...this.sourceSuggestions.values()].filter((s) => s.createdAt >= since).length;
  }

  async saveContentReport(rec: ContentReportRecord): Promise<void> {
    this.contentReports.set(rec.reportId, structuredClone(rec));
  }

  async getContentReport(reportId: string): Promise<ContentReportRecord | undefined> {
    const r = this.contentReports.get(reportId);
    return r ? structuredClone(r) : undefined;
  }

  async listContentReports(since: string): Promise<ContentReportRecord[]> {
    return [...this.contentReports.values()].filter((r) => r.createdAt >= since).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => structuredClone(r));
  }

  async countContentReports(since: string): Promise<number> {
    return [...this.contentReports.values()].filter((r) => r.createdAt >= since).length;
  }

  async pruneContentReports(before: string): Promise<void> {
    for (const [id, r] of this.contentReports) if (r.createdAt < before) this.contentReports.delete(id);
  }

  async saveOutletAppeal(rec: OutletAppealRecord): Promise<void> {
    this.outletAppeals.set(rec.appealId, JSON.parse(JSON.stringify(rec)));
  }

  async getOutletAppeal(appealId: string): Promise<OutletAppealRecord | undefined> {
    const r = this.outletAppeals.get(appealId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listOutletAppeals(): Promise<OutletAppealRecord[]> {
    return [...this.outletAppeals.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.appealId.localeCompare(b.appealId)).map((r) => JSON.parse(JSON.stringify(r)));
  }

  async saveMemeFingerprint(rec: MemeFingerprintRecord): Promise<void> {
    if (this.memeFingerprints.some((f) => f.fingerprint === rec.fingerprint)) return;
    this.memeFingerprints.push({ ...rec });
    if (this.memeFingerprints.length > 5000) this.memeFingerprints.splice(0, this.memeFingerprints.length - 5000);
  }

  async deleteMemeFingerprint(handoffId: string): Promise<void> {
    this.memeFingerprints = this.memeFingerprints.filter((f) => f.handoffId !== handoffId);
  }

  async saveDeadLetter(rec: DeadLetterRecord): Promise<void> {
    if (this.deadLetters.has(rec.dlqId)) {
      await this.updateDeadLetter({ ...this.deadLetters.get(rec.dlqId)!, ...rec });
      return;
    }
    this.deadLetters.set(rec.dlqId, { ...rec });
    if (this.deadLetters.size > 2000) {
      const oldest = [...this.deadLetters.values()].sort((a, b) => a.firstFailedAt.localeCompare(b.firstFailedAt))[0];
      if (oldest) this.deadLetters.delete(oldest.dlqId);
    }
  }

  async getDeadLetter(dlqId: string): Promise<DeadLetterRecord | undefined> {
    const r = this.deadLetters.get(dlqId);
    return r ? { ...r } : undefined;
  }

  async updateDeadLetter(rec: DeadLetterRecord): Promise<void> {
    if (this.deadLetters.has(rec.dlqId)) this.deadLetters.set(rec.dlqId, { ...rec });
  }

  async listDeadLetters(opts: { status?: string; feedId?: string; limit?: number } = {}): Promise<DeadLetterRecord[]> {
    return [...this.deadLetters.values()]
      .filter((r) => !opts.status || r.status === opts.status)
      .filter((r) => !opts.feedId || r.feedId === opts.feedId)
      .sort((a, b) => b.lastFailedAt.localeCompare(a.lastFailedAt) || a.dlqId.localeCompare(b.dlqId))
      .slice(0, Math.max(1, Math.min(1000, opts.limit ?? 200)))
      .map((r) => ({ ...r }));
  }

  async saveDsarRequest(rec: DsarRequest): Promise<void> {
    this.dsarRequests.set(rec.dsarId, JSON.parse(JSON.stringify(rec)));
  }

  async getDsarRequest(dsarId: string): Promise<DsarRequest | undefined> {
    const r = this.dsarRequests.get(dsarId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async updateDsarRequest(rec: DsarRequest): Promise<void> {
    if (this.dsarRequests.has(rec.dsarId)) this.dsarRequests.set(rec.dsarId, JSON.parse(JSON.stringify(rec)));
  }

  async listDsarRequests(opts: { subjectId?: string; status?: string; limit?: number } = {}): Promise<DsarRequest[]> {
    return [...this.dsarRequests.values()]
      .filter((r) => !opts.subjectId || r.subjectId === opts.subjectId)
      .filter((r) => !opts.status || r.status === opts.status)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || a.dsarId.localeCompare(b.dsarId))
      .slice(0, Math.max(1, Math.min(500, opts.limit ?? 100)))
      .map((r) => JSON.parse(JSON.stringify(r)));
  }

  async eraseAgentData(agent: string, nowIso: string): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    let n = 0;
    for (const [id, c] of [...this.claims.entries()]) if (c.agent === agent) { this.claims.delete(id); n++; }
    counts.claims = n;
    n = this.feedback.filter((f) => f.agent === agent).length;
    this.feedback = this.feedback.filter((f) => f.agent !== agent);
    counts.feedback = n;
    n = 0;
    for (const [id, h] of [...this.handoffs.entries()]) if (h.agent === agent) { this.handoffs.delete(id); n++; }
    counts.handoffs = n;
    n = 0;
    for (const [prefix, k] of [...this.apiKeys.entries()]) if (k.agent === agent) { this.apiKeys.delete(prefix); n++; }
    counts.apiKeys = n;
    n = this.costEvents.filter((e) => e.agent === agent).length;
    this.costEvents = this.costEvents.filter((e) => e.agent !== agent);
    counts.costEvents = n;
    n = 0;
    for (const [id, t] of [...this.agentTasks]) if (t.assigner === agent || t.assignee === agent) { this.agentTasks.delete(id); n++; }
    counts.tasks = n;
    n = 0;
    for (const [id, s] of [...this.agentStrikes]) if (s.agent === agent && Date.parse(strikeEndsAt(s)) <= Date.parse(nowIso)) { this.agentStrikes.delete(id); n++; }
    counts.strikes = n;
    counts.reputationResets = this.reputationResets.has(agent) ? 1 : 0;
    this.reputationResets.delete(agent);
    this.dailyUsage = new Map([...this.dailyUsage.entries()].filter(([k]) => !k.startsWith(`${agent}:`)));
    n = 0;
    for (const ev of this.auditEvents) {
      if (ev.actor === agent) { ev.actor = "erased_subject"; ev.actorProfile = null; n++; }
      if (ev.targetId === agent) ev.targetId = "erased_subject";
      if (ev.meta && typeof ev.meta === "object") {
        const meta = { ...ev.meta } as Record<string, unknown>;
        if ("profile" in meta) meta.profile = null;
        ev.meta = meta;
      }
    }
    counts.auditPseudonymised = n;
    return counts;
  }

  async saveMemeJob(rec: MemeJob): Promise<void> {
    this.memeJobs.set(rec.jobId, JSON.parse(JSON.stringify(rec)));
  }

  async getMemeJob(jobId: string): Promise<MemeJob | undefined> {
    const r = this.memeJobs.get(jobId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listMemeJobs(opts: { storyId?: string; clusterId?: string; status?: string; limit?: number } = {}): Promise<MemeJob[]> {
    return [...this.memeJobs.values()]
      .filter((r) => !opts.storyId || r.storyId === opts.storyId)
      .filter((r) => !opts.clusterId || r.clusterId === opts.clusterId)
      .filter((r) => !opts.status || r.status === opts.status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.jobId.localeCompare(b.jobId))
      .slice(0, Math.max(1, Math.min(500, opts.limit ?? 100)))
      .map((r) => JSON.parse(JSON.stringify(r)));
  }

  async saveMemeArtifact(rec: MemeArtifact): Promise<void> {
    this.memeArtifacts.set(rec.artifactId, JSON.parse(JSON.stringify(rec)));
  }

  async getMemeArtifact(artifactId: string): Promise<MemeArtifact | undefined> {
    const r = this.memeArtifacts.get(artifactId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listMemeArtifacts(opts: { storyId?: string; clusterId?: string; status?: string; limit?: number } = {}): Promise<MemeArtifact[]> {
    return [...this.memeArtifacts.values()]
      .filter((r) => !opts.storyId || r.storyId === opts.storyId)
      .filter((r) => !opts.clusterId || r.clusterId === opts.clusterId)
      .filter((r) => !opts.status || r.moderationStatus === opts.status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.artifactId.localeCompare(b.artifactId))
      .slice(0, Math.max(1, Math.min(500, opts.limit ?? 100)))
      .map((r) => JSON.parse(JSON.stringify(r)));
  }

  async saveMemeOutcome(rec: MemeOutcome): Promise<void> {
    this.memeOutcomes.set(rec.outcomeId, JSON.parse(JSON.stringify(rec)));
  }

  async getMemeOutcome(outcomeId: string): Promise<MemeOutcome | undefined> {
    const r = this.memeOutcomes.get(outcomeId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listMemeOutcomes(opts: { storyId?: string; clusterId?: string; agent?: string; state?: string; limit?: number } = {}): Promise<MemeOutcome[]> {
    return [...this.memeOutcomes.values()]
      .filter((r) => !opts.storyId || r.storyId === opts.storyId)
      .filter((r) => !opts.clusterId || r.clusterId === opts.clusterId)
      .filter((r) => !opts.agent || r.agent === opts.agent)
      .filter((r) => !opts.state || r.state === opts.state)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.outcomeId.localeCompare(b.outcomeId))
      .slice(0, Math.max(1, Math.min(1000, opts.limit ?? 200)))
      .map((r) => JSON.parse(JSON.stringify(r)));
  }

  async saveClaimReview(rec: ClaimReviewRecord): Promise<void> {
    this.claimReviews.set(rec.recordId, JSON.parse(JSON.stringify(rec)));
  }

  async getClaimReview(recordId: string): Promise<ClaimReviewRecord | undefined> {
    const r = this.claimReviews.get(recordId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listClaimReviews(opts: { reviewId?: string; sourceId?: string; limit?: number } = {}): Promise<ClaimReviewRecord[]> {
    return [...this.claimReviews.values()]
      .filter((r) => !opts.reviewId || r.reviewId === opts.reviewId)
      .filter((r) => !opts.sourceId || r.sourceId === opts.sourceId)
      .sort((a, b) => b.logicalVersion - a.logicalVersion || (b.reviewDate ?? "").localeCompare(a.reviewDate ?? "") || a.recordId.localeCompare(b.recordId))
      .slice(0, Math.max(1, Math.min(5000, opts.limit ?? 500)))
      .map((r) => JSON.parse(JSON.stringify(r)));
  }

  async saveClusterVersion(snapshot: ClusterVersionSnapshot): Promise<void> {
    const key = `${snapshot.clusterId}:${snapshot.snapshotVersion}`;
    if (!this.clusterVersions.has(key)) this.clusterVersions.set(key, JSON.parse(JSON.stringify(snapshot)));
  }

  async getClusterVersion(clusterId: string, version: number): Promise<ClusterVersionSnapshot | undefined> {
    const r = this.clusterVersions.get(`${clusterId}:${version}`);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listClusterVersions(clusterId: string, opts: { limit?: number } = {}): Promise<ClusterVersionSnapshot[]> {
    return [...this.clusterVersions.values()]
      .filter((v) => v.clusterId === clusterId)
      .sort((a, b) => a.snapshotVersion - b.snapshotVersion || a.capturedAt.localeCompare(b.capturedAt))
      .slice(-Math.max(1, Math.min(1000, opts.limit ?? 200)))
      .map((v) => JSON.parse(JSON.stringify(v)));
  }

  async saveUpdateEvent(event: UpdateEvent): Promise<void> {
    if (!this.updateEvents.has(event.eventId)) this.updateEvents.set(event.eventId, JSON.parse(JSON.stringify(event)));
  }

  async getUpdateEvent(eventId: string): Promise<UpdateEvent | undefined> {
    const r = this.updateEvents.get(eventId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listUpdateEvents(opts: { clusterId?: string; limit?: number } = {}): Promise<UpdateEvent[]> {
    return [...this.updateEvents.values()]
      .filter((e) => !opts.clusterId || e.clusterId === opts.clusterId)
      .sort((a, b) => b.eventAt.localeCompare(a.eventAt) || b.eventId.localeCompare(a.eventId))
      .slice(0, Math.max(1, Math.min(5000, opts.limit ?? 1000)))
      .map((e) => JSON.parse(JSON.stringify(e)));
  }

  async saveAiCostEvent(event: AiCostEvent): Promise<void> {
    if (!this.aiCostEvents.has(event.eventId)) this.aiCostEvents.set(event.eventId, JSON.parse(JSON.stringify(event)));
  }

  async listAiCostEvents(opts: { day?: string; storyId?: string; clusterId?: string; limit?: number } = {}): Promise<AiCostEvent[]> {
    return [...this.aiCostEvents.values()]
      .filter((e) => !opts.day || e.day === opts.day)
      .filter((e) => !opts.storyId || e.storyId === opts.storyId)
      .filter((e) => !opts.clusterId || e.clusterId === opts.clusterId)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.eventId.localeCompare(b.eventId))
      .slice(0, Math.max(1, Math.min(5000, opts.limit ?? 1000)))
      .map((e) => JSON.parse(JSON.stringify(e)));
  }

  async listMemeFingerprints(opts: { agent?: string; since?: string } = {}): Promise<MemeFingerprintRecord[]> {
    return this.memeFingerprints
      .filter((f) => !opts.agent || f.agent === opts.agent)
      .filter((f) => !opts.since || f.createdAt >= opts.since)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.fingerprint.localeCompare(b.fingerprint))
      .map((f) => ({ ...f }));
  }

  async saveCorrection(rec: CorrectionRecord) {
    this.corrections.push(JSON.parse(JSON.stringify(rec)));
  }

  async listCorrections(filter: { sourceId?: string; clusterId?: string; storyId?: string; type?: string; severity?: string; since?: string; limit?: number } = {}) {
    const lim = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    return this.corrections
      .filter((c) => !filter.sourceId || c.sourceId === filter.sourceId)
      .filter((c) => !filter.clusterId || c.clusterId === filter.clusterId)
      .filter((c) => !filter.storyId || c.storyId === filter.storyId)
      .filter((c) => !filter.type || c.type === filter.type)
      .filter((c) => !filter.severity || c.severity === filter.severity)
      .filter((c) => !filter.since || c.publishedAt >= filter.since)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.id.localeCompare(a.id))
      .slice(0, lim)
      .map((c) => JSON.parse(JSON.stringify(c)));
  }

  async addHandoff(record: HandoffRecord) {
    this.handoffs.set(record.handoffId, { ...record });
  }

  async getHandoff(handoffId: string) {
    const h = this.handoffs.get(handoffId);
    return h ? { ...h, ...(h.captionHistory ? { captionHistory: h.captionHistory.map((c) => ({ ...c })) } : {}) } : undefined;
  }

  async updateHandoffCaption(
    handoffId: string,
    patch: {
      caption: string;
      captionVersion: number;
      captionHistory: CaptionVersion[];
      payload?: MemeBrief;
      variantId?: string | null;
      style?: string | null;
    },
  ) {
    const h = this.handoffs.get(handoffId);
    if (!h) return;
    this.handoffs.set(handoffId, {
      ...h,
      caption: patch.caption,
      captionVersion: patch.captionVersion,
      captionHistory: patch.captionHistory.map((c) => ({ ...c })),
      ...(patch.variantId !== undefined ? { captionVariantId: patch.variantId } : {}),
      ...(patch.style !== undefined ? { captionStyle: patch.style } : {}),
      ...(patch.payload ? { payload: patch.payload } : {}),
    });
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

  private adminMfa = new Map<string, AdminMfaRecord>();

  async getAdminMfa(keyId: string) {
    const r = this.adminMfa.get(keyId);
    return r ? { ...r } : undefined;
  }

  async listAdminMfa() {
    return [...this.adminMfa.values()].map((r) => ({ ...r }));
  }

  async saveAdminMfa(rec: AdminMfaRecord) {
    this.adminMfa.set(rec.keyId, { ...rec });
  }

  async useAdminMfaStep(keyId: string, step: number, atIso: string) {
    const r = this.adminMfa.get(keyId);
    if (!r || r.lastStep >= step) return false;
    this.adminMfa.set(keyId, { ...r, lastStep: step, confirmedAt: r.confirmedAt ?? atIso });
    return true;
  }

  async deleteAdminMfa(keyId: string) {
    return this.adminMfa.delete(keyId);
  }

  async recordKeyUsage(keyId: string, agent: string, atIso: string, isWrite: boolean): Promise<void> {
    const day = atIso.slice(0, 10);
    const key = `${keyId}|${day}`;
    const prev = this.keyUsage.get(key);
    this.keyUsage.set(key, {
      keyId,
      agent,
      day,
      requests: (prev?.requests ?? 0) + 1,
      writeRequests: (prev?.writeRequests ?? 0) + (isWrite ? 1 : 0),
      lastUsedAt: !prev || atIso > prev.lastUsedAt ? atIso : prev.lastUsedAt,
    });
  }

  async listKeyUsage(opts: { keyId?: string; agent?: string; fromDay?: string; toDay?: string; limit?: number } = {}): Promise<ApiKeyUsageRecord[]> {
    return [...this.keyUsage.values()]
      .filter((r) => !opts.keyId || r.keyId === opts.keyId)
      .filter((r) => !opts.agent || r.agent === opts.agent)
      .filter((r) => !opts.fromDay || r.day >= opts.fromDay)
      .filter((r) => !opts.toDay || r.day <= opts.toDay)
      .sort((a, b) => b.day.localeCompare(a.day) || a.keyId.localeCompare(b.keyId))
      .slice(0, Math.max(1, Math.min(5000, opts.limit ?? 1000)))
      .map((r) => ({ ...r }));
  }

  async getFeedStates(): Promise<Record<string, FeedSyncState>> {
    return Object.fromEntries([...this.feedStates.entries()].map(([k, v]) => [k, { ...v }]));
  }

  async saveFeedResult(feedId: string, result: FeedFetchResult): Promise<void> {
    const prev = this.feedStates.get(feedId);
    const ok = result.status === "ok" || result.status === "not_modified";
    this.feedStates.set(feedId, {
      feedId,
      etag: result.etag ?? prev?.etag ?? null,
      lastModified: result.lastModified ?? prev?.lastModified ?? null,
      lastSuccessAt: ok ? result.fetchedAt : prev?.lastSuccessAt ?? null,
      lastErrorAt: result.status === "error" ? result.fetchedAt : prev?.lastErrorAt ?? null,
      lastErrorClass: result.status === "error" ? result.errorClass ?? "Error" : prev?.lastErrorClass ?? null,
      lastStatus: result.status,
      lastItems: result.items?.length ?? 0,
      consecutiveFailures: ok ? 0 : result.status === "error" ? (prev?.consecutiveFailures ?? 0) + 1 : prev?.consecutiveFailures ?? 0,
      autoDisabledAt: prev?.autoDisabledAt ?? null,
      autoDisabledReason: prev?.autoDisabledReason ?? null,
      finalUrl: ok ? result.finalUrl ?? prev?.finalUrl ?? null : prev?.finalUrl ?? null,
      redirectCount: ok ? result.redirectCount ?? prev?.redirectCount ?? 0 : prev?.redirectCount ?? null,
      itemsPerHour: ok ? result.itemsPerHour ?? prev?.itemsPerHour ?? null : prev?.itemsPerHour ?? null,
    });
  }

  async markFeedAutoDisabled(feedId: string, at: string, reason: string): Promise<void> {
    const prev = this.feedStates.get(feedId);
    if (prev) this.feedStates.set(feedId, { ...prev, autoDisabledAt: at, autoDisabledReason: reason });
  }

  async clearFeedAutoDisabled(feedId: string): Promise<void> {
    const prev = this.feedStates.get(feedId);
    if (prev) this.feedStates.set(feedId, { ...prev, autoDisabledAt: null, autoDisabledReason: null, consecutiveFailures: 0 });
  }

  async saveIngestionRun(run: IngestionRunSummary): Promise<void> {
    this.ingestionRuns.push({ ...run });
    if (this.ingestionRuns.length > 200) this.ingestionRuns.splice(0, this.ingestionRuns.length - 200);
  }

  async listIngestionRuns(): Promise<IngestionRunSummary[]> {
    return this.ingestionRuns.map((r) => ({ ...r }));
  }

  async countActiveClaims(): Promise<number> {
    let n = 0;
    for (const c of this.claims.values()) if (c.status === "active") n++;
    return n;
  }

  async setClusterLifecycle(clusterId: string, lifecycle: StoryCluster["lifecycle"]): Promise<void> {
    const c = this.clusters.get(clusterId);
    if (!c) return;
    this.clusters.set(clusterId, { ...c, lifecycle, statusSince: new Date().toISOString() });
  }

  async setClusterSummary(clusterId: string, patch: Parameters<NonNullable<Store["setClusterSummary"]>>[1]): Promise<void> {
    const c = this.clusters.get(clusterId);
    if (!c) return;
    this.clusters.set(clusterId, { ...c, ...patch });
  }

  async setClusterBullets(clusterId: string, patch: Parameters<NonNullable<Store["setClusterBullets"]>>[1]): Promise<void> {
    const c = this.clusters.get(clusterId);
    if (!c) return;
    this.clusters.set(clusterId, { ...c, ...patch });
  }

  async saveClusterMerge(record: ClusterMergeRecord): Promise<void> {
    this.clusterMerges.set(record.mergeId, JSON.parse(JSON.stringify(record)));
  }

  async updateClusterMerge(mergeId: string, patch: Partial<ClusterMergeRecord>): Promise<void> {
    const existing = this.clusterMerges.get(mergeId);
    if (!existing) return;
    this.clusterMerges.set(mergeId, JSON.parse(JSON.stringify({ ...existing, ...patch })));
  }

  async getClusterMerge(mergeId: string): Promise<ClusterMergeRecord | undefined> {
    const r = this.clusterMerges.get(mergeId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listClusterMerges(): Promise<ClusterMergeRecord[]> {
    return [...this.clusterMerges.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.mergeId.localeCompare(b.mergeId)).map((r) => JSON.parse(JSON.stringify(r)));
  }

  async saveCannotLink(record: CannotLinkRecord): Promise<void> {
    this.cannotLinks.set(record.pairKey, { ...record });
  }

  async listCannotLinks(): Promise<CannotLinkRecord[]> {
    return [...this.cannotLinks.values()].map((r) => ({ ...r }));
  }

  async saveLabelOverride(record: LabelOverrideRecord): Promise<void> {
    this.labelOverrides.set(record.overrideId, JSON.parse(JSON.stringify(record)));
  }

  async updateLabelOverride(overrideId: string, patch: Partial<LabelOverrideRecord>): Promise<void> {
    const existing = this.labelOverrides.get(overrideId);
    if (!existing) return;
    this.labelOverrides.set(overrideId, JSON.parse(JSON.stringify({ ...existing, ...patch })));
  }

  async listLabelOverrides(): Promise<LabelOverrideRecord[]> {
    return [...this.labelOverrides.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.overrideId.localeCompare(b.overrideId))
      .map((r) => JSON.parse(JSON.stringify(r)));
  }

  async getDailyUsage(agent: string, day: string, metric: string): Promise<number> {
    return this.dailyUsage.get(`${agent}|${day}|${metric}`) ?? 0;
  }

  async incrementDailyUsage(agent: string, day: string, metric: string): Promise<number> {
    const key = `${agent}|${day}|${metric}`;
    const next = (this.dailyUsage.get(key) ?? 0) + 1;
    this.dailyUsage.set(key, next);
    return next;
  }

  async saveRawArchive(rec: RawArchiveRecord): Promise<void> {
    if (this.rawArchive.has(rec.contentHash)) return; // same payload stored once
    this.rawArchive.set(rec.contentHash, { ...rec });
  }

  async getRawArchive(contentHash: string): Promise<RawArchiveRecord | undefined> {
    const r = this.rawArchive.get(contentHash);
    return r ? { ...r } : undefined;
  }

  async listRawArchive(): Promise<RawArchiveRecord[]> {
    return [...this.rawArchive.values()].sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt) || a.contentHash.localeCompare(b.contentHash)).map((r) => ({ ...r }));
  }

  async deleteRawArchive(contentHash: string): Promise<void> {
    this.rawArchive.delete(contentHash);
    this.rawArchiveLinks = this.rawArchiveLinks.filter((l) => l.contentHash !== contentHash);
  }

  async linkRawArchive(contentHash: string, articleId: string): Promise<void> {
    if (!this.rawArchiveLinks.some((l) => l.contentHash === contentHash && l.articleId === articleId)) {
      this.rawArchiveLinks.push({ contentHash, articleId });
    }
  }

  async listStoriesFromArchive(hashes: string[]): Promise<Story[]> {
    const wanted = new Set(hashes);
    return [...this.stories.values()].filter((s) => s.rawHash && wanted.has(s.rawHash)).map((s) => structuredClone(s));
  }

  async applyReplay(stories: Story[]): Promise<number> {
    let changed = 0;
    for (const s of stories) {
      const now = this.stories.get(s.id);
      if (!now || now.rawHash !== s.rawHash || !["active", "ingested"].includes(now.lifecycle)) continue;
      this.stories.set(s.id, structuredClone(s));
      changed++;
    }
    return changed;
  }

  async listRawArchiveLinks(contentHash?: string): Promise<{ contentHash: string; articleId: string }[]> {
    return this.rawArchiveLinks.filter((l) => !contentHash || l.contentHash === contentHash).map((l) => ({ ...l }));
  }

  async addCostEvent(ev: AgentCostEvent): Promise<void> {
    if (this.costEvents.some((e) => e.eventId === ev.eventId)) return; // idempotent event recording
    this.costEvents.push(JSON.parse(JSON.stringify(ev)));
    if (this.costEvents.length > 5000) this.costEvents.splice(0, this.costEvents.length - 5000);
  }

  async listCostEvents(opts: { day?: string; agent?: string; jobId?: string } = {}): Promise<AgentCostEvent[]> {
    return this.costEvents
      .filter((e) => !opts.day || e.day === opts.day)
      .filter((e) => !opts.agent || e.agent === opts.agent)
      .filter((e) => !opts.jobId || e.jobId === opts.jobId)
      .sort((a, b) => a.ts.localeCompare(b.ts) || a.eventId.localeCompare(b.eventId))
      .map((e) => JSON.parse(JSON.stringify(e)));
  }

  async saveJobKill(rec: AgentJobKillRecord): Promise<void> {
    this.jobKills.set(rec.jobId, { ...rec });
  }

  async listJobKills(): Promise<AgentJobKillRecord[]> {
    return [...this.jobKills.values()].sort((a, b) => b.killedAt.localeCompare(a.killedAt) || a.jobId.localeCompare(b.jobId)).map((r) => ({ ...r }));
  }

  async saveIncident(rec: IncidentRecord): Promise<void> {
    this.incidents.set(rec.incidentId, JSON.parse(JSON.stringify(rec)));
  }

  async getIncident(incidentId: string): Promise<IncidentRecord | undefined> {
    const r = this.incidents.get(incidentId);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listIncidents(): Promise<IncidentRecord[]> {
    return [...this.incidents.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.incidentId.localeCompare(b.incidentId)).map((r) => JSON.parse(JSON.stringify(r)));
  }

  async addIncidentUpdate(rec: IncidentUpdateRecord): Promise<void> {
    this.incidentUpdates.set(rec.updateId, JSON.parse(JSON.stringify(rec)));
  }

  async updateIncidentUpdate(updateId: string, patch: Partial<IncidentUpdateRecord>): Promise<void> {
    const existing = this.incidentUpdates.get(updateId);
    if (!existing) return;
    this.incidentUpdates.set(updateId, JSON.parse(JSON.stringify({ ...existing, ...patch })));
  }

  async listIncidentUpdates(incidentId?: string): Promise<IncidentUpdateRecord[]> {
    return [...this.incidentUpdates.values()]
      .filter((u) => !incidentId || u.incidentId === incidentId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.updateId.localeCompare(b.updateId))
      .map((u) => JSON.parse(JSON.stringify(u)));
  }

  async getLatestSourceRegistryRevision(): Promise<SourceRegistryRevisionRecord | undefined> {
    const latest = [...this.sourceRegistryRevisions.values()].sort((a, b) => b.revision - a.revision)[0];
    return latest ? JSON.parse(JSON.stringify(latest)) : undefined;
  }

  async getSourceRegistryRevision(revision: number): Promise<SourceRegistryRevisionRecord | undefined> {
    const r = this.sourceRegistryRevisions.get(revision);
    return r ? JSON.parse(JSON.stringify(r)) : undefined;
  }

  async listSourceRegistryRevisions(filter: SourceRegistryRevisionFilter = {}): Promise<SourceRegistryRevisionSummary[]> {
    const lim = Math.min(Math.max(Math.floor(filter.limit ?? 50), 1), 200);
    return [...this.sourceRegistryRevisions.values()]
      .filter((r) => (!filter.targetType || r.targetType === filter.targetType) && (!filter.targetId || r.targetId === filter.targetId))
      .sort((a, b) => b.revision - a.revision)
      .slice(0, lim)
      .map(summariseRegistryRevision);
  }

  async saveSourceRegistryRevision(rec: SourceRegistryRevisionRecord): Promise<void> {
    if (this.sourceRegistryRevisions.has(rec.revision)) throw new Error("UNIQUE constraint failed: source_registry_revisions.revision");
    this.sourceRegistryRevisions.set(rec.revision, JSON.parse(JSON.stringify(rec)));
  }
}
