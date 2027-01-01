import type {
  Claim,
  Feedback,
  Story,
  StoryCluster,
  SourceRegistry,
  WebhookDeliveryRecord,
  WebhookEventRecord,
  WebhookSubscription,
  SharedQueueRecord,
  SharedQueueEvent,
  CorrectionRecord,
  ClusterMergeRecord,
  CannotLinkRecord,
  LabelOverrideRecord,
  RawArchiveRecord,
  AgentCostEvent,
  AgentJobKillRecord,
  IncidentRecord,
  IncidentUpdateRecord,
  IncidentType,
  IncidentSeverity,
  IncidentStatus,
  IncidentApproval,
  ReputationReset,
  SourceQuarantineRecord,
  ContentReportRecord, ReviewDecisionRecord, SourceSuggestionRecord, AgentTask, AgentStrike, StoredPerformance, WeightProposal,
  OutletAppealRecord,
  OutletAppealAction,
  OutletAppealType,
  OutletAppealStatus,
  MemeFingerprintRecord,
  CaptionVersion,
  MemeBrief,
  DeadLetterRecord,
  DsarRequest,
  BackupsTimetable,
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
import { STRIKE_COUNTS_DAYS, agentKey, memeDisclosure } from "@biaslens/shared";
import type { ReadCache } from "./read-cache";
import { picturesOf, buildDedupeKeys, ownMembers, searchLetters } from "@biaslens/core";
import type { AdminMfaRecord } from "./admin-mfa";
import type { ApiKeyRecord } from "./auth";
import { searchIndex } from "./search-index";
import type { ActivityStoryRow, AuditEventRecord, EditionRecord, HandoffRecord, IdempotencyRecord, RankingStore, SearchText, Store, StoryFilter } from "./store";
import { cutText, packText, unpackText, type RankingSnapshot } from "./ranking-snapshot";

export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch?(statements: D1Stmt[]): Promise<unknown[]>;
  /** D1 only: reads from the nearest copy of the database. Each query sees at least what earlier ones in the session saw. */
  withSession?(start: "first-unconstrained" | "first-primary"): D1Like;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Leaves out labels from satire-v1's phrase list, which were wrong for every live story they were on (PRJ-5741). */
export function storedSatire(json: string | null | undefined): Pick<Story, "satire"> {
  const satire = json ? JSON.parse(json) : null;
  return satire && !(satire.version === "satire-v1" && satire.kind === "article_classifier") ? { satire } : {};
}

function rowToStory(r: any): Story {
  return {
    id: r.id,
    sourceId: r.source_id,
    feedId: r.feed_id,
    title: r.title,
    excerpt: r.excerpt ?? null,
    url: r.url,
    canonicalUrl: r.canonical_url,
    guid: r.guid ?? null,
    dedupeKeys: buildDedupeKeys({
      sourceId: r.source_id,
      guid: r.guid ?? null,
      canonicalUrl: r.canonical_url,
      title: r.title,
      publishedAt: r.published_at ?? null,
    }),
    author: r.author ?? null,
    publishedAt: r.published_at ?? null,
    fetchedAt: r.fetched_at,
    updatedAt: r.updated_at ?? null,
    language: r.language,
    topics: JSON.parse(r.topics_json ?? "[]"),
    entities: JSON.parse(r.entities_json ?? "[]"),
    rights: JSON.parse(r.rights_json),
    contentHash: r.content_hash,
    simhash: r.simhash,
    clusterId: r.cluster_id ?? null,
    duplicateOf: r.duplicate_of ?? null,
    lifecycle: r.lifecycle,
    scores: r.scores_json ? JSON.parse(r.scores_json) : undefined,
    explanation: r.explanation_json ? JSON.parse(r.explanation_json) : undefined,
    ...(r.first_seen_at ? { firstSeenAt: r.first_seen_at } : {}),
    ...(r.last_seen_at ? { lastSeenAt: r.last_seen_at } : {}),
    ...(r.language_confidence !== null && r.language_confidence !== undefined ? { languageConfidence: Number(r.language_confidence) } : {}),
    ...(r.language_low_confidence !== null && r.language_low_confidence !== undefined ? { languageLowConfidence: Boolean(r.language_low_confidence) } : {}),
    ...(r.language_method ? { languageMethod: r.language_method } : {}),
    ...(r.provenance_json ? { provenance: JSON.parse(r.provenance_json) } : {}),
    ...(r.geo_json ? { geo: JSON.parse(r.geo_json) } : {}),
    ...(r.translation_json ? { translation: JSON.parse(r.translation_json) } : {}),
    ...(r.uk_relevance_json ? { ukRelevance: JSON.parse(r.uk_relevance_json) } : {}),
    ...(r.topic_labels_json ? { topicLabels: JSON.parse(r.topic_labels_json) } : {}),
    ...(r.sentiment_json ? { sentiment: JSON.parse(r.sentiment_json) } : {}),
    ...storedSatire(r.satire_json),
    ...(r.syndication_json ? { syndication: JSON.parse(r.syndication_json) } : {}),
    ...(r.uk_calendar_hooks_json ? { ukCalendarHooks: JSON.parse(r.uk_calendar_hooks_json) } : {}),
    ...(r.personas_json ? { personas: JSON.parse(r.personas_json) } : {}),
    ...(r.numeric_claims_json ? { numericClaims: JSON.parse(r.numeric_claims_json) } : {}),
    ...(r.fandom_json ? { fandom: JSON.parse(r.fandom_json) } : {}),
    ...(r.novelty_json ? { novelty: JSON.parse(r.novelty_json) } : {}),
    ...(r.ownership_json ? { ownership: JSON.parse(r.ownership_json) } : {}),
    ...(r.visual_json ? { visual: JSON.parse(r.visual_json) } : {}),
    ...(r.raw_hash ? { rawHash: r.raw_hash } : {}),
  };
}

function rowToSubscription(r: any): WebhookSubscription {
  return {
    subId: r.sub_id,
    agent: r.agent,
    name: r.name,
    url: r.url,
    secret: r.secret,
    filters: r.filters_json ? JSON.parse(r.filters_json) : {},
    mode: r.mode,
    digestLimit: Number(r.digest_limit ?? 5),
    kind: r.kind,
    breaking: r.breaking_json ? JSON.parse(r.breaking_json) : { minMeme: 70, minVelocity: 65, cooldownMinutes: 60 },
    enabled: Boolean(r.enabled),
    verified: Boolean(r.verified),
    verificationToken: r.verification_token ?? null,
    digestBuffer: r.digest_buffer_json ? JSON.parse(r.digest_buffer_json) : [],
    lastDigestAt: r.last_digest_at ?? null,
    lastDeliveryAt: r.last_delivery_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToEvent(r: any): WebhookEventRecord {
  return {
    eventId: r.event_id,
    type: r.type,
    version: r.version,
    agent: r.agent ?? null,
    subscriptionId: r.subscription_id ?? null,
    payload: typeof r.payload_json === "string" ? JSON.parse(r.payload_json) : r.payload_json,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  };
}

function rowToDelivery(r: any): WebhookDeliveryRecord {
  return {
    deliveryId: r.delivery_id,
    subscriptionId: r.subscription_id,
    eventId: r.event_id,
    url: r.url,
    attempt: Number(r.attempt ?? 0),
    maxAttempts: Number(r.max_attempts ?? 5),
    status: r.status,
    responseCode: r.response_code === null || r.response_code === undefined ? null : Number(r.response_code),
    latencyMs: r.latency_ms === null || r.latency_ms === undefined ? null : Number(r.latency_ms),
    error: r.error ?? null,
    signature: r.signature ?? null,
    createdAt: r.created_at,
    deliveredAt: r.delivered_at ?? null,
    nextAttemptAt: r.next_attempt_at ?? null,
  };
}

function rowToSharedQueue(r: any): SharedQueueRecord {
  return {
    shareId: r.share_id,
    token: r.token,
    ownerAgent: r.owner_agent,
    title: r.title,
    permission: r.permission,
    board: typeof r.board_json === "string" ? JSON.parse(r.board_json) : (r.board_json ?? {}),
    instructions: r.instructions ?? "",
    revokedAt: r.revoked_at ?? null,
    expiresAt: r.expires_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastCompletionAt: r.last_completion_at ?? null,
  };
}

function rowToSharedQueueEvent(r: any): SharedQueueEvent {
  return {
    id: r.id,
    shareId: r.share_id,
    type: r.type,
    clusterId: r.cluster_id ?? null,
    actor: r.actor ?? null,
    payload: typeof r.payload_json === "string" ? JSON.parse(r.payload_json) : (r.payload_json ?? {}),
    createdAt: r.created_at,
  };
}

function rowToCorrection(r: any): CorrectionRecord {
  return {
    id: r.id,
    sourceId: r.source_id,
    clusterId: r.cluster_id ?? null,
    storyId: r.story_id ?? null,
    type: r.type,
    severity: r.severity,
    originalHeadline: r.original_headline,
    correctedHeadline: r.corrected_headline ?? null,
    note: r.note,
    sourceUrl: r.source_url ?? null,
    publishedAt: r.published_at,
    detectedAt: r.detected_at,
    responseTimeMinutes: r.response_time_minutes === null || r.response_time_minutes === undefined ? null : Number(r.response_time_minutes),
    createdBy: r.created_by,
  };
}

function rowToClaim(r: any): Claim {
  return {
    claimId: r.claim_id,
    storyId: r.story_id,
    clusterId: r.cluster_id ?? null,
    agent: r.agent,
    intent: r.intent,
    status: r.status,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    releasedAt: r.released_at ?? null,
    idempotencyKey: r.idempotency_key ?? null,
    nudgedAt: r.nudged_at ?? null,
    lastHeartbeatAt: r.last_heartbeat_at ?? null,
    targetSlot: r.target_slot ?? null,
    agentProfile: r.agent_profile_json ? JSON.parse(r.agent_profile_json) : null,
    ...(r.request_id ? { requestId: r.request_id } : {}),
    ...(r.caption !== undefined && r.caption !== null ? { caption: r.caption } : {}),
    ...(r.caption_version !== undefined && r.caption_version !== null ? { captionVersion: r.caption_version } : {}),
    ...(r.caption_updated_at ? { captionUpdatedAt: r.caption_updated_at } : {}),
  };
}

/** D1-backed Store for the Cloudflare Worker. SQL matches migrations/0001_init.sql. */
function rowToAuditEvent(r: any): AuditEventRecord {
  return {
    ts: r.ts,
    actor: r.actor,
    actorProfile: r.actor_profile_json ? JSON.parse(r.actor_profile_json) : null,
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    meta: r.meta_json ? JSON.parse(r.meta_json) : {},
    ...(r.request_id ? { requestId: r.request_id } : {}),
  };
}

const READ_VERSION_KEY = "read_version";

const READ_MODEL_SQL = {
  stories: `SELECT * FROM articles WHERE lifecycle IN ('active','ingested')`,
  clusters: `SELECT * FROM story_clusters`,
  links: `SELECT cluster_id, article_id FROM cluster_articles ORDER BY added_at`,
};

/** Days of stories the site keeps in memory (docs/ops/LIVE_WINDOW.md). Older ones are read by id, group or outlet. */
export const LIVE_WINDOW_DAYS = 3;

// Counted back from the newest story, so the site keeps showing the last news it has if updates stop.
// Written to read few rows, because D1 counts them: "+lifecycle" avoids an index that would read every story, and groups
// come before their links. Older members of a live group are added by `loadLive`.
const SINCE = `strftime('%Y-%m-%dT%H:%M:%fZ', min((SELECT max(last_seen_at) FROM story_clusters), ?1), ?2)`;
const LIVE_SQL: typeof READ_MODEL_SQL = {
  stories: `SELECT * FROM articles WHERE published_at >= ${SINCE} AND +lifecycle IN ('active','ingested')`,
  clusters: `SELECT * FROM story_clusters WHERE last_seen_at >= ${SINCE}`,
  links: `SELECT l.cluster_id, l.article_id, l.rowid AS n FROM story_clusters c CROSS JOIN cluster_articles l ON l.cluster_id = c.id WHERE c.last_seen_at >= ${SINCE}`,
};
const HEADLINE_COLUMNS = "id, source_id, feed_id, title, excerpt, url, canonical_url, published_at, fetched_at, cluster_id, duplicate_of, lifecycle, language, content_hash, simhash, '{}' AS rights_json";
const HEADLINE_SQL: typeof READ_MODEL_SQL = {
  ...LIVE_SQL,
  stories: LIVE_SQL.stories.replace("*", HEADLINE_COLUMNS),
  clusters: LIVE_SQL.clusters.replace("*", "id, representative_headline, representative_article_id, first_seen_at, last_seen_at, lifecycle, confidence, summary, topics_json, source_ids_json, '{}' AS bias_json"),
};
/** Ids per lookup. D1 allows 100 values in a query, so ids travel as one JSON list. */
const IDS = `(SELECT value FROM json_each(?1))`;

/** Editions that can be undone: about two days at three updates a day. */
const EDITIONS_KEPT = 6;

/** The columns an update can change, from the upserts below. publish-editions.test.ts checks that none is missing. */
const STORY_UNDO_COLUMNS = "title excerpt language topics_json content_hash simhash updated_at cluster_id duplicate_of lifecycle scores_json explanation_json updated_at_ts last_seen_at language_confidence language_low_confidence language_method provenance_json geo_json translation_json uk_relevance_json entities_json topic_labels_json sentiment_json satire_json syndication_json uk_calendar_hooks_json personas_json numeric_claims_json fandom_json novelty_json ownership_json visual_json raw_hash".split(" ");
const CLUSTER_UNDO_COLUMNS = "representative_headline representative_article_id source_ids_json last_seen_at topics_json bias_json scores_json lifecycle confidence summary updated_at status_since status_signals_json summary_as_of summary_version summary_material_hash summary_stale summary_stale_since keyphrases_json topic_counts_json bullets_json bullets_as_of bullets_version bullets_material_hash bullets_stale bullets_stale_since summary_variants_json source_roles_json syndication_groups_json corroboration_credits corroboration_json angle_novelty_json syndication_graph_json grouping_json".split(" ");

/** D1 allows 32 arguments per function, so wide rows are built in parts. json_patch drops nulls, which read back as null. */
function rowAsJson(columns: string[]): string {
  let sql = "'{}'";
  for (let i = 0; i < columns.length; i += 15) sql = `json_patch(${sql}, json_object(${columns.slice(i, i + 15).map((c) => `'${c}', t.${c}`).join(", ")}))`;
  return sql;
}

interface ClusterWrites {
  stmts: D1Stmt[];
  /** [cluster id, story id] */
  added: [string, string][];
  removed: [string, string][];
}

/** Worked out once for each copy of the rows that the Worker holds. */
const searchTexts = new WeakMap<readonly unknown[], SearchText[]>();

export class D1Store implements Store {
  private db: D1Like;
  private registry?: SourceRegistry;
  /** Unmetered binding used for the free-tier ledger/gate reads. */
  rawDb?: D1Like;
  /** Story and cluster rows kept between requests; unset means always read D1 (PRJ-6142). */
  readCache?: ReadCache;
  /** Set for the site and the ranking step. Unset, lists hold every kept story. */
  liveDays?: number;
  searchDb?: D1Like;
  /** The version stamp for this request, so three lists cost one lookup. Cleared by our own writes. */
  private readVersion?: Promise<string>;
  /** The three lists for this request, so asking for two at once loads them once. Cleared with the stamp. */
  private readModel?: Promise<Record<keyof typeof READ_MODEL_SQL, readonly unknown[]>>;
  /** Cluster/article links already stored, so re-ingestion does not re-issue INSERT OR IGNORE writes (free-tier write budget). */
  private skipExistingLinks?: Set<string>;
  /** Per-run counters for the ingestion report (stories/clusters sent to D1 vs skipped as unchanged). */
  lastUpsertStats: { storiesIn: number; clustersIn: number; statements: number } | null = null;

  constructor(db: D1Like, registry?: SourceRegistry) {
    this.db = db;
    this.registry = registry;
  }

  /**
   * One of the three lists behind the feed. With a cache, all three are read in one transaction and kept together, so an
   * update that lands in between cannot mix old clusters with new stories (PRJ-6082).
   */
  private async readModelRows<T>(name: keyof typeof READ_MODEL_SQL): Promise<readonly T[]> {
    if (!this.readCache || !this.db.batch) return (this.liveDays ? (await this.loadLive())[name] : (await this.db.prepare(READ_MODEL_SQL[name]).all<any>()).results) as T[];
    const names = Object.keys(READ_MODEL_SQL) as (keyof typeof READ_MODEL_SQL)[];
    const load = async () => {
      if (this.liveDays) return this.loadLive();
      const res = (await this.db.batch!(names.map((n) => this.db.prepare(READ_MODEL_SQL[n])))) as { results: unknown[] }[];
      return Object.fromEntries(names.map((n, i) => [n, res[i].results])) as Record<keyof typeof READ_MODEL_SQL, unknown[]>;
    };
    let version: string;
    try {
      version = await (this.readVersion ??= this.getRuntimeSetting(READ_VERSION_KEY).then((v) => String(v ?? "0")));
    } catch {
      this.readVersion = undefined;
      return (await load())[name] as T[];
    }
    const cache = this.readCache;
    const lists = (this.readModel ??= cache.together(names, version, load));
    try {
      return (await lists)[name] as readonly T[];
    } catch (err) {
      this.readModel = undefined;
      throw err;
    }
  }

  async listLiveHeadlines() {
    const rows = await this.loadLive(HEADLINE_SQL, HEADLINE_COLUMNS);
    return { stories: rows.stories.map(rowToStory), clusters: this.withMembers(rows.clusters, rows.links as { cluster_id: string; article_id: string }[]) };
  }

  private async loadLive(sql = LIVE_SQL, columns = "*"): Promise<Record<keyof typeof READ_MODEL_SQL, unknown[]>> {
    const names = ["stories", "clusters", "links"] as const;
    const stmts = names.map((n) => this.db.prepare(sql[n]).bind(new Date().toISOString(), `-${this.liveDays ?? 36_500} days`));
    const res = (this.db.batch ? await this.db.batch(stmts) : await Promise.all(stmts.map((s) => s.all<any>()))) as { results: any[] }[];
    const [stories, clusters, links] = res.map((r) => r.results);
    links.sort((a, b) => a.n - b.n); // Oldest first. Sorting in SQL would count as thousands more rows read.
    const have = new Set(stories.map((s) => s.id));
    const older = [...new Set(links.map((l) => l.article_id as string))].filter((id) => !have.has(id));
    if (older.length) stories.push(...(await this.db.prepare(`SELECT ${columns} FROM articles WHERE id IN ${IDS} AND +lifecycle IN ('active','ingested')`).bind(JSON.stringify(older)).all<any>()).results);
    const linked = new Set(links.map((l) => l.article_id));
    return { stories: stories.filter((s) => linked.has(s.id)), clusters, links };
  }

  /**
   * Runs a write to articles, story_clusters or cluster_articles, then makes every Worker reload them, even if it failed
   * part-way. Batches that changed no rows are skipped, so re-ingesting unchanged stories stays free of writes.
   */
  private async writeReadModel<T>(write: () => Promise<T>, changed: () => boolean = () => true): Promise<T> {
    let failed = true;
    try {
      const result = await write();
      failed = false;
      return result;
    } finally {
      this.readVersion = undefined;
      this.readModel = undefined;
      if (failed || changed()) await this.saveRuntimeSetting(READ_VERSION_KEY, crypto.randomUUID(), "system", new Date().toISOString());
    }
  }

  /** Returns how many rows changed; a result that does not say counts as one. */
  private async execBatch(stmts: D1Stmt[], chunkSize = 50): Promise<number> {
    let changed = 0;
    const count = (res: unknown) => { changed += Number((res as { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 1); };
    if (!stmts.length) return 0;
    if (this.db.batch) {
      for (let i = 0; i < stmts.length; i += chunkSize) {
        for (const res of ((await this.db.batch(stmts.slice(i, i + chunkSize))) as unknown[] | undefined) ?? [undefined]) count(res);
      }
    } else {
      for (const s of stmts) count(await s.run());
    }
    return changed;
  }

  protected async ensureRegistryRows() {
    if (!this.registry) return;
    // Saving an admin revision also writes these rows, so seeding would undo its edits (PRJ-5487).
    try {
      if (await this.db.prepare(`SELECT revision FROM source_registry_revisions LIMIT 1`).first()) return;
    } catch (err) {
      if (!/no such table/i.test(String((err as Error)?.message ?? err))) throw err;
    }
    const now = new Date().toISOString();
    const stmts: D1Stmt[] = [];
    for (const p of this.registry.publishers) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO publishers (id,name,homepage,ownership,ownership_type,region,language,verticals_json,trust_tier,attribution_text,notes,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, updated_at=excluded.updated_at WHERE publishers.name IS NOT excluded.name`,
          )
          .bind(p.id, p.name, p.homepage, p.ownership, p.ownershipType, p.region, p.language, JSON.stringify(p.verticals), p.trustTier, p.attributionText, p.notes ?? null, now, now),
      );
    }
    for (const f of this.registry.feeds) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO feeds (id,source_id,kind,url,enabled,requires_key,key_env,cadence_minutes,priority,licence_status,paywall,excerpt_limit,image_rights,attribution_text,tos_url,tos_checked_at,robots_status,region,language,query,notes,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at WHERE feeds.enabled IS NOT excluded.enabled`,
          )
          .bind(
            f.id, f.sourceId, f.kind, f.url, f.enabled ? 1 : 0, f.requiresKey ? 1 : 0, f.keyEnv ?? null, f.cadenceMinutes, f.priority, f.licenceStatus,
            f.paywall ? 1 : 0, f.excerptLimit, f.imageRights, f.attributionText, f.tosUrl ?? null, f.tosCheckedAt ?? null, f.robotsStatus, f.region, f.language,
            f.query ?? null, f.notes ?? null, now, now,
          ),
      );
    }
    await this.execBatch(stmts);
  }

  private prepareUpsertStory(s: Story): D1Stmt {
    const now = s.fetchedAt;
    return this.db
      .prepare(
        `INSERT INTO articles (id,source_id,feed_id,title,excerpt,url,canonical_url,guid,author,published_at,fetched_at,updated_at,language,topics_json,entities_json,rights_json,content_hash,simhash,cluster_id,duplicate_of,lifecycle,scores_json,explanation_json,created_at,updated_at_ts,first_seen_at,last_seen_at,language_confidence,language_low_confidence,language_method,provenance_json,geo_json,translation_json,uk_relevance_json,topic_labels_json,sentiment_json,satire_json,syndication_json,uk_calendar_hooks_json,personas_json,numeric_claims_json,fandom_json,novelty_json,ownership_json,visual_json,raw_hash)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title, excerpt=excluded.excerpt, language=excluded.language, topics_json=excluded.topics_json, content_hash=excluded.content_hash, simhash=excluded.simhash, updated_at=excluded.updated_at, cluster_id=excluded.cluster_id, duplicate_of=excluded.duplicate_of, lifecycle=excluded.lifecycle, scores_json=excluded.scores_json, explanation_json=excluded.explanation_json, updated_at_ts=excluded.updated_at_ts, last_seen_at=excluded.last_seen_at, language_confidence=excluded.language_confidence, language_low_confidence=excluded.language_low_confidence, language_method=excluded.language_method, provenance_json=excluded.provenance_json, geo_json=excluded.geo_json, translation_json=excluded.translation_json, uk_relevance_json=excluded.uk_relevance_json, entities_json=excluded.entities_json, topic_labels_json=excluded.topic_labels_json, sentiment_json=excluded.sentiment_json, satire_json=excluded.satire_json, syndication_json=excluded.syndication_json, uk_calendar_hooks_json=excluded.uk_calendar_hooks_json, personas_json=excluded.personas_json, numeric_claims_json=excluded.numeric_claims_json, fandom_json=excluded.fandom_json, novelty_json=excluded.novelty_json, ownership_json=excluded.ownership_json, visual_json=excluded.visual_json, raw_hash=excluded.raw_hash
         WHERE articles.content_hash IS NOT excluded.content_hash OR articles.title IS NOT excluded.title OR articles.excerpt IS NOT excluded.excerpt
            OR articles.cluster_id IS NOT excluded.cluster_id OR articles.duplicate_of IS NOT excluded.duplicate_of OR articles.lifecycle IS NOT excluded.lifecycle
            OR articles.updated_at IS NOT excluded.updated_at OR (articles.raw_hash IS NULL AND excluded.raw_hash IS NOT NULL)
            OR json_extract(articles.scores_json, '$.rubricVersion') IS NOT json_extract(excluded.scores_json, '$.rubricVersion') OR json_extract(articles.scores_json, '$.stale.since') IS NOT json_extract(excluded.scores_json, '$.stale.since')
            OR json_extract(articles.scores_json, '$.risk.score') IS NOT json_extract(excluded.scores_json, '$.risk.score')`,
      )
      .bind(
        s.id, s.sourceId, s.feedId, s.title, s.excerpt ?? null, s.url, s.canonicalUrl, s.guid ?? null, s.author ?? null, s.publishedAt ?? null, s.fetchedAt, s.updatedAt ?? null,
        s.language, JSON.stringify(s.topics), JSON.stringify(s.entities ?? []), JSON.stringify(s.rights), s.contentHash, s.simhash, s.clusterId ?? null, s.duplicateOf ?? null,
        s.lifecycle, s.scores ? JSON.stringify(s.scores) : null, s.explanation ? JSON.stringify(s.explanation) : null, now, now,
        s.firstSeenAt ?? now, s.lastSeenAt ?? now, s.languageConfidence ?? null, s.languageLowConfidence === undefined ? null : s.languageLowConfidence ? 1 : 0, s.languageMethod ?? null, s.provenance ? JSON.stringify(s.provenance) : null,
        s.geo ? JSON.stringify(s.geo) : null, s.translation ? JSON.stringify(s.translation) : null, s.ukRelevance ? JSON.stringify(s.ukRelevance) : null,
        s.topicLabels ? JSON.stringify(s.topicLabels) : null, s.sentiment ? JSON.stringify(s.sentiment) : null,
        s.satire ? JSON.stringify(s.satire) : null, s.syndication ? JSON.stringify(s.syndication) : null,
        s.ukCalendarHooks ? JSON.stringify(s.ukCalendarHooks) : null, s.personas ? JSON.stringify(s.personas) : null,
        s.numericClaims ? JSON.stringify(s.numericClaims) : null,
        s.fandom ? JSON.stringify(s.fandom) : null, s.novelty ? JSON.stringify(s.novelty) : null,
        s.ownership ? JSON.stringify(s.ownership) : null, s.visual ? JSON.stringify(s.visual) : null, s.rawHash ?? null,
      );
  }

  private prepareUpsertCluster(c: StoryCluster, repFetched: string, existing: any, now: string): D1Stmt {
    let summary = c.summary;
    let summaryAsOf = c.summaryAsOf ?? null;
    let summaryVersion = c.summaryVersion ?? null;
    let summaryMaterialHash = c.summaryMaterialHash ?? null;
    let summaryStale = c.summaryStale ? 1 : 0;
    let summaryStaleSince = c.summaryStaleSince ?? null;
    if (existing?.summary_material_hash && c.summaryMaterialHash && existing.summary_material_hash !== c.summaryMaterialHash) {
      summary = existing.summary;
      summaryAsOf = existing.summary_as_of ?? null;
      summaryVersion = existing.summary_version ?? null;
      summaryMaterialHash = existing.summary_material_hash;
      summaryStaleSince = existing.summary_stale ? (existing.summary_stale_since ?? now) : now;
      summaryStale = 1;
    }
    let bullets = c.bullets ? JSON.stringify(c.bullets) : null;
    let bulletsAsOf = c.bulletsAsOf ?? null;
    let bulletsVersion = c.bulletsVersion ?? null;
    let bulletsMaterialHash = c.bulletsMaterialHash ?? null;
    let bulletsStale = c.bulletsStale ? 1 : 0;
    let bulletsStaleSince = c.bulletsStaleSince ?? null;
    if (existing?.bullets_material_hash && c.bulletsMaterialHash && existing.bullets_material_hash !== c.bulletsMaterialHash) {
      bullets = existing.bullets_json;
      bulletsAsOf = existing.bullets_as_of ?? null;
      bulletsVersion = existing.bullets_version ?? null;
      bulletsMaterialHash = existing.bullets_material_hash;
      bulletsStaleSince = existing.bullets_stale ? (existing.bullets_stale_since ?? now) : now;
      bulletsStale = 1;
    }
    return this.db
      .prepare(
        `INSERT INTO story_clusters (id,representative_headline,representative_article_id,source_ids_json,first_seen_at,last_seen_at,topics_json,bias_json,scores_json,lifecycle,confidence,summary,created_at,updated_at,status_since,status_signals_json,summary_as_of,summary_version,summary_material_hash,summary_stale,summary_stale_since,keyphrases_json,topic_counts_json,bullets_json,bullets_as_of,bullets_version,bullets_material_hash,bullets_stale,bullets_stale_since,summary_variants_json,source_roles_json,syndication_groups_json,corroboration_credits,corroboration_json,angle_novelty_json,syndication_graph_json,grouping_json)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET representative_headline=excluded.representative_headline, representative_article_id=excluded.representative_article_id, source_ids_json=excluded.source_ids_json, last_seen_at=excluded.last_seen_at, topics_json=excluded.topics_json, bias_json=excluded.bias_json, scores_json=excluded.scores_json, lifecycle=excluded.lifecycle, confidence=excluded.confidence, summary=excluded.summary, updated_at=excluded.updated_at, status_since=excluded.status_since, status_signals_json=excluded.status_signals_json, summary_as_of=excluded.summary_as_of, summary_version=excluded.summary_version, summary_material_hash=excluded.summary_material_hash, summary_stale=excluded.summary_stale, summary_stale_since=excluded.summary_stale_since, keyphrases_json=excluded.keyphrases_json, topic_counts_json=excluded.topic_counts_json, bullets_json=excluded.bullets_json, bullets_as_of=excluded.bullets_as_of, bullets_version=excluded.bullets_version, bullets_material_hash=excluded.bullets_material_hash, bullets_stale=excluded.bullets_stale, bullets_stale_since=excluded.bullets_stale_since, summary_variants_json=excluded.summary_variants_json, source_roles_json=excluded.source_roles_json, syndication_groups_json=excluded.syndication_groups_json, corroboration_credits=excluded.corroboration_credits, corroboration_json=excluded.corroboration_json, angle_novelty_json=excluded.angle_novelty_json, syndication_graph_json=excluded.syndication_graph_json, grouping_json=excluded.grouping_json
         WHERE story_clusters.representative_headline IS NOT excluded.representative_headline OR story_clusters.representative_article_id IS NOT excluded.representative_article_id OR story_clusters.source_ids_json IS NOT excluded.source_ids_json OR story_clusters.topics_json IS NOT excluded.topics_json OR story_clusters.bias_json IS NOT excluded.bias_json OR story_clusters.lifecycle IS NOT excluded.lifecycle OR story_clusters.confidence IS NOT excluded.confidence OR story_clusters.summary IS NOT excluded.summary OR story_clusters.status_signals_json IS NOT excluded.status_signals_json OR story_clusters.summary_material_hash IS NOT excluded.summary_material_hash OR story_clusters.summary_stale IS NOT excluded.summary_stale OR story_clusters.keyphrases_json IS NOT excluded.keyphrases_json OR story_clusters.topic_counts_json IS NOT excluded.topic_counts_json OR story_clusters.bullets_material_hash IS NOT excluded.bullets_material_hash OR story_clusters.bullets_stale IS NOT excluded.bullets_stale OR story_clusters.summary_variants_json IS NOT excluded.summary_variants_json OR story_clusters.source_roles_json IS NOT excluded.source_roles_json OR story_clusters.syndication_groups_json IS NOT excluded.syndication_groups_json OR story_clusters.corroboration_credits IS NOT excluded.corroboration_credits OR story_clusters.corroboration_json IS NOT excluded.corroboration_json OR story_clusters.angle_novelty_json IS NOT excluded.angle_novelty_json OR story_clusters.syndication_graph_json IS NOT excluded.syndication_graph_json OR story_clusters.grouping_json IS NOT excluded.grouping_json`,
      )
      .bind(
        c.id, c.representativeHeadline, c.representativeArticleId, JSON.stringify(c.sourceIds), c.firstSeenAt, c.lastSeenAt, JSON.stringify(c.topics),
        JSON.stringify(c.bias), c.scores ? JSON.stringify(c.scores) : null, c.lifecycle, c.confidence, summary, repFetched, now,
        c.statusSince ?? null, c.statusSignals ? JSON.stringify(c.statusSignals) : null,
        summaryAsOf, summaryVersion, summaryMaterialHash, summaryStale, summaryStaleSince,
        c.keyphrases ? JSON.stringify(c.keyphrases) : null,
        c.topicCounts ? JSON.stringify(c.topicCounts) : null,
        bullets, bulletsAsOf, bulletsVersion, bulletsMaterialHash, bulletsStale, bulletsStaleSince,
        c.summaryVariants ? JSON.stringify(c.summaryVariants) : null,
        c.sourceRoles ? JSON.stringify(c.sourceRoles) : null,
        c.syndicationGroups ? JSON.stringify(c.syndicationGroups) : null,
        c.corroborationCredits ?? null,
        c.corroboration ? JSON.stringify(c.corroboration) : null,
        c.angleNovelty ? JSON.stringify(c.angleNovelty) : null,
        c.syndicationGraph ? JSON.stringify(c.syndicationGraph) : null,
        c.grouping ? JSON.stringify(c.grouping) : null,
      );
  }

  private async clusterWrites(clusters: StoryCluster[], stories: Story[]): Promise<ClusterWrites> {
    const out: ClusterWrites = { stmts: [], added: [], removed: [] };
    if (!clusters.length) return out;
    const now = new Date().toISOString();
    const fetchedById = new Map(stories.map((s) => [s.id, s.fetchedAt]));
    const { results: existingRows } = await this.db
      .prepare(
        `SELECT id, summary, summary_as_of, summary_version, summary_material_hash, summary_stale, summary_stale_since, bullets_json, bullets_as_of, bullets_version, bullets_material_hash, bullets_stale, bullets_stale_since FROM story_clusters`,
      )
      .all<any>();
    const existingById = new Map<string, any>(existingRows.map((r: any) => [r.id, r]));
    const { results: linkRows } = await this.db.prepare(`SELECT cluster_id, article_id FROM cluster_articles`).all<{ cluster_id: string; article_id: string }>();
    this.skipExistingLinks = new Set(linkRows.map((l) => `${l.cluster_id}\0${l.article_id}`));
    const clusterStmts: D1Stmt[] = [];
    const linkStmts: D1Stmt[] = [];
    for (const c of clusters) {
      const repFetched = fetchedById.get(c.representativeArticleId) ?? now;
      clusterStmts.push(this.prepareUpsertCluster(c, repFetched, existingById.get(c.id), now));
      for (const articleId of c.articleIds) {
        if (this.skipExistingLinks?.has(`${c.id}\0${articleId}`)) continue;
        out.added.push([c.id, articleId]);
        linkStmts.push(
          this.db.prepare(`INSERT OR IGNORE INTO cluster_articles (cluster_id, article_id, added_at) VALUES (?,?,?)`).bind(c.id, articleId, now),
        );
      }
    }
    // A story belongs to one cluster. Drop the links it left behind when it moved, or its old cluster keeps ranking it.
    const batchClusterIds = new Set(clusters.map((c) => c.id));
    const homeByStory = new Map(stories.filter((s) => s.clusterId && batchClusterIds.has(s.clusterId)).map((s) => [s.id, s.clusterId as string]));
    const linkedIn = new Map(clusters.map((c) => [c.id, new Set(c.articleIds)]));
    const staleStmts: D1Stmt[] = [];
    const staleLink = (clusterId: string, articleId: string) => {
      const home = homeByStory.get(articleId);
      return Boolean(home) && home !== clusterId && Boolean(linkedIn.get(home!)?.has(articleId));
    };
    const allLinks = new Set([...linkRows.map((l) => `${l.cluster_id}\0${l.article_id}`), ...clusters.flatMap((c) => c.articleIds.map((a) => `${c.id}\0${a}`))]);
    for (const key of allLinks) {
      const [clusterId, articleId] = key.split("\0");
      if (staleLink(clusterId, articleId)) {
        out.removed.push([clusterId, articleId]);
        staleStmts.push(this.db.prepare(`DELETE FROM cluster_articles WHERE cluster_id = ? AND article_id = ?`).bind(clusterId, articleId));
      }
    }
    out.stmts = [...clusterStmts, ...linkStmts, ...staleStmts];
    return out;
  }

  private async resolveStoryIds(stories: Story[], clusters: StoryCluster[]): Promise<{ stories: Story[]; clusters: StoryCluster[]; existingArticleIds: Set<string> }> {
    const { results: existingRows } = await this.db
      .prepare(`SELECT id, source_id, canonical_url FROM articles`)
      .all<{ id: string; source_id: string; canonical_url: string }>();
    const existingBySourceUrl = new Map<string, string>();
    const existingArticleIds = new Set<string>();
    for (const r of existingRows) {
      existingArticleIds.add(r.id);
      existingBySourceUrl.set(`${r.source_id}\0${r.canonical_url}`, r.id);
    }

    const idRemap = new Map<string, string>();
    const bySourceUrl = new Map<string, string>();
    for (const s of stories) {
      const key = `${s.sourceId}\0${s.canonicalUrl}`;
      const inBatch = bySourceUrl.get(key);
      if (inBatch) {
        if (inBatch !== s.id) idRemap.set(s.id, inBatch);
        continue;
      }
      const existingId = existingBySourceUrl.get(key);
      if (existingId && existingId !== s.id) {
        idRemap.set(s.id, existingId);
        bySourceUrl.set(key, existingId);
      } else {
        bySourceUrl.set(key, s.id);
      }
    }
    const resolveId = (id: string): string => {
      let cur = id;
      const seen = new Set<string>();
      while (idRemap.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = idRemap.get(cur)!;
      }
      return cur;
    };
    const dedupedStories = new Map<string, Story>();
    for (const s of stories) {
      const id = resolveId(s.id);
      if (dedupedStories.has(id)) continue;
      const rawDup = s.duplicateOf ? resolveId(s.duplicateOf) : null;
      const duplicateOf = rawDup && rawDup !== id ? rawDup : null;
      dedupedStories.set(id, id === s.id && duplicateOf === (s.duplicateOf ?? null) ? s : { ...s, id, duplicateOf });
    }
    const remappedClusters = clusters.map((c) => {
      const representativeArticleId = resolveId(c.representativeArticleId);
      const articleIds = Array.from(new Set(c.articleIds.map(resolveId)));
      return representativeArticleId === c.representativeArticleId && articleIds.length === c.articleIds.length && articleIds.every((id, i) => id === c.articleIds[i])
        ? c
        : { ...c, representativeArticleId, articleIds };
    });
    return { stories: Array.from(dedupedStories.values()), clusters: remappedClusters, existingArticleIds };
  }

  private storyWritesInFkOrder(stories: Story[], existingArticleIds: Set<string>): D1Stmt[] {
    const batchIds = new Set(stories.map((s) => s.id));
    const canonicalIds = new Set<string>();
    const pass1: D1Stmt[] = [];
    const pass2: D1Stmt[] = [];
    const deferredDupUpdates: D1Stmt[] = [];

    for (const s of stories) {
      if (!s.duplicateOf) {
        pass1.push(this.prepareUpsertStory(s));
        canonicalIds.add(s.id);
      }
    }
    for (const s of stories) {
      if (!s.duplicateOf) continue;
      const target = s.duplicateOf;
      if (canonicalIds.has(target) || existingArticleIds.has(target)) {
        pass2.push(this.prepareUpsertStory(s));
      } else if (batchIds.has(target)) {
        pass2.push(this.prepareUpsertStory({ ...s, duplicateOf: null }));
        deferredDupUpdates.push(this.db.prepare(`UPDATE articles SET duplicate_of = ? WHERE id = ?`).bind(target, s.id));
      } else {
        pass2.push(this.prepareUpsertStory({ ...s, duplicateOf: null }));
      }
    }

    return [...pass1, ...pass2, ...deferredDupUpdates];
  }

  /** Restores a backup in small batches: a whole dataset is too large for one. */
  async replaceDataset(stories: Story[], clusters: StoryCluster[]) {
    await this.ensureRegistryRows();
    const resolved = await this.resolveStoryIds(stories, clusters);
    let changed = 0;
    await this.writeReadModel(async () => {
      changed += await this.execBatch(this.storyWritesInFkOrder(resolved.stories, resolved.existingArticleIds));
      changed += await this.execBatch((await this.clusterWrites(resolved.clusters, resolved.stories)).stmts);
    }, () => changed > 0);
  }

  /**
   * Saves everything in one transaction: a run that dies part-way changes nothing (PRJ-6082). With `edition`, the rows it
   * replaces are kept so `rollbackEditions` can put them back.
   */
  async upsertStoriesAndClusters(stories: Story[], clusters: StoryCluster[], edition?: { editionId: string; createdAt: string }) {
    await this.ensureRegistryRows();
    const resolved = await this.resolveStoryIds(stories, clusters);
    let changed = 0;
    await this.writeReadModel(async () => {
      const links = await this.clusterWrites(resolved.clusters, resolved.stories);
      const stmts = [...this.storyWritesInFkOrder(resolved.stories, resolved.existingArticleIds), ...links.stmts];
      const pictures = picturesOf(resolved.stories);
      if (pictures.length) {
        stmts.push(
          this.db
            .prepare(`INSERT OR IGNORE INTO picture_first_seen (fingerprint, story_id, source_id, published_at) SELECT json_extract(value,'$.fingerprint'), json_extract(value,'$.storyId'), json_extract(value,'$.sourceId'), json_extract(value,'$.publishedAt') FROM json_each(?) ORDER BY key`)
            .bind(JSON.stringify(pictures)),
        );
      }
      if (edition && stmts.length) stmts.unshift(...this.keepForRollback(edition, resolved.stories, resolved.clusters, links));
      changed += await this.execBatch(stmts, stmts.length);
    }, () => changed > 0);
  }

  /** Runs inside the publishing transaction, before the new rows are written. */
  private keepForRollback(edition: { editionId: string; createdAt: string }, stories: Story[], clusters: StoryCluster[], links: ClusterWrites): D1Stmt[] {
    const { editionId, createdAt } = edition;
    const rows = (kind: "story" | "cluster", table: string, columns: string[], ids: string[]) => [
      this.db.prepare(`INSERT INTO read_model_edition_rows (edition_id, kind, row_id, before_json) SELECT ?, '${kind}', t.id, ${rowAsJson(columns)} FROM ${table} t WHERE t.id IN (SELECT value FROM json_each(?))`).bind(editionId, JSON.stringify(ids)),
      this.db.prepare(`INSERT INTO read_model_edition_rows (edition_id, kind, row_id, before_json) SELECT DISTINCT ?, '${kind}', j.value, NULL FROM json_each(?) j WHERE j.value NOT IN (SELECT id FROM ${table})`).bind(editionId, JSON.stringify(ids)),
    ];
    return [
      this.db.prepare(`INSERT INTO read_model_editions (edition_id, created_at, stories, clusters) VALUES (?,?,?,?)`).bind(editionId, createdAt, stories.length, clusters.length),
      ...rows("story", "articles", STORY_UNDO_COLUMNS, stories.map((s) => s.id)),
      ...rows("cluster", "story_clusters", CLUSTER_UNDO_COLUMNS, clusters.map((c) => c.id)),
      this.db.prepare(`INSERT OR IGNORE INTO read_model_edition_rows (edition_id, kind, row_id, before_json) SELECT ?, 'link_added', j.value, NULL FROM json_each(?) j`).bind(editionId, JSON.stringify(links.added.map((l) => JSON.stringify(l)))),
      this.db.prepare(`INSERT OR IGNORE INTO read_model_edition_rows (edition_id, kind, row_id, before_json) SELECT ?, 'link_removed', json_array(cluster_id, article_id), json_array(added_at) FROM cluster_articles WHERE json_array(cluster_id, article_id) IN (SELECT value FROM json_each(?))`).bind(editionId, JSON.stringify(links.removed.map((l) => JSON.stringify(l)))),
      this.db.prepare(`DELETE FROM read_model_edition_rows WHERE edition_id NOT IN (SELECT edition_id FROM read_model_editions ORDER BY created_at DESC, edition_id DESC LIMIT ${EDITIONS_KEPT})`),
      this.db.prepare(`DELETE FROM read_model_editions WHERE edition_id NOT IN (SELECT edition_id FROM read_model_editions ORDER BY created_at DESC, edition_id DESC LIMIT ${EDITIONS_KEPT})`),
    ];
  }

  readonly rankings: RankingStore = {
    readVersion: async () => String((await this.getRuntimeSetting(READ_VERSION_KEY)) ?? "0"),
    get: async (preset, stateKey, sinceIso) => {
      const { results } = await this.db
        .prepare(
          `SELECT body FROM ranking_snapshot_parts WHERE snapshot_id = (
             SELECT snapshot_id FROM ranking_snapshots WHERE preset = ? AND state_key = ? AND created_at >= ? ORDER BY created_at DESC, snapshot_id DESC LIMIT 1
           ) ORDER BY part`,
        )
        .bind(preset, stateKey, sinceIso)
        .all<{ body: string }>();
      return results.length ? (JSON.parse(await unpackText(results.map((r) => r.body).join(""))) as RankingSnapshot) : null;
    },
    save: async (snapshots) => {
      if (!snapshots.length) return;
      const stmts: D1Stmt[] = [];
      for (const s of snapshots) {
        stmts.push(
          this.db.prepare(`DELETE FROM ranking_snapshot_parts WHERE snapshot_id IN (SELECT snapshot_id FROM ranking_snapshots WHERE preset = ?)`).bind(s.preset),
          this.db
            .prepare(`INSERT INTO ranking_snapshots (snapshot_id, preset, state_key, created_at, built_by, duration_ms, candidates, ranked, excluded, preset_version) VALUES (?,?,?,?,?,?,?,?,?,?)`)
            .bind(s.snapshotId, s.preset, s.stateKey, s.createdAt, s.builtBy, s.durationMs, s.candidates, s.ranked, s.excluded, s.presetVersion),
          ...cutText(await packText(JSON.stringify(s))).map((body, part) => this.db.prepare(`INSERT INTO ranking_snapshot_parts (snapshot_id, part, body) VALUES (?,?,?)`).bind(s.snapshotId, part, body)),
        );
      }
      const weekAgo = new Date(Date.parse(snapshots[0].createdAt) - 7 * 86400_000).toISOString();
      stmts.push(this.db.prepare(`DELETE FROM ranking_snapshots WHERE created_at < ?`).bind(weekAgo));
      await this.execBatch(stmts, stmts.length);
    },
    runs: async (limit) => {
      const { results } = await this.db.prepare(`SELECT * FROM ranking_snapshots ORDER BY created_at DESC, preset LIMIT ?`).bind(limit).all<any>();
      return results.map((r) => ({ snapshotId: r.snapshot_id, preset: r.preset, stateKey: r.state_key, createdAt: r.created_at, builtBy: r.built_by, durationMs: r.duration_ms, candidates: r.candidates, ranked: r.ranked, excluded: r.excluded, presetVersion: r.preset_version }));
    },
  };

  async listEditions(): Promise<EditionRecord[]> {
    const { results } = await this.db.prepare(`SELECT * FROM read_model_editions ORDER BY created_at DESC, edition_id DESC`).all<any>();
    return results.map((r) => ({ editionId: r.edition_id, createdAt: r.created_at, stories: r.stories, clusters: r.clusters, rolledBackAt: r.rolled_back_at ?? null, rolledBackBy: r.rolled_back_by ?? null }));
  }

  /**
   * Undoes these editions, newest first, in one transaction. Existing rows go back to what they were, and rows the edition
   * added are archived, because claims and feedback may point at them. Removed or quarantined stories stay that way.
   */
  async rollbackEditions(editionIds: string[], by: string, atIso: string): Promise<void> {
    // Editions saved before 30 December 2026 did not keep these two, and neither may be empty.
    const added = new Set(["language", "topics_json"]);
    const old = (table: string, c: string) => (added.has(c) ? `COALESCE(json_extract(r.before_json, '$.${c}'), ${table}.${c})` : `json_extract(r.before_json, '$.${c}')`);
    const restore = (table: string, columns: string[]) => `UPDATE ${table} SET ${columns.map((c) => `${c} = ${old(table, c)}`).join(", ")} FROM read_model_edition_rows r WHERE r.edition_id = ? AND r.kind = ? AND r.row_id = ${table}.id AND r.before_json IS NOT NULL AND ${table}.lifecycle NOT IN ('takedown','quarantined')`;
    const hide = (table: string) => `UPDATE ${table} SET lifecycle = 'archived' WHERE lifecycle NOT IN ('takedown','quarantined') AND id IN (SELECT row_id FROM read_model_edition_rows WHERE edition_id = ? AND kind = ? AND before_json IS NULL)`;
    const stmts = editionIds.flatMap((id) => [
      this.db.prepare(restore("articles", STORY_UNDO_COLUMNS)).bind(id, "story"),
      this.db.prepare(hide("articles")).bind(id, "story"),
      this.db.prepare(restore("story_clusters", CLUSTER_UNDO_COLUMNS)).bind(id, "cluster"),
      this.db.prepare(hide("story_clusters")).bind(id, "cluster"),
      this.db.prepare(`DELETE FROM cluster_articles WHERE (cluster_id, article_id) IN (SELECT json_extract(row_id, '$[0]'), json_extract(row_id, '$[1]') FROM read_model_edition_rows WHERE edition_id = ? AND kind = 'link_added')`).bind(id),
      this.db.prepare(`INSERT OR IGNORE INTO cluster_articles (cluster_id, article_id, added_at) SELECT c.id, a.id, json_extract(r.before_json, '$[0]') FROM read_model_edition_rows r JOIN story_clusters c ON c.id = json_extract(r.row_id, '$[0]') JOIN articles a ON a.id = json_extract(r.row_id, '$[1]') WHERE r.edition_id = ? AND r.kind = 'link_removed'`).bind(id),
      this.db.prepare(`UPDATE read_model_editions SET rolled_back_at = ?, rolled_back_by = ? WHERE edition_id = ?`).bind(atIso, by, id),
    ]);
    await this.writeReadModel(() => this.execBatch(stmts, stmts.length));
  }

  async getStory(id: string) {
    const r = await this.db.prepare(`SELECT * FROM articles WHERE id = ?`).bind(id).first<any>();
    return r ? rowToStory(r) : undefined;
  }

  async listStoriesFromArchive(hashes: string[]): Promise<Story[]> {
    if (!hashes.length) return [];
    const { results } = await this.db.prepare(`SELECT * FROM articles WHERE raw_hash IN ${IDS}`).bind(JSON.stringify([...new Set(hashes)])).all<any>();
    return results.map(rowToStory);
  }

  /**
   * The conditions are checked again here, because a story can be removed or updated after it was compared.
   * `updated_at_ts` stays as it is: moving it would list the change as the outlet editing its headline.
   */
  async applyReplay(stories: Story[]): Promise<number> {
    const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));
    if (!stories.length) return 0;
    const statements = () => stories.map((s) =>
        this.db
          .prepare(
            `UPDATE articles SET title=?, excerpt=?, language=?, content_hash=?, simhash=?, topics_json=?, topic_labels_json=?, entities_json=?, sentiment_json=?, satire_json=?, syndication_json=?, geo_json=?, uk_relevance_json=?, numeric_claims_json=?, personas_json=?, uk_calendar_hooks_json=?
             WHERE id = ? AND raw_hash = ? AND lifecycle IN ('active','ingested')`,
          )
          .bind(
            s.title, s.excerpt ?? null, s.language, s.contentHash, s.simhash, JSON.stringify(s.topics), json(s.topicLabels), JSON.stringify(s.entities ?? []), json(s.sentiment), json(s.satire), json(s.syndication), json(s.geo),
            json(s.ukRelevance), json(s.numericClaims), json(s.personas), json(s.ukCalendarHooks), s.id, s.rawHash ?? null,
          ),
      );
    let changed = 0;
    await this.writeReadModel(async () => {
      changed = await this.execBatch(statements());
    }, () => changed > 0);
    return changed;
  }

  async getStories(ids: string[]) {
    if (!ids.length) return [];
    const { results } = await this.db.prepare(`SELECT * FROM articles WHERE id IN ${IDS}`).bind(JSON.stringify([...new Set(ids)])).all<any>();
    const byId = new Map(results.map((r) => [r.id as string, rowToStory(r)]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  async findClusterIds(text: string, mode: "all" | "any"): Promise<string[] | null> {
    return this.searchDb ? searchIndex(this.searchDb, text, mode) : null;
  }

  async storageBytes(): Promise<number | null> {
    const res = (await this.db.prepare(`SELECT 1`).all<any>()) as { meta?: { size_after?: number } };
    return res.meta?.size_after ?? null;
  }

  async searchText(): Promise<SearchText[]> {
    const [clusters, links, stories] = await Promise.all([this.readModelRows<any>("clusters"), this.readModelRows<any>("links"), this.readModelRows<any>("stories")]);
    let texts = searchTexts.get(stories);
    if (!texts) {
      const byId = new Map(stories.map((s) => [s.id, { id: s.id as string, title: s.title as string, excerpt: (s.excerpt ?? null) as string | null, sourceId: s.source_id as string, author: (s.author ?? null) as string | null, guid: (s.guid ?? null) as string | null, publishedAt: (s.published_at ?? null) as string | null, fetchedAt: s.fetched_at as string, clusterId: (s.cluster_id ?? null) as string | null }]));
      const listed = new Map<string, string[]>();
      for (const l of links) {
        const ids = listed.get(l.cluster_id);
        if (ids) ids.push(l.article_id);
        else listed.set(l.cluster_id, [l.article_id]);
      }
      const members = ownMembers(clusters.map((c) => ({ id: c.id, lastSeenAt: c.last_seen_at, articleIds: listed.get(c.id) ?? [] })), byId);
      texts = clusters.map((c) => {
        const group = { id: c.id, representativeHeadline: c.representative_headline, summary: c.summary, topics: JSON.parse(c.topics_json ?? "[]"), sourceIds: JSON.parse(c.source_ids_json ?? "[]"), representativeArticleId: c.representative_article_id, lastSeenAt: c.last_seen_at, lifecycle: c.lifecycle };
        return { group, members: members.get(c.id) ?? [], listed: listed.get(c.id)?.length ?? 0, letters: searchLetters(group, members.get(c.id) ?? []) };
      });
      searchTexts.set(stories, texts);
    }
    return texts;
  }

  async listLiveGroups(ids: Set<string>) {
    const [clusters, links, stories] = await Promise.all([this.readModelRows<any>("clusters"), this.readModelRows<any>("links"), this.readModelRows<any>("stories")]);
    const own = links.filter((l) => ids.has(l.cluster_id));
    const wanted = new Set(own.map((l) => l.article_id));
    return { clusters: this.withMembers(clusters.filter((c) => ids.has(c.id)), own), stories: stories.filter((s) => wanted.has(s.id)).map(rowToStory) };
  }

  async listStories(filter: StoryFilter = {}) {
    const read = async (columns: string, where: string, ...values: unknown[]) =>
      (await this.db.prepare(`SELECT ${columns} FROM articles WHERE ${where} AND +lifecycle IN ('active','ingested')`).bind(...values).all<any>()).results.map(rowToStory);
    if (filter.ids) return filter.ids.length ? read("*", `id IN ${IDS}`, JSON.stringify([...new Set(filter.ids)])) : [];
    if (filter.sourceId) return read("*", "source_id = ?", filter.sourceId);
    if (filter.copiesOf) return filter.copiesOf.length ? read("*", `duplicate_of IN ${IDS}`, JSON.stringify([...new Set(filter.copiesOf)])) : [];
    if (filter.headlineHas) {
      const words = filter.headlineHas.words.slice(0, 20).map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`);
      return words.length ? read("*", `published_at >= ? AND (${words.map(() => "title LIKE ? ESCAPE '\\'").join(" OR ")})`, filter.headlineHas.since, ...words) : [];
    }
    if (filter.from) return read("*", `source_id IN ${IDS} AND COALESCE(published_at, fetched_at) >= ?`, JSON.stringify(filter.from.sourceIds), filter.from.since);
    if (filter.outline) return read("id, source_id, feed_id, title, url, canonical_url, published_at, fetched_at, cluster_id, duplicate_of, lifecycle, language, content_hash, simhash, '{}' AS rights_json", "1 = 1");
    const rows = await this.readModelRows<any>("stories");
    return rows.map(rowToStory);
  }

  /** Every story in a group that gained one since `sinceIso`, for matching new stories against (PRJ-6079). */
  async listStoriesInRecentGroups(sinceIso: string): Promise<Story[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM articles WHERE cluster_id IN (SELECT cluster_id FROM articles WHERE COALESCE(published_at, fetched_at) >= ? AND lifecycle IN ('active', 'ingested') AND cluster_id IS NOT NULL)`,
      )
      .bind(sinceIso)
      .all<any>();
    return results.map(rowToStory);
  }

  async deleteStory(id: string): Promise<void> {
    await this.writeReadModel(async () => {
      await this.db.prepare(`DELETE FROM cluster_articles WHERE article_id = ?`).bind(id).run();
      await this.db.prepare(`DELETE FROM articles WHERE id = ?`).bind(id).run();
    });
  }

  private clusterFromRow(r: any, articleIds: string[]): StoryCluster {
    return {
      id: r.id,
      representativeHeadline: r.representative_headline,
      representativeArticleId: r.representative_article_id,
      articleIds,
      sourceIds: JSON.parse(r.source_ids_json ?? "[]"),
      firstSeenAt: r.first_seen_at,
      lastSeenAt: r.last_seen_at,
      topics: JSON.parse(r.topics_json ?? "[]"),
      bias: JSON.parse(r.bias_json),
      scores: r.scores_json ? JSON.parse(r.scores_json) : undefined,
      lifecycle: r.lifecycle,
      confidence: r.confidence,
      summary: r.summary,
      ...(r.status_since ? { statusSince: r.status_since } : {}),
      ...(r.status_signals_json ? { statusSignals: JSON.parse(r.status_signals_json) } : {}),
      ...(r.summary_as_of ? { summaryAsOf: r.summary_as_of } : {}),
      ...(r.summary_version ? { summaryVersion: r.summary_version } : {}),
      ...(r.summary_material_hash ? { summaryMaterialHash: r.summary_material_hash } : {}),
      summaryStale: Boolean(r.summary_stale),
      ...(r.summary_stale_since ? { summaryStaleSince: r.summary_stale_since } : {}),
      ...(r.keyphrases_json ? { keyphrases: JSON.parse(r.keyphrases_json) } : {}),
      ...(r.topic_counts_json ? { topicCounts: JSON.parse(r.topic_counts_json) } : {}),
      ...(r.bullets_json ? { bullets: JSON.parse(r.bullets_json) } : {}),
      ...(r.bullets_as_of ? { bulletsAsOf: r.bullets_as_of } : {}),
      ...(r.bullets_version ? { bulletsVersion: r.bullets_version } : {}),
      ...(r.bullets_material_hash ? { bulletsMaterialHash: r.bullets_material_hash } : {}),
      bulletsStale: Boolean(r.bullets_stale),
      ...(r.bullets_stale_since ? { bulletsStaleSince: r.bullets_stale_since } : {}),
      ...(r.summary_variants_json ? { summaryVariants: JSON.parse(r.summary_variants_json) } : {}),
      ...(r.source_roles_json ? { sourceRoles: JSON.parse(r.source_roles_json) } : {}),
      ...(r.syndication_groups_json ? { syndicationGroups: JSON.parse(r.syndication_groups_json) } : {}),
      ...(r.corroboration_credits !== null && r.corroboration_credits !== undefined ? { corroborationCredits: Number(r.corroboration_credits) } : {}),
      ...(r.corroboration_json ? { corroboration: JSON.parse(r.corroboration_json) } : {}),
      ...(r.angle_novelty_json ? { angleNovelty: JSON.parse(r.angle_novelty_json) } : {}),
      ...(r.syndication_graph_json ? { syndicationGraph: JSON.parse(r.syndication_graph_json) } : {}),
      ...(r.grouping_json ? { grouping: JSON.parse(r.grouping_json) } : {}),
    };
  }

  async getCluster(id: string) {
    const r = await this.db.prepare(`SELECT * FROM story_clusters WHERE id = ?`).bind(id).first<any>();
    if (!r) return undefined;
    const { results } = await this.db.prepare(`SELECT article_id FROM cluster_articles WHERE cluster_id = ? ORDER BY added_at`).bind(id).all<{ article_id: string }>();
    return this.clusterFromRow(r, results.map((x) => x.article_id));
  }

  async findClusterForStory(storyId: string) {
    const r = await this.db
      .prepare(`SELECT ca.cluster_id AS id FROM cluster_articles ca JOIN story_clusters sc ON sc.id = ca.cluster_id WHERE ca.article_id = ? ORDER BY sc.last_seen_at DESC, sc.id LIMIT 1`)
      .bind(storyId)
      .first<{ id: string }>();
    return r ? this.getCluster(r.id) : undefined;
  }

  async listClusters(filter: Omit<StoryFilter, "sourceId"> = {}) {
    if (filter.ids || filter.outline) {
      const ids = filter.ids ? [JSON.stringify([...new Set(filter.ids)])] : [];
      const rows = async (sql: string) => (await this.db.prepare(sql).bind(...ids).all<any>()).results;
      const [clusters, links] = await Promise.all([
        rows(filter.ids ? `SELECT * FROM story_clusters WHERE id IN ${IDS}` : `SELECT id, representative_headline, representative_article_id, first_seen_at, last_seen_at, lifecycle, confidence, summary, '{}' AS bias_json FROM story_clusters`),
        rows(`SELECT cluster_id, article_id FROM cluster_articles${filter.ids ? ` WHERE cluster_id IN ${IDS}` : ""} ORDER BY added_at`),
      ]);
      return this.withMembers(clusters, links);
    }
    // Bulk-load cluster members in 2 queries total (avoids N+1 reads on the hot feed path, PRJ-6102).
    const results = await this.readModelRows<any>("clusters");
    return this.withMembers(results, await this.readModelRows<{ cluster_id: string; article_id: string }>("links"));
  }

  private withMembers(results: readonly any[], links: readonly { cluster_id: string; article_id: string }[]): StoryCluster[] {
    const byCluster = new Map<string, string[]>();
    for (const l of links) {
      const arr = byCluster.get(l.cluster_id) ?? [];
      arr.push(l.article_id);
      byCluster.set(l.cluster_id, arr);
    }
    return results.map((r) => this.clusterFromRow(r, byCluster.get(r.id) ?? []));
  }

  async countActiveClaims() {
    const r = await this.db.prepare(`SELECT COUNT(*) AS n FROM claims WHERE status = 'active'`).first<{ n: number }>();
    return Number(r?.n ?? 0);
  }

  async setClusterLifecycle(clusterId: string, lifecycle: StoryCluster["lifecycle"]) {
    const now = new Date().toISOString();
    await this.writeReadModel(() => this.db.prepare(`UPDATE story_clusters SET lifecycle = ?, status_since = ?, updated_at = ? WHERE id = ?`).bind(lifecycle, now, now, clusterId).run());
  }

  async setClusterSummary(
    clusterId: string,
    patch: {
      summary: string;
      summaryAsOf: string;
      summaryVersion: string;
      summaryMaterialHash: string;
      summaryStale: false;
      summaryStaleSince: null;
    },
  ) {
    const now = new Date().toISOString();
    await this.writeReadModel(() => this.db
      .prepare(
        `UPDATE story_clusters SET summary = ?, summary_as_of = ?, summary_version = ?, summary_material_hash = ?, summary_stale = 0, summary_stale_since = NULL, updated_at = ? WHERE id = ?`,
      )
      .bind(patch.summary, patch.summaryAsOf, patch.summaryVersion, patch.summaryMaterialHash, now, clusterId)
      .run());
  }

  async setClusterBullets(
    clusterId: string,
    patch: {
      bullets: NonNullable<StoryCluster["bullets"]>;
      bulletsAsOf: string;
      bulletsVersion: string;
      bulletsMaterialHash: string;
      bulletsStale: false;
      bulletsStaleSince: null;
    },
  ) {
    const now = new Date().toISOString();
    await this.writeReadModel(() => this.db
      .prepare(
        `UPDATE story_clusters SET bullets_json = ?, bullets_as_of = ?, bullets_version = ?, bullets_material_hash = ?, bullets_stale = 0, bullets_stale_since = NULL, updated_at = ? WHERE id = ?`,
      )
      .bind(JSON.stringify(patch.bullets), patch.bulletsAsOf, patch.bulletsVersion, patch.bulletsMaterialHash, now, clusterId)
      .run());
  }

  async saveClusterMerge(record: ClusterMergeRecord) {
    await this.db
      .prepare(
        `INSERT INTO cluster_merges (merge_id, from_cluster_id, to_cluster_id, pair_key, status, record_json, created_at, reverted_at)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(merge_id) DO UPDATE SET status=excluded.status, record_json=excluded.record_json, reverted_at=excluded.reverted_at`,
      )
      .bind(record.mergeId, record.fromClusterId, record.toClusterId, record.pairKey, record.status, JSON.stringify(record), record.createdAt, record.revertedAt ?? null)
      .run();
  }

  async updateClusterMerge(mergeId: string, patch: Partial<ClusterMergeRecord>) {
    const existing = await this.getClusterMerge(mergeId);
    if (!existing) return;
    await this.saveClusterMerge({ ...existing, ...patch });
  }

  async getClusterMerge(mergeId: string) {
    const r = await this.db.prepare(`SELECT record_json FROM cluster_merges WHERE merge_id = ?`).bind(mergeId).first<any>();
    return r ? (JSON.parse(r.record_json) as ClusterMergeRecord) : undefined;
  }

  async listClusterMerges() {
    const { results } = await this.db.prepare(`SELECT record_json FROM cluster_merges ORDER BY created_at ASC, merge_id ASC`).all<any>();
    return results.map((r) => JSON.parse(r.record_json) as ClusterMergeRecord);
  }

  async saveCannotLink(record: CannotLinkRecord) {
    await this.db
      .prepare(`INSERT OR REPLACE INTO cluster_cannot_links (pair_key, merge_id, created_at, created_by) VALUES (?,?,?,?)`)
      .bind(record.pairKey, record.mergeId, record.createdAt, record.createdBy)
      .run();
  }

  async listCannotLinks() {
    const { results } = await this.db.prepare(`SELECT pair_key, merge_id, created_at, created_by FROM cluster_cannot_links ORDER BY created_at ASC`).all<any>();
    return results.map((r) => ({ pairKey: r.pair_key, mergeId: r.merge_id, createdAt: r.created_at, createdBy: r.created_by })) as CannotLinkRecord[];
  }

  async saveLabelOverride(record: LabelOverrideRecord) {
    await this.db
      .prepare(
        `INSERT INTO label_overrides (override_id, target_type, story_id, cluster_id, status, record_json, created_at, expires_at)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(override_id) DO UPDATE SET status=excluded.status, record_json=excluded.record_json, expires_at=excluded.expires_at`,
      )
      .bind(record.overrideId, record.targetType, record.storyId, record.clusterId, record.status, JSON.stringify(record), record.createdAt, record.expiresAt)
      .run();
  }

  async updateLabelOverride(overrideId: string, patch: Partial<LabelOverrideRecord>) {
    const all = await this.listLabelOverrides();
    const existing = all.find((o) => o.overrideId === overrideId);
    if (!existing) return;
    await this.saveLabelOverride({ ...existing, ...patch });
  }

  async listLabelOverrides() {
    const { results } = await this.db.prepare(`SELECT record_json FROM label_overrides ORDER BY created_at ASC, override_id ASC`).all<any>();
    return results.map((r) => JSON.parse(r.record_json) as LabelOverrideRecord);
  }

  async getDailyUsage(agent: string, day: string, metric: string) {
    const r = await this.db.prepare(`SELECT count FROM daily_usage WHERE agent = ? AND day = ? AND metric = ?`).bind(agent, day, metric).first<{ count: number }>();
    return Number(r?.count ?? 0);
  }

  async incrementDailyUsage(agent: string, day: string, metric: string) {
    const now = new Date().toISOString();
    await this.db.prepare(`INSERT OR IGNORE INTO daily_usage (agent, day, metric, count, updated_at) VALUES (?,?,?,0,?)`).bind(agent, day, metric, now).run();
    await this.db.prepare(`UPDATE daily_usage SET count = count + 1, updated_at = ? WHERE agent = ? AND day = ? AND metric = ?`).bind(now, agent, day, metric).run();
    return this.getDailyUsage(agent, day, metric);
  }

  async getClaim(claimId: string) {
    const r = await this.db.prepare(`SELECT * FROM claims WHERE claim_id = ?`).bind(claimId).first<any>();
    return r ? rowToClaim(r) : undefined;
  }

  async getActiveClaimForStory(storyId: string, clusterId?: string | null) {
    const r = await this.db
      .prepare(`SELECT * FROM claims WHERE status = 'active' AND (story_id = ?1 OR cluster_id = ?2) ORDER BY story_id = ?1 DESC LIMIT 1`)
      .bind(storyId, clusterId ?? null)
      .first<any>();
    return r ? rowToClaim(r) : undefined;
  }

  async listCoveringClaims(sinceIso: string) {
    const { results } = await this.db.prepare(`SELECT * FROM claims WHERE status = 'active' OR (status = 'converted' AND created_at >= ?) ORDER BY created_at`).bind(sinceIso).all<any>();
    return results.map(rowToClaim);
  }

  async moveActiveClaims(storyIds: string[], clusterId: string) {
    // If both events are claimed, the claim stays where it is until it ends.
    if (storyIds.length) await this.db.prepare(`UPDATE OR IGNORE claims SET cluster_id = ? WHERE status = 'active' AND story_id IN (SELECT value FROM json_each(?))`).bind(clusterId, JSON.stringify(storyIds)).run();
  }

  async saveClaim(claim: Claim) {
    try {
      await this.db
        .prepare(`INSERT INTO claims (claim_id,story_id,cluster_id,agent,intent,status,created_at,expires_at,released_at,idempotency_key,nudged_at,last_heartbeat_at,target_slot,agent_profile_json,request_id,caption,caption_version,caption_updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(
          claim.claimId,
          claim.storyId,
          claim.clusterId,
          claim.agent,
          claim.intent,
          claim.status,
          claim.createdAt,
          claim.expiresAt,
          claim.releasedAt ?? null,
          claim.idempotencyKey ?? null,
          claim.nudgedAt ?? null,
          claim.lastHeartbeatAt ?? null,
          claim.targetSlot ?? null,
          claim.agentProfile ? JSON.stringify(claim.agentProfile) : null,
          claim.requestId ?? null,
          claim.caption ?? null,
          claim.captionVersion ?? null,
          claim.captionUpdatedAt ?? null,
        )
        .run();
    } catch (err) {
      if (String((err as Error)?.message ?? err).includes("UNIQUE")) throw new Error("CLAIM_CONFLICT");
      throw err;
    }
  }

  async updateClaim(claim: Claim) {
    await this.db
      .prepare(`UPDATE claims SET status = ?, expires_at = ?, released_at = ?, nudged_at = ?, last_heartbeat_at = ?, target_slot = ?, agent_profile_json = ?, caption = ?, caption_version = ?, caption_updated_at = ? WHERE claim_id = ?`)
      .bind(
        claim.status,
        claim.expiresAt,
        claim.releasedAt ?? null,
        claim.nudgedAt ?? null,
        claim.lastHeartbeatAt ?? null,
        claim.targetSlot ?? null,
        claim.agentProfile ? JSON.stringify(claim.agentProfile) : null,
        claim.caption ?? null,
        claim.captionVersion ?? null,
        claim.captionUpdatedAt ?? null,
        claim.claimId,
      )
      .run();
  }

  async listClaimsByAgent(agent: string, includeInactive: boolean) {
    const sql = includeInactive ? `SELECT * FROM claims WHERE agent = ? ORDER BY created_at DESC LIMIT 100` : `SELECT * FROM claims WHERE agent = ? AND status = 'active' ORDER BY created_at DESC LIMIT 100`;
    const { results } = await this.db.prepare(sql).bind(agent).all<any>();
    return results.map(rowToClaim);
  }

  async listActiveClaims() {
    const { results } = await this.db.prepare(`SELECT * FROM claims WHERE status = 'active' ORDER BY expires_at ASC LIMIT 500`).all<any>();
    return results.map(rowToClaim);
  }

  async listAllClaims() {
    const { results } = await this.db.prepare(`SELECT * FROM claims ORDER BY created_at ASC, claim_id ASC LIMIT 5000`).all<any>();
    return results.map(rowToClaim);
  }

  async expireClaims(nowIso: string) {
    await this.db.prepare(`UPDATE claims SET status = 'expired' WHERE status = 'active' AND expires_at <= ?`).bind(nowIso).run();
  }

  async countActiveClaimsByAgent(agent: string) {
    const r = await this.db.prepare(`SELECT COUNT(*) AS n FROM claims WHERE agent = ? AND status = 'active'`).bind(agent).first<{ n: number }>();
    return Number(r?.n ?? 0);
  }

  async addFeedback(f: Feedback) {
    await this.db
      .prepare(`INSERT INTO feedback (feedback_id,story_id,claim_id,agent,reason_code,outcome,posted_url,note,created_at,idempotency_key,angle_id,angle_outcome,rejection_reason,brief_version,caption_variant_id,caption_style) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(
        f.feedbackId,
        f.storyId,
        f.claimId ?? null,
        f.agent,
        f.reasonCode,
        f.outcome ?? null,
        f.postedUrl ?? null,
        f.note ?? null,
        f.createdAt,
        null,
        f.angleId ?? null,
        f.angleOutcome ?? null,
        f.rejectionReason ?? null,
        f.briefVersion ?? null,
        f.captionVariantId ?? null,
        f.captionStyle ?? null,
      )
      .run();
  }

  async listFeedback(storyId?: string) {
    const { results } = storyId
      ? await this.db.prepare(`SELECT * FROM feedback WHERE story_id = ? ORDER BY created_at DESC LIMIT 100`).bind(storyId).all<any>()
      : await this.db.prepare(`SELECT * FROM feedback ORDER BY created_at DESC LIMIT 1000`).all<any>();
    return results.map((r: any) => ({
      feedbackId: r.feedback_id, storyId: r.story_id, claimId: r.claim_id ?? undefined, agent: r.agent, reasonCode: r.reason_code,
      outcome: r.outcome ?? undefined, postedUrl: r.posted_url ?? undefined, note: r.note ?? undefined, createdAt: r.created_at,
      angleId: r.angle_id ?? undefined, angleOutcome: r.angle_outcome ?? undefined, rejectionReason: r.rejection_reason ?? undefined, briefVersion: r.brief_version ?? undefined,
      captionVariantId: r.caption_variant_id ?? undefined, captionStyle: r.caption_style ?? undefined,
    }));
  }

  async addHandoff(h: HandoffRecord) {
    await this.db
      .prepare(`INSERT INTO handoffs (handoff_id,brief_id,story_id,cluster_id,claim_id,agent,preset,payload_json,created_at,expires_at,target_slot,request_id,caption,caption_version,caption_history_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(h.handoffId, h.briefId, h.storyId, h.clusterId, h.claimId, h.agent, h.preset, JSON.stringify(h.payload), h.createdAt, h.expiresAt, h.targetSlot ?? null, h.requestId ?? null, h.caption ?? null, h.captionVersion ?? 0, h.captionHistory ? JSON.stringify(h.captionHistory) : null)
      .run();
  }

  async getHandoff(handoffId: string) {
    const r = await this.db.prepare(`SELECT * FROM handoffs WHERE handoff_id = ?`).bind(handoffId).first<any>();
    if (!r) return undefined;
    const history = r.caption_history_json ? (JSON.parse(r.caption_history_json) as CaptionVersion[]) : undefined;
    const latest = history?.[history.length - 1];
    return {
      handoffId: r.handoff_id, briefId: r.brief_id, storyId: r.story_id, clusterId: r.cluster_id, claimId: r.claim_id ?? null, agent: r.agent,
      preset: r.preset, payload: JSON.parse(r.payload_json), targetSlot: r.target_slot ?? null, createdAt: r.created_at, expiresAt: r.expires_at,
      ...(r.request_id ? { requestId: r.request_id } : {}),
      ...(r.caption !== undefined && r.caption !== null ? { caption: r.caption } : {}),
      ...(r.caption_version !== undefined && r.caption_version !== null ? { captionVersion: r.caption_version } : {}),
      ...(history ? { captionHistory: history } : {}),
      ...(latest ? { captionVariantId: latest.variantId ?? null, captionStyle: latest.style ?? null } : {}),
    } as HandoffRecord;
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
    await this.db
      .prepare(`UPDATE handoffs SET caption = ?, caption_version = ?, caption_history_json = ?${patch.payload ? ", payload_json = ?" : ""} WHERE handoff_id = ?`)
      .bind(
        patch.caption,
        patch.captionVersion,
        JSON.stringify(patch.captionHistory),
        ...(patch.payload ? [JSON.stringify(patch.payload)] : []),
        handoffId,
      )
      .run();
  }

  async getIdempotency(key: string) {
    const r = await this.db.prepare(`SELECT * FROM idempotency_keys WHERE key = ?`).bind(key).first<any>();
    if (!r) return undefined;
    return { key: r.key, scope: r.scope, requestHash: r.request_hash, responseStatus: r.response_status, responseBody: JSON.parse(r.response_json), createdAt: r.created_at, expiresAt: r.expires_at } as IdempotencyRecord;
  }

  async setIdempotency(rec: IdempotencyRecord) {
    await this.db
      .prepare(`INSERT OR REPLACE INTO idempotency_keys (key,scope,request_hash,response_status,response_json,created_at,expires_at) VALUES (?,?,?,?,?,?,?)`)
      .bind(rec.key, rec.scope, rec.requestHash, rec.responseStatus, JSON.stringify(rec.responseBody), rec.createdAt, rec.expiresAt)
      .run();
  }

  async findApiKeyByPrefix(prefix: string) {
    const r = await this.db.prepare(`SELECT * FROM api_keys WHERE key_prefix = ?`).bind(prefix).first<any>();
    if (!r) return undefined;
    return { id: r.key_id, agent: r.agent, hash: r.key_hash, prefix: r.key_prefix, scopes: JSON.parse(r.scopes_json ?? "[]"), createdAt: r.created_at, expiresAt: r.expires_at ?? null, revokedAt: r.revoked_at ?? null, profile: r.profile_json ? JSON.parse(r.profile_json) : null, label: r.label ?? null } as ApiKeyRecord;
  }

  async saveApiKey(rec: ApiKeyRecord) {
    await this.db
      .prepare(`INSERT OR REPLACE INTO api_keys (key_id,key_prefix,key_hash,agent,scopes_json,created_at,expires_at,revoked_at,last_used_at,profile_json,label) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(rec.id, rec.prefix, rec.hash, rec.agent, JSON.stringify(rec.scopes), rec.createdAt ?? new Date().toISOString(), rec.expiresAt ?? null, rec.revokedAt ?? null, null, rec.profile ? JSON.stringify(rec.profile) : null, rec.label ?? null)
      .run();
  }

  async listApiKeys() {
    const { results } = await this.db.prepare(`SELECT * FROM api_keys`).all<any>();
    return results.map((r: any) => ({ id: r.key_id, agent: r.agent, hash: r.key_hash, prefix: r.key_prefix, scopes: JSON.parse(r.scopes_json ?? "[]"), createdAt: r.created_at, expiresAt: r.expires_at ?? null, revokedAt: r.revoked_at ?? null, profile: r.profile_json ? JSON.parse(r.profile_json) : null, label: r.label ?? null }) as ApiKeyRecord);
  }

  private adminMfaRow = (r: any): AdminMfaRecord => ({ keyId: r.key_id, secret: r.secret, createdAt: r.created_at, confirmedAt: r.confirmed_at ?? null, lastStep: Number(r.last_step) });

  async getAdminMfa(keyId: string) {
    const r = await this.db.prepare(`SELECT * FROM admin_mfa WHERE key_id = ?`).bind(keyId).first<any>();
    return r ? this.adminMfaRow(r) : undefined;
  }

  async listAdminMfa() {
    const { results } = await this.db.prepare(`SELECT * FROM admin_mfa`).all<any>();
    return results.map(this.adminMfaRow);
  }

  async saveAdminMfa(rec: AdminMfaRecord) {
    await this.db.prepare(`INSERT OR REPLACE INTO admin_mfa (key_id,secret,created_at,confirmed_at,last_step) VALUES (?,?,?,?,?)`).bind(rec.keyId, rec.secret, rec.createdAt, rec.confirmedAt, rec.lastStep).run();
  }

  async useAdminMfaStep(keyId: string, step: number, atIso: string) {
    const r: any = await this.db.prepare(`UPDATE admin_mfa SET last_step = ?, confirmed_at = COALESCE(confirmed_at, ?) WHERE key_id = ? AND last_step < ?`).bind(step, atIso, keyId, step).run();
    return Number(r?.meta?.changes ?? 0) > 0;
  }

  async deleteAdminMfa(keyId: string) {
    const r: any = await this.db.prepare(`DELETE FROM admin_mfa WHERE key_id = ?`).bind(keyId).run();
    return Number(r?.meta?.changes ?? 0) > 0;
  }

  async recordKeyUsage(keyId: string, agent: string, atIso: string, isWrite: boolean): Promise<void> {
    const day = atIso.slice(0, 10);
    await this.db
      .prepare(
        `INSERT INTO api_key_usage (key_id, agent, day, requests, write_requests, last_used_at)
         VALUES (?, ?, ?, 1, ?, ?)
         ON CONFLICT(key_id, day) DO UPDATE SET
           requests = requests + 1,
           write_requests = write_requests + excluded.write_requests,
           last_used_at = CASE WHEN excluded.last_used_at > last_used_at THEN excluded.last_used_at ELSE last_used_at END`,
      )
      .bind(keyId, agent, day, isWrite ? 1 : 0, atIso)
      .run();
  }

  async listKeyUsage(opts: { keyId?: string; agent?: string; fromDay?: string; toDay?: string; limit?: number } = {}): Promise<ApiKeyUsageRecord[]> {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.keyId) { clauses.push("key_id = ?"); binds.push(opts.keyId); }
    if (opts.agent) { clauses.push("agent = ?"); binds.push(opts.agent); }
    if (opts.fromDay) { clauses.push("day >= ?"); binds.push(opts.fromDay); }
    if (opts.toDay) { clauses.push("day <= ?"); binds.push(opts.toDay); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(5000, opts.limit ?? 1000));
    const { results } = await this.db.prepare(`SELECT * FROM api_key_usage ${where} ORDER BY day DESC, key_id ASC LIMIT ?`).bind(...binds, limit).all<any>();
    return results.map((r: any) => ({
      keyId: r.key_id,
      agent: r.agent,
      day: r.day,
      requests: Number(r.requests ?? 0),
      writeRequests: Number(r.write_requests ?? 0),
      lastUsedAt: r.last_used_at,
    }));
  }

  /** Feed success mirrored from the Neon working store (no fetch_attempts row on D1). */
  async mirrorFeedSuccess(feedId: string, result: import("@biaslens/ingestion").FeedFetchResult) {
    await this.db
      .prepare(`UPDATE feeds SET etag = COALESCE(?, etag), last_modified = COALESCE(?, last_modified), last_success_at = ?, consecutive_failures = 0, final_url = COALESCE(?, final_url), redirect_count = COALESCE(?, redirect_count), items_per_hour = COALESCE(?, items_per_hour), updated_at = ? WHERE id = ?`)
      .bind(result.etag ?? null, result.lastModified ?? null, result.fetchedAt, result.finalUrl ?? null, result.redirectCount ?? null, result.itemsPerHour ?? null, result.fetchedAt, feedId)
      .run();
  }

  async mirrorFeedError(feedId: string, result: import("@biaslens/ingestion").FeedFetchResult) {
    await this.db
      .prepare(`UPDATE feeds SET last_error_at = ?, last_error_class = ?, consecutive_failures = consecutive_failures + 1, updated_at = ? WHERE id = ?`)
      .bind(result.fetchedAt, result.errorClass ?? "Error", result.fetchedAt, feedId)
      .run();
  }

  /** Compact fingerprints of the read model, used to skip unchanged stories on re-ingestion. */
  async storyFingerprints(): Promise<{ id: string; sourceId: string; canonicalUrl: string; clusterId: string | null; fingerprint: string }[]> {
    const { results } = await this.db
      .prepare(`SELECT id, source_id, canonical_url, cluster_id, content_hash, title, excerpt, duplicate_of, lifecycle, updated_at, json_extract(scores_json, '$.rubricVersion') AS rubric, json_extract(scores_json, '$.stale.since') AS stale_since, json_extract(scores_json, '$.risk.score') AS risk FROM articles`)
      .all<any>();
    return results.map((r: any) => ({
      id: r.id,
      sourceId: r.source_id,
      canonicalUrl: r.canonical_url,
      clusterId: r.cluster_id ?? null,
      fingerprint: JSON.stringify([r.content_hash ?? null, r.title, r.excerpt ?? null, r.cluster_id ?? null, r.duplicate_of ?? null, r.lifecycle ?? null, r.updated_at ?? null, r.rubric ?? null, r.stale_since ?? null, r.risk ?? null]),
    }));
  }

  async clusterFingerprints(): Promise<Map<string, { representativeHeadline: string; representativeArticleId: string; lifecycle: string; articleIds: Set<string> }>> {
    const { results } = await this.db.prepare(`SELECT id, representative_headline, representative_article_id, lifecycle FROM story_clusters`).all<any>();
    const { results: links } = await this.db.prepare(`SELECT cluster_id, article_id FROM cluster_articles`).all<{ cluster_id: string; article_id: string }>();
    const out = new Map<string, { representativeHeadline: string; representativeArticleId: string; lifecycle: string; articleIds: Set<string> }>();
    for (const r of results) out.set(r.id, { representativeHeadline: r.representative_headline, representativeArticleId: r.representative_article_id, lifecycle: r.lifecycle, articleIds: new Set() });
    for (const l of links) out.get(l.cluster_id)?.articleIds.add(l.article_id);
    return out;
  }

  async listExpiredRawArchive(nowIso: string): Promise<{ contentHash: string; r2Key: string }[]> {
    const { results } = await this.db.prepare(`SELECT content_hash, r2_key FROM raw_archive WHERE expires_at <= ?`).bind(nowIso).all<{ content_hash: string; r2_key: string }>();
    return results.map((r) => ({ contentHash: r.content_hash, r2Key: r.r2_key }));
  }

  /** Retention sweep for the D1 read model: old logs, old raw-archive links and stories past retention. */
  async pruneForRetention(opts: { logCut: string; storyCut: string; nowIso: string }): Promise<Record<string, number>> {
    return this.writeReadModel(() => this.pruneTables(opts));
  }

  private async pruneTables(opts: { logCut: string; storyCut: string; nowIso: string }): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    const run = async (name: string, sql: string, ...vals: unknown[]) => {
      const res = (await this.db.prepare(sql).bind(...vals).run()) as { meta?: { changes?: number } } | undefined;
      out[name] = Number(res?.meta?.changes ?? 0);
    };
    await run("fetchAttempts", `DELETE FROM fetch_attempts WHERE ts < ?`, opts.logCut);
    await run("ingestionRuns", `DELETE FROM ingestion_runs WHERE started_at < ?`, opts.logCut);
    await run("rawArchiveLinks", `DELETE FROM raw_archive_links WHERE article_id NOT IN (SELECT id FROM articles)`);
    await run("usageRuns", `DELETE FROM usage_runs WHERE started_at < ?`, opts.logCut);
    await run("usageAlerts", `DELETE FROM usage_alerts WHERE ts < ?`, new Date(Date.parse(opts.nowIso) - 30 * 86_400_000).toISOString());
    await run("clusterLinksOld", `DELETE FROM cluster_articles WHERE article_id IN (SELECT id FROM articles WHERE COALESCE(published_at, fetched_at) < ? AND id NOT IN (SELECT story_id FROM claims WHERE status = 'active'))`, opts.storyCut);
    await run("storiesOld", `DELETE FROM articles WHERE COALESCE(published_at, fetched_at) < ? AND id NOT IN (SELECT story_id FROM claims WHERE status = 'active') AND id NOT IN (SELECT article_id FROM cluster_articles) AND id NOT IN (SELECT duplicate_of FROM articles WHERE duplicate_of IS NOT NULL) AND id NOT IN (SELECT representative_article_id FROM story_clusters)`, opts.storyCut);
    await run("clustersOrphan", `DELETE FROM story_clusters WHERE id NOT IN (SELECT cluster_id FROM cluster_articles) AND last_seen_at < ?`, opts.storyCut);
    return out;
  }

  async getFeedStates() {
    const { results } = await this.db
      .prepare(
        `SELECT f.id, f.etag, f.last_modified, f.last_success_at, f.last_error_at, f.last_error_class, f.consecutive_failures, f.auto_disabled_at, f.auto_disabled_reason,
                f.final_url, f.redirect_count, f.items_per_hour,
                (SELECT fa.status FROM fetch_attempts fa WHERE fa.feed_id = f.id ORDER BY fa.ts DESC LIMIT 1) AS last_status,
                (SELECT fa.items FROM fetch_attempts fa WHERE fa.feed_id = f.id ORDER BY fa.ts DESC LIMIT 1) AS last_items
         FROM feeds f`,
      )
      .all<any>();
    const out: Record<string, import("@biaslens/ingestion").FeedSyncState> = {};
    for (const r of results) {
      out[r.id] = {
        feedId: r.id,
        etag: r.etag ?? null,
        lastModified: r.last_modified ?? null,
        lastSuccessAt: r.last_success_at ?? null,
        lastErrorAt: r.last_error_at ?? null,
        lastErrorClass: r.last_error_class ?? null,
        lastStatus: r.last_status ?? null,
        lastItems: r.last_items === null || r.last_items === undefined ? null : Number(r.last_items),
        finalUrl: r.final_url ?? null,
        redirectCount: r.redirect_count === null || r.redirect_count === undefined ? null : Number(r.redirect_count),
        itemsPerHour: r.items_per_hour === null || r.items_per_hour === undefined ? null : Number(r.items_per_hour),
        consecutiveFailures: Number(r.consecutive_failures ?? 0),
        autoDisabledAt: r.auto_disabled_at ?? null,
        autoDisabledReason: r.auto_disabled_reason ?? null,
      };
    }
    return out;
  }

  async listIngestionRuns() {
    const { results } = await this.db.prepare(`SELECT * FROM ingestion_runs ORDER BY started_at DESC LIMIT 50`).all<any>();
    return results.map((r: any) => {
      const stats = JSON.parse(r.stats_json ?? "{}");
      return {
        runId: r.run_id,
        startedAt: r.started_at,
        finishedAt: r.finished_at ?? r.started_at,
        feedsAttempted: stats.feedsAttempted ?? 0,
        feedsOk: stats.feedsOk ?? 0,
        feedsNotModified: stats.feedsNotModified ?? 0,
        feedsError: stats.feedsError ?? 0,
        feedsSkipped: stats.feedsSkipped ?? 0,
        rawItems: stats.rawItems ?? 0,
        stories: stats.stories ?? 0,
        clusters: stats.clusters ?? 0,
        errors: stats.errors ?? [],
      };
    });
  }

  async saveFeedValidators(rows: { feedId: string; etag: string | null; lastModified: string | null }[]): Promise<void> {
    await this.db
      .prepare(`UPDATE feeds SET etag = json_extract(j.value, '$.etag'), last_modified = json_extract(j.value, '$.lastModified') FROM json_each(?) j WHERE feeds.id = json_extract(j.value, '$.feedId')`)
      .bind(JSON.stringify(rows))
      .run();
  }

  async saveFeedResult(feedId: string, result: import("@biaslens/ingestion").FeedFetchResult) {
    const ok = result.status === "ok" || result.status === "not_modified";
    const nowIso = result.fetchedAt;
    if (ok) {
      await this.db
        .prepare(`UPDATE feeds SET etag = COALESCE(?, etag), last_modified = COALESCE(?, last_modified), last_success_at = ?, consecutive_failures = 0, final_url = COALESCE(?, final_url), redirect_count = COALESCE(?, redirect_count), items_per_hour = COALESCE(?, items_per_hour), updated_at = ? WHERE id = ?`)
        .bind(result.etag ?? null, result.lastModified ?? null, nowIso, result.finalUrl ?? null, result.redirectCount ?? null, result.itemsPerHour ?? null, nowIso, feedId)
        .run();
    } else if (result.status === "error" || result.status === "robots_disallowed") {
      await this.db
        .prepare(`UPDATE feeds SET last_error_at = ?, last_error_class = ?, consecutive_failures = consecutive_failures + 1, updated_at = ? WHERE id = ?`)
        .bind(nowIso, result.errorClass ?? "Error", nowIso, feedId)
        .run();
    }
    await this.db
      .prepare(`INSERT INTO fetch_attempts (feed_id, ts, status, http_status, latency_ms, items, error_class, error_message) VALUES (?,?,?,?,?,?,?,?)`)
      .bind(feedId, nowIso, result.status, result.httpStatus ?? null, result.latencyMs ?? null, result.items?.length ?? 0, result.errorClass ?? null, result.errorMessage ?? null)
      .run();
  }

  async markFeedAutoDisabled(feedId: string, at: string, reason: string): Promise<void> {
    await this.db.prepare(`UPDATE feeds SET auto_disabled_at = ?, auto_disabled_reason = ?, updated_at = ? WHERE id = ?`).bind(at, reason, at, feedId).run();
  }

  async clearFeedAutoDisabled(feedId: string): Promise<void> {
    await this.db.prepare(`UPDATE feeds SET auto_disabled_at = NULL, auto_disabled_reason = NULL, consecutive_failures = 0, updated_at = ? WHERE id = ?`).bind(new Date().toISOString(), feedId).run();
  }

  async saveIngestionRun(run: import("./ingest").IngestionRunSummary) {
    const { feedsAttempted, feedsOk, feedsNotModified, feedsError, feedsSkipped, rawItems, stories, clusters, errors } = run;
    await this.db
      .prepare(`INSERT INTO ingestion_runs (run_id, started_at, finished_at, stats_json) VALUES (?,?,?,?)`)
      .bind(run.runId, run.startedAt, run.finishedAt, JSON.stringify({ feedsAttempted, feedsOk, feedsNotModified, feedsError, feedsSkipped, rawItems, stories, clusters, errors }))
      .run();
  }

  async saveSubscription(sub: WebhookSubscription) {
    await this.db
      .prepare(
        `INSERT INTO subscriptions (sub_id,agent,name,url,secret,filters_json,mode,digest_limit,kind,breaking_json,enabled,verified,verification_token,digest_buffer_json,last_digest_at,last_delivery_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        sub.subId,
        sub.agent,
        sub.name,
        sub.url,
        sub.secret,
        JSON.stringify(sub.filters),
        sub.mode,
        sub.digestLimit,
        sub.kind,
        JSON.stringify(sub.breaking),
        sub.enabled ? 1 : 0,
        sub.verified ? 1 : 0,
        sub.verificationToken,
        JSON.stringify(sub.digestBuffer),
        sub.lastDigestAt,
        sub.lastDeliveryAt,
        sub.createdAt,
        sub.updatedAt,
      )
      .run();
  }

  async getSubscription(subId: string) {
    const r = await this.db.prepare(`SELECT * FROM subscriptions WHERE sub_id = ?`).bind(subId).first<any>();
    return r ? rowToSubscription(r) : undefined;
  }

  async listSubscriptions(agent?: string) {
    const { results } = agent
      ? await this.db.prepare(`SELECT * FROM subscriptions WHERE agent = ? ORDER BY created_at DESC LIMIT 200`).bind(agent).all<any>()
      : await this.db.prepare(`SELECT * FROM subscriptions ORDER BY created_at ASC LIMIT 500`).all<any>();
    return results.map(rowToSubscription);
  }

  async updateSubscription(sub: WebhookSubscription) {
    await this.db
      .prepare(
        `UPDATE subscriptions SET name = ?, url = ?, filters_json = ?, mode = ?, digest_limit = ?, kind = ?, breaking_json = ?, enabled = ?, verified = ?, verification_token = ?, digest_buffer_json = ?, last_digest_at = ?, last_delivery_at = ?, updated_at = ? WHERE sub_id = ?`,
      )
      .bind(
        sub.name,
        sub.url,
        JSON.stringify(sub.filters),
        sub.mode,
        sub.digestLimit,
        sub.kind,
        JSON.stringify(sub.breaking),
        sub.enabled ? 1 : 0,
        sub.verified ? 1 : 0,
        sub.verificationToken,
        JSON.stringify(sub.digestBuffer),
        sub.lastDigestAt,
        sub.lastDeliveryAt,
        sub.updatedAt,
        sub.subId,
      )
      .run();
  }

  async deleteSubscription(subId: string) {
    await this.db.prepare(`DELETE FROM subscriptions WHERE sub_id = ?`).bind(subId).run();
  }

  async addEvent(ev: WebhookEventRecord) {
    await this.db
      .prepare(`INSERT INTO events (event_id,type,version,agent,subscription_id,payload_json,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?)`)
      .bind(ev.eventId, ev.type, ev.version, ev.agent, ev.subscriptionId, JSON.stringify(ev.payload), ev.createdAt, ev.expiresAt)
      .run();
  }

  async getEvent(eventId: string) {
    const r = await this.db.prepare(`SELECT * FROM events WHERE event_id = ?`).bind(eventId).first<any>();
    return r ? rowToEvent(r) : undefined;
  }

  async listEvents(opts: { agent?: string | null; sinceCreatedAt?: string; sinceEventId?: string; limit?: number } = {}) {
    const limit = Math.min(Math.max(opts.limit ?? 200, 1), 1000);
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.agent) {
      clauses.push(`(agent = ? OR agent IS NULL)`);
      binds.push(opts.agent);
    }
    if (opts.sinceCreatedAt && opts.sinceEventId) {
      clauses.push(`(created_at > ? OR (created_at = ? AND event_id > ?))`);
      binds.push(opts.sinceCreatedAt, opts.sinceCreatedAt, opts.sinceEventId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const { results } = await this.db
      .prepare(`SELECT * FROM events ${where} ORDER BY created_at ASC, event_id ASC LIMIT ?`)
      .bind(...binds, limit)
      .all<any>();
    return results.map(rowToEvent);
  }

  async addDelivery(d: WebhookDeliveryRecord) {
    await this.db
      .prepare(
        `INSERT INTO webhook_deliveries (delivery_id,subscription_id,event_id,url,attempt,max_attempts,status,response_code,latency_ms,error,signature,created_at,delivered_at,next_attempt_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        d.deliveryId,
        d.subscriptionId,
        d.eventId,
        d.url,
        d.attempt,
        d.maxAttempts,
        d.status,
        d.responseCode,
        d.latencyMs,
        d.error,
        d.signature,
        d.createdAt,
        d.deliveredAt,
        d.nextAttemptAt,
      )
      .run();
  }

  async getDelivery(deliveryId: string) {
    const r = await this.db.prepare(`SELECT * FROM webhook_deliveries WHERE delivery_id = ?`).bind(deliveryId).first<any>();
    return r ? rowToDelivery(r) : undefined;
  }

  async updateDelivery(d: WebhookDeliveryRecord) {
    await this.db
      .prepare(
        `UPDATE webhook_deliveries SET attempt = ?, status = ?, response_code = ?, latency_ms = ?, error = ?, signature = ?, delivered_at = ?, next_attempt_at = ?, url = ? WHERE delivery_id = ?`,
      )
      .bind(d.attempt, d.status, d.responseCode, d.latencyMs, d.error, d.signature, d.deliveredAt, d.nextAttemptAt, d.url, d.deliveryId)
      .run();
  }

  async listDeliveries(subscriptionId: string, limit = 100) {
    const { results } = await this.db
      .prepare(`SELECT * FROM webhook_deliveries WHERE subscription_id = ? ORDER BY created_at DESC, delivery_id DESC LIMIT ?`)
      .bind(subscriptionId, Math.min(Math.max(limit, 1), 500))
      .all<any>();
    return results.map(rowToDelivery);
  }

  async listPendingDeliveries(nowIso: string, limit = 50) {
    const { results } = await this.db
      .prepare(`SELECT * FROM webhook_deliveries WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY COALESCE(next_attempt_at, created_at) ASC, delivery_id ASC LIMIT ?`)
      .bind(nowIso, Math.min(Math.max(limit, 1), 500))
      .all<any>();
    return results.map(rowToDelivery);
  }

  async hasBreakingAlert(subscriptionId: string, clusterId: string) {
    const r = await this.db.prepare(`SELECT 1 AS one FROM breaking_alerts WHERE subscription_id = ? AND cluster_id = ?`).bind(subscriptionId, clusterId).first<any>();
    return Boolean(r);
  }

  async recordBreakingAlert(subscriptionId: string, clusterId: string, alertedAt: string) {
    await this.db
      .prepare(`INSERT OR IGNORE INTO breaking_alerts (subscription_id, cluster_id, alerted_at) VALUES (?,?,?)`)
      .bind(subscriptionId, clusterId, alertedAt)
      .run();
  }

  async saveSharedQueue(rec: SharedQueueRecord) {
    await this.db
      .prepare(
        `INSERT INTO shared_queues (share_id,token,owner_agent,title,permission,board_json,instructions,revoked_at,expires_at,created_at,updated_at,last_completion_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(rec.shareId, rec.token, rec.ownerAgent, rec.title, rec.permission, JSON.stringify(rec.board), rec.instructions, rec.revokedAt, rec.expiresAt, rec.createdAt, rec.updatedAt, rec.lastCompletionAt)
      .run();
  }

  async getSharedQueue(shareId: string) {
    const r = await this.db.prepare(`SELECT * FROM shared_queues WHERE share_id = ?`).bind(shareId).first<any>();
    return r ? rowToSharedQueue(r) : undefined;
  }

  async getSharedQueueByToken(token: string) {
    const r = await this.db.prepare(`SELECT * FROM shared_queues WHERE token = ?`).bind(token).first<any>();
    return r ? rowToSharedQueue(r) : undefined;
  }

  async listSharedQueues(ownerAgent: string) {
    const { results } = await this.db.prepare(`SELECT * FROM shared_queues WHERE owner_agent = ? ORDER BY created_at DESC LIMIT 200`).bind(ownerAgent).all<any>();
    return results.map(rowToSharedQueue);
  }

  async updateSharedQueue(rec: SharedQueueRecord) {
    await this.db
      .prepare(`UPDATE shared_queues SET title = ?, permission = ?, board_json = ?, instructions = ?, revoked_at = ?, expires_at = ?, updated_at = ?, last_completion_at = ? WHERE share_id = ?`)
      .bind(rec.title, rec.permission, JSON.stringify(rec.board), rec.instructions, rec.revokedAt, rec.expiresAt, rec.updatedAt, rec.lastCompletionAt, rec.shareId)
      .run();
  }

  async addSharedQueueEvent(ev: SharedQueueEvent) {
    await this.db
      .prepare(`INSERT INTO shared_queue_events (id,share_id,type,cluster_id,actor,payload_json,created_at) VALUES (?,?,?,?,?,?,?)`)
      .bind(ev.id, ev.shareId, ev.type, ev.clusterId, ev.actor, JSON.stringify(ev.payload), ev.createdAt)
      .run();
  }

  async listSharedQueueEvents(shareId: string, limit = 100) {
    const lim = Math.min(Math.max(limit, 1), 500);
    const { results } = await this.db
      .prepare(`SELECT * FROM (SELECT rowid AS seq, * FROM shared_queue_events WHERE share_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?) ORDER BY created_at ASC, seq ASC`)
      .bind(shareId, lim)
      .all<any>();
    return results.map(rowToSharedQueueEvent);
  }

  async getRuntimeSetting(key: string): Promise<unknown> {
    const r = await this.db.prepare(`SELECT value_json FROM runtime_settings WHERE key = ?`).bind(key).first<{ value_json: string }>();
    return r ? JSON.parse(r.value_json) : undefined;
  }

  async saveRuntimeSetting(key: string, value: unknown, updatedBy: string, atIso: string): Promise<void> {
    await this.db
      .prepare(`INSERT INTO runtime_settings (key, value_json, updated_at, updated_by) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
      .bind(key, JSON.stringify(value), atIso, updatedBy)
      .run();
  }

  async addAuditEvent(ev: AuditEventRecord) {
    await this.db
      .prepare(`INSERT INTO audit_events (ts, actor, action, target_type, target_id, meta_json, actor_profile_json, request_id) VALUES (?,?,?,?,?,?,?,?)`)
      .bind(ev.ts, ev.actor, ev.action, ev.targetType, ev.targetId, JSON.stringify(ev.meta ?? {}), ev.actorProfile ? JSON.stringify(ev.actorProfile) : null, ev.requestId ?? null)
      .run();
  }

  async listPicturesFirstSeen(fingerprints: string[]) {
    if (!fingerprints.length) return [];
    const { results } = await this.db.prepare(`SELECT fingerprint, story_id, source_id, published_at FROM picture_first_seen WHERE fingerprint IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(fingerprints)).all<{ fingerprint: string; story_id: string; source_id: string; published_at: string }>();
    return results.map((r) => ({ fingerprint: r.fingerprint, storyId: r.story_id, sourceId: r.source_id, publishedAt: r.published_at }));
  }

  async listStoryVersions(storyIds: string[]) {
    if (!storyIds.length) return [];
    try {
      const { results } = await this.db
        .prepare(`SELECT story_id, replaced_at, title, excerpt FROM story_versions WHERE story_id IN (SELECT value FROM json_each(?)) ORDER BY replaced_at, story_id`)
        .bind(JSON.stringify(storyIds))
        .all<{ story_id: string; replaced_at: string; title: string; excerpt: string | null }>();
      return results.map((r) => ({ storyId: r.story_id, replacedAt: r.replaced_at, title: r.title, excerpt: r.excerpt }));
    } catch (err) {
      // A page must not fail because the table is newer than the database.
      if (/no such table/i.test(String((err as Error)?.message ?? err))) return [];
      throw err;
    }
  }

  async saveCorrection(rec: CorrectionRecord) {
    await this.db
      .prepare(
        `INSERT INTO corrections (id,source_id,cluster_id,story_id,type,severity,original_headline,corrected_headline,note,source_url,published_at,detected_at,response_time_minutes,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        rec.id,
        rec.sourceId,
        rec.clusterId,
        rec.storyId,
        rec.type,
        rec.severity,
        rec.originalHeadline,
        rec.correctedHeadline,
        rec.note,
        rec.sourceUrl,
        rec.publishedAt,
        rec.detectedAt,
        rec.responseTimeMinutes,
        rec.createdBy,
      )
      .run();
  }

  async listCorrections(filter: { sourceId?: string; clusterId?: string; storyId?: string; type?: string; severity?: string; since?: string; limit?: number } = {}) {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (filter.sourceId) {
      clauses.push("source_id = ?");
      binds.push(filter.sourceId);
    }
    if (filter.clusterId) {
      clauses.push("cluster_id = ?");
      binds.push(filter.clusterId);
    }
    if (filter.storyId) {
      clauses.push("story_id = ?");
      binds.push(filter.storyId);
    }
    if (filter.type) {
      clauses.push("type = ?");
      binds.push(filter.type);
    }
    if (filter.severity) {
      clauses.push("severity = ?");
      binds.push(filter.severity);
    }
    if (filter.since) {
      clauses.push("published_at >= ?");
      binds.push(filter.since);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const lim = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    const { results } = await this.db.prepare(`SELECT * FROM corrections ${where} ORDER BY published_at DESC, id DESC LIMIT ?`).bind(...binds, lim).all<any>();
    return results.map(rowToCorrection);
  }

  async listAuditEvents(limit = 100, filter: { requestId?: string; action?: string; targetId?: string } = {}) {
    const lim = Math.min(Math.max(limit, 1), 500);
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (filter.requestId) {
      clauses.push("request_id = ?");
      binds.push(filter.requestId);
    }
    if (filter.action) {
      clauses.push("action = ?");
      binds.push(filter.action);
    }
    if (filter.targetId) {
      clauses.push("target_id = ?");
      binds.push(filter.targetId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const { results } = await this.db
      .prepare(`SELECT * FROM (SELECT * FROM audit_events ${where} ORDER BY id DESC LIMIT ?) ORDER BY id ASC`)
      .bind(...binds, lim)
      .all<any>();
    return results.map(rowToAuditEvent);
  }

  async listAuditEventsByActions(actions: string[], limit: number) {
    if (actions.length === 0) return [];
    const { results } = await this.db
      .prepare(`SELECT * FROM audit_events WHERE action IN (${actions.map(() => "?").join(",")}) ORDER BY id DESC LIMIT ?`)
      .bind(...actions, limit)
      .all<any>();
    return results.map(rowToAuditEvent);
  }

  async findActivityStories(refs: string[]): Promise<ActivityStoryRow[]> {
    const out: ActivityStoryRow[] = [];
    // D1 allows 100 bound values per query.
    for (const [column, ids] of [["c.id", refs.filter((r) => r.startsWith("cl_"))], ["s.id", refs.filter((r) => !r.startsWith("cl_"))]] as const) {
      const from = column === "c.id" ? "story_clusters c" : "articles s JOIN story_clusters c ON c.id = s.cluster_id";
      for (let i = 0; i < ids.length; i += 90) {
        const chunk = ids.slice(i, i + 90);
        const { results } = await this.db
          .prepare(
            `SELECT ${column} AS ref, c.id AS cluster_id, c.confidence, a.id AS story_id, a.title, a.url, a.source_id FROM ${from} JOIN articles a ON a.id = c.representative_article_id
             WHERE ${column} IN (${chunk.map(() => "?").join(",")}) AND c.lifecycle NOT IN ('takedown','quarantined') AND a.lifecycle NOT IN ('takedown','quarantined')`,
          )
          .bind(...chunk)
          .all<any>();
        for (const r of results) out.push({ ref: r.ref, clusterId: r.cluster_id, storyId: r.story_id, headline: r.title, url: r.url, sourceId: r.source_id, confidence: r.confidence });
      }
    }
    return out;
  }

  async pruneAuditEvents(cutoffIso: string): Promise<number> {
    const res: any = await this.db.prepare(`DELETE FROM audit_events WHERE ts < ?`).bind(cutoffIso).run();
    return Number(res?.meta?.changes ?? res?.changes ?? 0);
  }

  async saveReputationReset(rec: ReputationReset) {
    await this.db
      .prepare(
        `INSERT INTO reputation_resets (agent, reset_at, reset_by, reason) VALUES (?,?,?,?)
         ON CONFLICT(agent) DO UPDATE SET reset_at=excluded.reset_at, reset_by=excluded.reset_by, reason=excluded.reason`,
      )
      .bind(rec.agent, rec.resetAt, rec.resetBy, rec.reason)
      .run();
  }

  async getReputationReset(agent: string) {
    const r = await this.db.prepare(`SELECT * FROM reputation_resets WHERE agent = ?`).bind(agent).first<any>();
    return r ? ({ agent: r.agent, resetAt: r.reset_at, resetBy: r.reset_by, reason: r.reason } as ReputationReset) : undefined;
  }

  async listReputationResets() {
    const { results } = await this.db.prepare(`SELECT * FROM reputation_resets ORDER BY agent ASC`).all<any>();
    return results.map((r: any) => ({ agent: r.agent, resetAt: r.reset_at, resetBy: r.reset_by, reason: r.reason })) as ReputationReset[];
  }

  async saveSourceQuarantine(rec: SourceQuarantineRecord) {
    await this.db
      .prepare(
        `INSERT INTO source_quarantines (source_id, reason, quarantined_at, quarantined_by, released_at, released_by, incident_opened_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(source_id) DO UPDATE SET reason=excluded.reason, quarantined_at=excluded.quarantined_at, quarantined_by=excluded.quarantined_by, released_at=excluded.released_at, released_by=excluded.released_by, incident_opened_at=excluded.incident_opened_at`,
      )
      .bind(rec.sourceId, rec.reason, rec.quarantinedAt, rec.quarantinedBy, rec.releasedAt, rec.releasedBy, rec.incidentOpenedAt)
      .run();
  }

  async getSourceQuarantine(sourceId: string) {
    const r = await this.db.prepare(`SELECT * FROM source_quarantines WHERE source_id = ?`).bind(sourceId).first<any>();
    return r ? rowToSourceQuarantine(r) : undefined;
  }

  async listSourceQuarantines(activeOnly = false) {
    const { results } = activeOnly
      ? await this.db.prepare(`SELECT * FROM source_quarantines WHERE released_at IS NULL ORDER BY quarantined_at DESC, source_id ASC`).all<any>()
      : await this.db.prepare(`SELECT * FROM source_quarantines ORDER BY quarantined_at DESC, source_id ASC`).all<any>();
    return results.map(rowToSourceQuarantine);
  }

  async saveReviewDecision(rec: ReviewDecisionRecord) {
    const r = await this.db
      .prepare(`INSERT INTO review_decisions (decision_id, call_key, kind, decision, decided_at, record_json) VALUES (?,?,?,?,?,?) ON CONFLICT(call_key) DO NOTHING`)
      .bind(rec.decisionId, rec.callKey, rec.kind, rec.decision, rec.decidedAt, JSON.stringify(rec))
      .run();
    return Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0) > 0;
  }

  async updateReviewDecision(rec: ReviewDecisionRecord) {
    await this.db.prepare(`UPDATE review_decisions SET record_json = ? WHERE decision_id = ?`).bind(JSON.stringify(rec), rec.decisionId).run();
  }

  async listReviewDecisions() {
    const { results } = await this.db.prepare(`SELECT record_json FROM review_decisions ORDER BY decided_at DESC LIMIT 5000`).all<any>();
    return results.map((r: any) => JSON.parse(r.record_json) as ReviewDecisionRecord);
  }

  async deleteReviewDecision(decisionId: string) {
    await this.db.prepare(`DELETE FROM review_decisions WHERE decision_id = ?`).bind(decisionId).run();
  }

  async addPerformance(rows: StoredPerformance[]) {
    if (!rows.length) return 0;
    const res: any = await this.db
      .prepare(`INSERT OR IGNORE INTO meme_performance (record_id, measured_at, record_json) SELECT json_extract(value, '$.recordId'), json_extract(value, '$.measuredAt'), value FROM json_each(?)`)
      .bind(JSON.stringify(rows))
      .run();
    // Each new row also writes to two indexes, and the count covers rows only.
    return Number(res?.meta?.changes ?? 0);
  }

  async listPerformance(limit: number) {
    const { results } = await this.db.prepare(`SELECT record_json FROM meme_performance ORDER BY measured_at DESC LIMIT ?`).bind(limit).all<any>();
    return results.map((r: any) => JSON.parse(r.record_json) as StoredPerformance);
  }

  async addWeightProposal(rec: WeightProposal) {
    const res: any = await this.db.prepare(`INSERT OR IGNORE INTO weight_proposals (proposal_id, created_at, record_json) VALUES (?,?,?)`).bind(rec.proposalId, rec.createdAt, JSON.stringify(rec)).run();
    return Number(res?.meta?.changes ?? 0) > 0;
  }

  async getWeightProposal(proposalId: string) {
    const r = await this.db.prepare(`SELECT record_json FROM weight_proposals WHERE proposal_id = ?`).bind(proposalId).first<any>();
    return r ? (JSON.parse(r.record_json) as WeightProposal) : undefined;
  }

  async listWeightProposals() {
    const { results } = await this.db.prepare(`SELECT record_json FROM weight_proposals ORDER BY created_at DESC LIMIT 100`).all<any>();
    return results.map((r: any) => JSON.parse(r.record_json) as WeightProposal);
  }

  async decideWeightProposal(rec: WeightProposal) {
    const res: any = await this.db.prepare(`UPDATE weight_proposals SET decided_at = ?, record_json = ? WHERE proposal_id = ? AND decided_at IS NULL`).bind(rec.decision!.at, JSON.stringify(rec), rec.proposalId).run();
    return Number(res?.meta?.changes ?? 0) > 0;
  }

  async saveAgentStrike(rec: AgentStrike) {
    await this.db.prepare(`INSERT OR REPLACE INTO agent_strikes (strike_id, agent_key, given_at, record_json) VALUES (?,?,?,?)`).bind(rec.strikeId, agentKey(rec.agent), rec.at, JSON.stringify(rec)).run();
  }

  async getAgentStrike(strikeId: string) {
    const r = await this.db.prepare(`SELECT record_json FROM agent_strikes WHERE strike_id = ?`).bind(strikeId).first<any>();
    return r ? (JSON.parse(r.record_json) as AgentStrike) : undefined;
  }

  async listAgentStrikes(since: string) {
    const { results } = await this.db.prepare(`SELECT record_json FROM agent_strikes WHERE given_at >= ? ORDER BY given_at DESC`).bind(since).all<any>();
    return results.map((r: any) => JSON.parse(r.record_json) as AgentStrike);
  }

  async saveAgentTask(rec: AgentTask) {
    const write =
      rec.revision === 1
        ? this.db.prepare(`INSERT OR IGNORE INTO agent_tasks (assignee, status, revision, updated_at, record_json, task_id, assigner) VALUES (?,?,?,?,?,?,?)`).bind(rec.assignee, rec.status, rec.revision, rec.updatedAt, JSON.stringify(rec), rec.taskId, rec.assigner)
        : this.db.prepare(`UPDATE agent_tasks SET assignee = ?, status = ?, revision = ?, updated_at = ?, record_json = ? WHERE task_id = ? AND revision = ?`).bind(rec.assignee, rec.status, rec.revision, rec.updatedAt, JSON.stringify(rec), rec.taskId, rec.revision - 1);
    const r = (await write.run()) as { meta?: { changes?: number } };
    return (r.meta?.changes ?? 0) > 0;
  }

  async getAgentTask(taskId: string) {
    const r = await this.db.prepare(`SELECT record_json FROM agent_tasks WHERE task_id = ?`).bind(taskId).first<any>();
    return r ? (JSON.parse(r.record_json) as AgentTask) : undefined;
  }

  async listAgentTasks(since: string) {
    const { results } = await this.db.prepare(`SELECT record_json FROM agent_tasks WHERE status IN ('open','in_progress') OR updated_at >= ? ORDER BY updated_at DESC, task_id LIMIT 1000`).bind(since).all<any>();
    return results.map((r: any) => JSON.parse(r.record_json) as AgentTask);
  }

  async saveSourceSuggestion(rec: SourceSuggestionRecord) {
    await this.db
      .prepare(`INSERT INTO source_suggestions (domain, status, created_at, updated_at, record_json) VALUES (?,?,?,?,?) ON CONFLICT(domain) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at, record_json=excluded.record_json`)
      .bind(rec.domain, rec.status, rec.createdAt, rec.updatedAt, JSON.stringify(rec))
      .run();
  }

  async getSourceSuggestion(domain: string) {
    const r = await this.db.prepare(`SELECT record_json FROM source_suggestions WHERE domain = ?`).bind(domain).first<any>();
    return r ? (JSON.parse(r.record_json) as SourceSuggestionRecord) : undefined;
  }

  async listSourceSuggestions() {
    const { results } = await this.db.prepare(`SELECT record_json FROM source_suggestions ORDER BY updated_at DESC, domain LIMIT 2000`).all<any>();
    return results.map((r: any) => JSON.parse(r.record_json) as SourceSuggestionRecord);
  }

  async countSourceSuggestions(since: string) {
    const r = await this.db.prepare(`SELECT COUNT(*) AS n FROM source_suggestions WHERE created_at >= ?`).bind(since).first<any>();
    return Number(r?.n ?? 0);
  }

  async saveContentReport(rec: ContentReportRecord) {
    await this.db
      .prepare(`INSERT INTO content_reports (report_id, status, created_at, data_json) VALUES (?,?,?,?) ON CONFLICT(report_id) DO UPDATE SET status=excluded.status, data_json=excluded.data_json`)
      .bind(rec.reportId, rec.status, rec.createdAt, JSON.stringify(rec))
      .run();
  }

  async getContentReport(reportId: string) {
    const r = await this.db.prepare(`SELECT data_json FROM content_reports WHERE report_id = ?`).bind(reportId).first<any>();
    return r ? (JSON.parse(r.data_json) as ContentReportRecord) : undefined;
  }

  async listContentReports(since: string) {
    const { results } = await this.db.prepare(`SELECT data_json FROM content_reports WHERE created_at >= ? ORDER BY created_at DESC LIMIT 2000`).bind(since).all<any>();
    return results.map((r: any) => JSON.parse(r.data_json) as ContentReportRecord);
  }

  async countContentReports(since: string) {
    const r = await this.db.prepare(`SELECT COUNT(*) AS n FROM content_reports WHERE created_at >= ?`).bind(since).first<any>();
    return Number(r?.n ?? 0);
  }

  async pruneContentReports(before: string) {
    await this.db.prepare(`DELETE FROM content_reports WHERE created_at < ?`).bind(before).run();
  }

  async saveOutletAppeal(rec: OutletAppealRecord) {
    await this.db
      .prepare(
        `INSERT INTO outlet_appeals (appeal_id, source_id, contact_email, type, cluster_id, story_id, statement, evidence_urls_json, status, action, resolution, reviewer, created_at, updated_at, resolved_at, sla_due_at, sla_hours)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(appeal_id) DO UPDATE SET status=excluded.status, action=excluded.action, resolution=excluded.resolution, reviewer=excluded.reviewer, updated_at=excluded.updated_at, resolved_at=excluded.resolved_at`,
      )
      .bind(rec.appealId, rec.sourceId, rec.contactEmail, rec.type, rec.clusterId, rec.storyId, rec.statement, JSON.stringify(rec.evidenceUrls), rec.status, rec.action, rec.resolution, rec.reviewer, rec.createdAt, rec.updatedAt, rec.resolvedAt, rec.slaDueAt, rec.slaHours)
      .run();
  }

  async getOutletAppeal(appealId: string) {
    const r = await this.db.prepare(`SELECT * FROM outlet_appeals WHERE appeal_id = ?`).bind(appealId).first<any>();
    return r ? rowToOutletAppeal(r) : undefined;
  }

  async listOutletAppeals() {
    const { results } = await this.db.prepare(`SELECT * FROM outlet_appeals ORDER BY created_at DESC, appeal_id ASC`).all<any>();
    return results.map(rowToOutletAppeal);
  }

  async saveMemeFingerprint(rec: MemeFingerprintRecord) {
    await this.db
      .prepare(`INSERT OR IGNORE INTO meme_fingerprints (fingerprint, cluster_id, story_id, agent, format, angle_key, caption_hash, handoff_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(rec.fingerprint, rec.clusterId, rec.storyId, rec.agent, rec.format, rec.angleKey, rec.captionHash, rec.handoffId, rec.createdAt)
      .run();
  }

  async listMemeFingerprints(opts: { agent?: string; since?: string } = {}) {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.agent) {
      clauses.push("agent = ?");
      binds.push(opts.agent);
    }
    if (opts.since) {
      clauses.push("created_at >= ?");
      binds.push(opts.since);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const { results } = await this.db.prepare(`SELECT * FROM meme_fingerprints ${where} ORDER BY created_at ASC, fingerprint ASC LIMIT 5000`).bind(...binds).all<any>();
    return results.map((r: any) => ({ fingerprint: r.fingerprint, clusterId: r.cluster_id, storyId: r.story_id, agent: r.agent, format: r.format ?? null, angleKey: r.angle_key, captionHash: r.caption_hash, handoffId: r.handoff_id, createdAt: r.created_at })) as MemeFingerprintRecord[];
  }

  async deleteMemeFingerprint(handoffId: string): Promise<void> {
    await this.db.prepare(`DELETE FROM meme_fingerprints WHERE handoff_id = ?`).bind(handoffId).run();
  }

  private rowToDeadLetter(r: any): DeadLetterRecord {
    return {
      dlqId: r.dlq_id,
      feedId: r.feed_id,
      sourceId: r.source_id,
      kind: r.kind,
      errorClass: r.error_class,
      errorMessage: r.error_message,
      itemUrl: r.item_url ?? null,
      itemTitle: r.item_title ?? null,
      attempts: Number(r.attempts ?? 1),
      status: r.status,
      firstFailedAt: r.first_failed_at,
      lastFailedAt: r.last_failed_at,
      replayedAt: r.replayed_at ?? null,
      replayedRunId: r.replayed_run_id ?? null,
      replayedStories: r.replayed_stories ?? null,
      discardedAt: r.discarded_at ?? null,
    };
  }

  async saveDeadLetter(rec: DeadLetterRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO ingest_dlq (dlq_id,feed_id,source_id,kind,error_class,error_message,item_url,item_title,attempts,status,first_failed_at,last_failed_at,replayed_at,replayed_run_id,replayed_stories,discarded_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(dlq_id) DO UPDATE SET error_class=excluded.error_class, error_message=excluded.error_message, last_failed_at=excluded.last_failed_at`,
      )
      .bind(rec.dlqId, rec.feedId, rec.sourceId, rec.kind, rec.errorClass, rec.errorMessage, rec.itemUrl ?? null, rec.itemTitle ?? null, rec.attempts, rec.status, rec.firstFailedAt, rec.lastFailedAt, rec.replayedAt ?? null, rec.replayedRunId ?? null, rec.replayedStories ?? null, rec.discardedAt ?? null)
      .run();
  }

  async getDeadLetter(dlqId: string): Promise<DeadLetterRecord | undefined> {
    const r = await this.db.prepare(`SELECT * FROM ingest_dlq WHERE dlq_id = ?`).bind(dlqId).first<any>();
    return r ? this.rowToDeadLetter(r) : undefined;
  }

  async updateDeadLetter(rec: DeadLetterRecord): Promise<void> {
    await this.db
      .prepare(`UPDATE ingest_dlq SET error_class=?, error_message=?, attempts=?, status=?, last_failed_at=?, replayed_at=?, replayed_run_id=?, replayed_stories=?, discarded_at=? WHERE dlq_id=?`)
      .bind(rec.errorClass, rec.errorMessage, rec.attempts, rec.status, rec.lastFailedAt, rec.replayedAt ?? null, rec.replayedRunId ?? null, rec.replayedStories ?? null, rec.discardedAt ?? null, rec.dlqId)
      .run();
  }

  async listDeadLetters(opts: { status?: string; feedId?: string; limit?: number } = {}): Promise<DeadLetterRecord[]> {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.status) { clauses.push("status = ?"); binds.push(opts.status); }
    if (opts.feedId) { clauses.push("feed_id = ?"); binds.push(opts.feedId); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(1000, opts.limit ?? 200));
    const { results } = await this.db.prepare(`SELECT * FROM ingest_dlq ${where} ORDER BY last_failed_at DESC, dlq_id ASC LIMIT ?`).bind(...binds, limit).all<any>();
    return results.map((r: any) => this.rowToDeadLetter(r));
  }

  private rowToDsar(r: any): DsarRequest {
    return {
      dsarId: r.dsar_id,
      subjectId: r.subject_id,
      requestType: r.request_type,
      contact: r.contact ?? null,
      status: r.status,
      receivedAt: r.received_at,
      targetDueAt: r.target_due_at,
      statutoryDueAt: r.statutory_due_at,
      completedAt: r.completed_at ?? null,
      handlingDays: r.handling_days ?? null,
      exportHash: r.export_hash ?? null,
      deletionSummary: r.deletion_summary_json ? JSON.parse(r.deletion_summary_json) : null,
      backupsTimetable: r.backups_timetable_json ? (JSON.parse(r.backups_timetable_json) as BackupsTimetable) : null,
      note: r.note ?? null,
    };
  }

  async saveDsarRequest(rec: DsarRequest): Promise<void> {
    await this.db
      .prepare(`INSERT INTO dsar_requests (dsar_id,subject_id,request_type,contact,status,received_at,target_due_at,statutory_due_at,completed_at,handling_days,export_hash,deletion_summary_json,backups_timetable_json,note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(dsar_id) DO UPDATE SET status=excluded.status, completed_at=excluded.completed_at, handling_days=excluded.handling_days, export_hash=excluded.export_hash, deletion_summary_json=excluded.deletion_summary_json, backups_timetable_json=excluded.backups_timetable_json, note=excluded.note`)
      .bind(rec.dsarId, rec.subjectId, rec.requestType, rec.contact ?? null, rec.status, rec.receivedAt, rec.targetDueAt, rec.statutoryDueAt, rec.completedAt ?? null, rec.handlingDays ?? null, rec.exportHash ?? null, rec.deletionSummary ? JSON.stringify(rec.deletionSummary) : null, rec.backupsTimetable ? JSON.stringify(rec.backupsTimetable) : null, rec.note ?? null)
      .run();
  }

  async getDsarRequest(dsarId: string): Promise<DsarRequest | undefined> {
    const r = await this.db.prepare(`SELECT * FROM dsar_requests WHERE dsar_id = ?`).bind(dsarId).first<any>();
    return r ? this.rowToDsar(r) : undefined;
  }

  async updateDsarRequest(rec: DsarRequest): Promise<void> {
    await this.saveDsarRequest(rec);
  }

  async listDsarRequests(opts: { subjectId?: string; status?: string; limit?: number } = {}): Promise<DsarRequest[]> {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.subjectId) { clauses.push("subject_id = ?"); binds.push(opts.subjectId); }
    if (opts.status) { clauses.push("status = ?"); binds.push(opts.status); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(500, opts.limit ?? 100));
    const { results } = await this.db.prepare(`SELECT * FROM dsar_requests ${where} ORDER BY received_at DESC, dsar_id ASC LIMIT ?`).bind(...binds, limit).all<any>();
    return results.map((r: any) => this.rowToDsar(r));
  }

  async eraseAgentData(agent: string, nowIso: string): Promise<Record<string, number>> {
    const countOf = async (table: string) => {
      const r = await this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE agent = ?`).bind(agent).first<{ n: number }>();
      return Number(r?.n ?? 0);
    };
    const counts: Record<string, number> = {};
    counts.claims = await countOf("claims");
    counts.feedback = await countOf("feedback");
    counts.handoffs = await countOf("handoffs");
    counts.apiKeys = await countOf("api_keys");
    counts.costEvents = await countOf("agent_cost_events");
    counts.reputationResets = await countOf("reputation_resets");
    const tasks = await this.db.prepare(`SELECT COUNT(*) AS n FROM agent_tasks WHERE assigner = ? OR assignee = ?`).bind(agent, agent).first<{ n: number }>();
    counts.tasks = Number(tasks?.n ?? 0);
    await this.db.prepare(`DELETE FROM agent_tasks WHERE assigner = ? OR assignee = ?`).bind(agent, agent).run();
    // A strike that still counts stays, or asking for erasure would lift a suspension.
    const strikes: any = await this.db.prepare(`DELETE FROM agent_strikes WHERE agent_key = ? AND given_at <= ?`).bind(agentKey(agent), new Date(Date.parse(nowIso) - STRIKE_COUNTS_DAYS * 86_400_000).toISOString()).run();
    counts.strikes = Number(strikes?.meta?.changes ?? 0);
    await this.db.prepare(`DELETE FROM claims WHERE agent = ?`).bind(agent).run();
    await this.db.prepare(`DELETE FROM feedback WHERE agent = ?`).bind(agent).run();
    await this.db.prepare(`DELETE FROM handoffs WHERE agent = ?`).bind(agent).run();
    await this.db.prepare(`DELETE FROM api_keys WHERE agent = ?`).bind(agent).run();
    await this.db.prepare(`DELETE FROM agent_cost_events WHERE agent = ?`).bind(agent).run();
    await this.db.prepare(`DELETE FROM reputation_resets WHERE agent = ?`).bind(agent).run();
    await this.db.prepare(`UPDATE audit_events SET actor = 'erased_subject', actor_profile_json = NULL WHERE actor = ?`).bind(agent).run();
    await this.db.prepare(`UPDATE audit_events SET target_id = 'erased_subject' WHERE target_id = ?`).bind(agent).run();
    const aud = await this.db.prepare(`SELECT COUNT(*) AS n FROM audit_events WHERE actor = 'erased_subject'`).first<{ n: number }>();
    counts.auditPseudonymised = Number(aud?.n ?? 0);
    return counts;
  }

  // ---- Meme jobs & artifacts (PRJ-6059) ----
  private rowToMemeJob(r: any): MemeJob {
    return {
      version: "meme-job-v1",
      jobId: r.job_id,
      storyId: r.story_id,
      clusterId: r.cluster_id ?? null,
      agent: r.agent,
      templateId: r.template_id,
      status: r.status,
      artifactId: r.artifact_id ?? null,
      error: r.error ?? null,
      createdAt: r.created_at,
      completedAt: r.completed_at ?? null,
    };
  }

  async saveMemeJob(rec: MemeJob): Promise<void> {
    await this.db
      .prepare(`INSERT INTO meme_jobs (job_id,story_id,cluster_id,agent,template_id,status,artifact_id,error,created_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(job_id) DO UPDATE SET status=excluded.status, artifact_id=excluded.artifact_id, error=excluded.error, completed_at=excluded.completed_at`)
      .bind(rec.jobId, rec.storyId, rec.clusterId, rec.agent, rec.templateId, rec.status, rec.artifactId, rec.error, rec.createdAt, rec.completedAt)
      .run();
  }

  async getMemeJob(jobId: string): Promise<MemeJob | undefined> {
    const r = await this.db.prepare(`SELECT * FROM meme_jobs WHERE job_id = ?`).bind(jobId).first<any>();
    return r ? this.rowToMemeJob(r) : undefined;
  }

  async listMemeJobs(opts: { storyId?: string; clusterId?: string; status?: string; limit?: number } = {}): Promise<MemeJob[]> {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.storyId) { clauses.push("story_id = ?"); binds.push(opts.storyId); }
    if (opts.clusterId) { clauses.push("cluster_id = ?"); binds.push(opts.clusterId); }
    if (opts.status) { clauses.push("status = ?"); binds.push(opts.status); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(500, opts.limit ?? 100));
    const { results } = await this.db.prepare(`SELECT * FROM meme_jobs ${where} ORDER BY created_at DESC, job_id ASC LIMIT ?`).bind(...binds, limit).all<any>();
    return results.map((r: any) => this.rowToMemeJob(r));
  }

  private rowToMemeArtifact(r: any): MemeArtifact {
    return {
      version: "meme-artifact-v1",
      artifactId: r.artifact_id,
      jobId: r.job_id,
      storyId: r.story_id,
      clusterId: r.cluster_id ?? null,
      briefId: r.brief_id ?? null,
      claimId: r.claim_id ?? null,
      templateId: r.template_id,
      templateVersion: r.template_version,
      inputStoryIds: JSON.parse(r.input_story_ids_json ?? "[]"),
      inputClusterIds: JSON.parse(r.input_cluster_ids_json ?? "[]"),
      caption: r.caption,
      captionVariantId: r.caption_variant_id ?? null,
      captionStyle: r.caption_style ?? null,
      modelVersion: r.model_version,
      r2Keys: JSON.parse(r.r2_keys_json ?? "[]"),
      dimensions: { width: Number(r.width), height: Number(r.height) },
      moderationStatus: r.moderation_status,
      moderationReason: r.moderation_reason ?? null,
      licence: JSON.parse(r.licence_json ?? "{}"),
      attribution: r.attribution,
      disclosure: r.disclosure_json ? JSON.parse(r.disclosure_json) : memeDisclosure(r.caption),
      sourceUrl: r.source_url ?? null,
      agent: r.agent,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      expiresAt: r.expires_at,
    };
  }

  async saveMemeArtifact(rec: MemeArtifact): Promise<void> {
    await this.db
      .prepare(`INSERT INTO meme_artifacts (artifact_id,job_id,story_id,cluster_id,brief_id,claim_id,template_id,template_version,input_story_ids_json,input_cluster_ids_json,caption,caption_variant_id,caption_style,model_version,r2_keys_json,width,height,moderation_status,moderation_reason,licence_json,attribution,source_url,agent,created_at,updated_at,expires_at,disclosure_json)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(artifact_id) DO UPDATE SET moderation_status=excluded.moderation_status, moderation_reason=excluded.moderation_reason, updated_at=excluded.updated_at`)
      .bind(
        rec.artifactId, rec.jobId, rec.storyId, rec.clusterId, rec.briefId, rec.claimId, rec.templateId, rec.templateVersion,
        JSON.stringify(rec.inputStoryIds), JSON.stringify(rec.inputClusterIds), rec.caption, rec.captionVariantId, rec.captionStyle,
        rec.modelVersion, JSON.stringify(rec.r2Keys), rec.dimensions.width, rec.dimensions.height, rec.moderationStatus, rec.moderationReason,
        JSON.stringify(rec.licence), rec.attribution, rec.sourceUrl, rec.agent, rec.createdAt, rec.updatedAt, rec.expiresAt, JSON.stringify(rec.disclosure),
      )
      .run();
  }

  async getMemeArtifact(artifactId: string): Promise<MemeArtifact | undefined> {
    const r = await this.db.prepare(`SELECT * FROM meme_artifacts WHERE artifact_id = ?`).bind(artifactId).first<any>();
    return r ? this.rowToMemeArtifact(r) : undefined;
  }

  async listMemeArtifacts(opts: { storyId?: string; clusterId?: string; status?: string; limit?: number } = {}): Promise<MemeArtifact[]> {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.storyId) { clauses.push("story_id = ?"); binds.push(opts.storyId); }
    if (opts.clusterId) { clauses.push("cluster_id = ?"); binds.push(opts.clusterId); }
    if (opts.status) { clauses.push("moderation_status = ?"); binds.push(opts.status); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(500, opts.limit ?? 100));
    const { results } = await this.db.prepare(`SELECT * FROM meme_artifacts ${where} ORDER BY created_at DESC, artifact_id ASC LIMIT ?`).bind(...binds, limit).all<any>();
    return results.map((r: any) => this.rowToMemeArtifact(r));
  }

  // ---- Meme outcome feedback (PRJ-5973) ----
  private rowToMemeOutcome(r: any): MemeOutcome {
    return {
      version: "meme-outcome-v1",
      outcomeId: r.outcome_id,
      storyId: r.story_id,
      clusterId: r.cluster_id ?? null,
      agent: r.agent,
      claimId: r.claim_id ?? null,
      state: r.state,
      postedUrl: r.posted_url ?? null,
      performanceBucket: r.performance_bucket,
      platform: r.platform ?? null,
      metrics: r.metrics_json ? JSON.parse(r.metrics_json) : null,
      note: r.note ?? null,
      createdAt: r.created_at,
    };
  }

  async saveMemeOutcome(rec: MemeOutcome): Promise<void> {
    await this.db
      .prepare(`INSERT INTO meme_outcomes (outcome_id, story_id, cluster_id, agent, claim_id, state, posted_url, performance_bucket, platform, metrics_json, note, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(outcome_id) DO UPDATE SET note=excluded.note, posted_url=excluded.posted_url, state=excluded.state, performance_bucket=excluded.performance_bucket, metrics_json=excluded.metrics_json`)
      .bind(rec.outcomeId, rec.storyId, rec.clusterId, rec.agent, rec.claimId, rec.state, rec.postedUrl, rec.performanceBucket, rec.platform, rec.metrics ? JSON.stringify(rec.metrics) : null, rec.note, rec.createdAt)
      .run();
  }

  async getMemeOutcome(outcomeId: string): Promise<MemeOutcome | undefined> {
    const r = await this.db.prepare(`SELECT * FROM meme_outcomes WHERE outcome_id = ?`).bind(outcomeId).first<any>();
    return r ? this.rowToMemeOutcome(r) : undefined;
  }

  async listMemeOutcomes(opts: { storyId?: string; clusterId?: string; agent?: string; state?: string; limit?: number } = {}): Promise<MemeOutcome[]> {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.storyId) { clauses.push("story_id = ?"); binds.push(opts.storyId); }
    if (opts.clusterId) { clauses.push("cluster_id = ?"); binds.push(opts.clusterId); }
    if (opts.agent) { clauses.push("agent = ?"); binds.push(opts.agent); }
    if (opts.state) { clauses.push("state = ?"); binds.push(opts.state); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(1000, opts.limit ?? 200));
    const { results } = await this.db.prepare(`SELECT * FROM meme_outcomes ${where} ORDER BY created_at DESC, outcome_id ASC LIMIT ?`).bind(...binds, limit).all<any>();
    return results.map((r: any) => this.rowToMemeOutcome(r));
  }

  // ---- ClaimReview structured data (PRJ-5661) ----
  private rowToClaimReview(r: any): ClaimReviewRecord {
    return {
      version: "claim-review-v1",
      reviewId: r.review_id,
      recordId: r.record_id,
      logicalVersion: Number(r.logical_version),
      sourceId: r.source_id,
      sourceName: r.source_name,
      url: r.url,
      claimReviewed: r.claim_reviewed,
      originalRating: r.original_rating,
      normalizedVerdict: r.normalized_verdict,
      ratingRule: r.rating_rule,
      ratingConfidence: Number(r.rating_confidence),
      reviewDate: r.review_date ?? null,
      publisherName: r.publisher_name ?? null,
      itemReviewedName: r.item_reviewed_name ?? null,
      claimUrl: r.claim_url ?? null,
      provenance: JSON.parse(r.provenance_json ?? "{}"),
      supersedes: r.supersedes ?? null,
      fetchedAt: r.fetched_at,
    };
  }

  async saveClaimReview(rec: ClaimReviewRecord): Promise<void> {
    await this.db
      .prepare(`INSERT INTO claim_reviews (record_id,review_id,logical_version,source_id,source_name,url,claim_reviewed,original_rating,normalized_verdict,rating_rule,rating_confidence,review_date,publisher_name,item_reviewed_name,claim_url,provenance_json,supersedes,fetched_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(record_id) DO UPDATE SET normalized_verdict=excluded.normalized_verdict, original_rating=excluded.original_rating, provenance_json=excluded.provenance_json`)
      .bind(rec.recordId, rec.reviewId, rec.logicalVersion, rec.sourceId, rec.sourceName, rec.url, rec.claimReviewed, rec.originalRating, rec.normalizedVerdict, rec.ratingRule, rec.ratingConfidence, rec.reviewDate, rec.publisherName, rec.itemReviewedName, rec.claimUrl, JSON.stringify(rec.provenance), rec.supersedes, rec.fetchedAt)
      .run();
  }

  async getClaimReview(recordId: string): Promise<ClaimReviewRecord | undefined> {
    const r = await this.db.prepare(`SELECT * FROM claim_reviews WHERE record_id = ?`).bind(recordId).first<any>();
    return r ? this.rowToClaimReview(r) : undefined;
  }

  async listClaimReviews(opts: { reviewId?: string; sourceId?: string; limit?: number } = {}): Promise<ClaimReviewRecord[]> {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.reviewId) { clauses.push("review_id = ?"); binds.push(opts.reviewId); }
    if (opts.sourceId) { clauses.push("source_id = ?"); binds.push(opts.sourceId); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(5000, opts.limit ?? 500));
    const { results } = await this.db.prepare(`SELECT * FROM claim_reviews ${where} ORDER BY logical_version DESC, review_date DESC, record_id ASC LIMIT ?`).bind(...binds, limit).all<any>();
    return results.map((r: any) => this.rowToClaimReview(r));
  }

  // ---- Story timeline snapshots + updates feed (PRJ-5700..5705) ----
  private rowToClusterVersion(r: any): ClusterVersionSnapshot {
    return JSON.parse(r.snapshot_json) as ClusterVersionSnapshot;
  }

  private rowToUpdateEvent(r: any): UpdateEvent {
    return JSON.parse(r.payload_json) as UpdateEvent;
  }

  async saveClusterVersion(snapshot: ClusterVersionSnapshot): Promise<void> {
    await this.db
      .prepare(`INSERT INTO cluster_versions (cluster_id, version, captured_at, snapshot_json, created_at) VALUES (?,?,?,?,?) ON CONFLICT(cluster_id, version) DO NOTHING`)
      .bind(snapshot.clusterId, snapshot.snapshotVersion, snapshot.capturedAt, JSON.stringify(snapshot), snapshot.capturedAt)
      .run();
  }

  async getClusterVersion(clusterId: string, version: number): Promise<ClusterVersionSnapshot | undefined> {
    const r: any = await this.db.prepare(`SELECT * FROM cluster_versions WHERE cluster_id = ? AND version = ?`).bind(clusterId, version).first();
    return r ? this.rowToClusterVersion(r) : undefined;
  }

  async listClusterVersions(clusterId: string, opts: { limit?: number } = {}): Promise<ClusterVersionSnapshot[]> {
    const limit = Math.max(1, Math.min(1000, opts.limit ?? 200));
    const { results } = await this.db.prepare(`SELECT * FROM cluster_versions WHERE cluster_id = ? ORDER BY version DESC LIMIT ?`).bind(clusterId, limit).all<any>();
    return (results ?? []).map((r: any) => this.rowToClusterVersion(r)).sort((a, b) => a.snapshotVersion - b.snapshotVersion);
  }

  async saveUpdateEvent(event: UpdateEvent): Promise<void> {
    await this.db
      .prepare(`INSERT INTO update_events (event_id, cluster_id, event_at, kind, topics_json, entities_json, payload_json, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING`)
      .bind(event.eventId, event.clusterId, event.eventAt, event.kind, JSON.stringify(event.topics ?? []), JSON.stringify(event.entities ?? []), JSON.stringify(event), event.eventAt)
      .run();
  }

  async getUpdateEvent(eventId: string): Promise<UpdateEvent | undefined> {
    const r: any = await this.db.prepare(`SELECT * FROM update_events WHERE event_id = ?`).bind(eventId).first();
    return r ? this.rowToUpdateEvent(r) : undefined;
  }

  async listUpdateEvents(opts: { clusterId?: string; limit?: number } = {}): Promise<UpdateEvent[]> {
    const limit = Math.max(1, Math.min(5000, opts.limit ?? 1000));
    const where = opts.clusterId ? "WHERE cluster_id = ?" : "";
    const stmt = this.db.prepare(`SELECT * FROM update_events ${where} ORDER BY event_at DESC, event_id DESC LIMIT ?`);
    const { results } = opts.clusterId ? await stmt.bind(opts.clusterId, limit).all<any>() : await stmt.bind(limit).all<any>();
    return (results ?? []).map((r: any) => this.rowToUpdateEvent(r));
  }

  // ---- AI cost accounting events (PRJ-5712) ----
  async saveAiCostEvent(event: AiCostEvent): Promise<void> {
    await this.db
      .prepare(`INSERT INTO ai_cost_events (event_id, day, occurred_at, task, provider, model, story_id, cluster_id, input_tokens, output_tokens, calls, cache_hit, usd, saved_usd, registry_entry_id, prompt_version, payload_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING`)
      .bind(event.eventId, event.day, event.occurredAt, event.task, event.provider, event.model, event.storyId, event.clusterId, event.inputTokens, event.outputTokens, event.calls, event.cacheHit ? 1 : 0, event.usd, event.savedUsd, event.registryEntryId, event.promptVersion, JSON.stringify(event))
      .run();
  }

  async listAiCostEvents(opts: { day?: string; storyId?: string; clusterId?: string; limit?: number } = {}): Promise<AiCostEvent[]> {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.day) { clauses.push("day = ?"); binds.push(opts.day); }
    if (opts.storyId) { clauses.push("story_id = ?"); binds.push(opts.storyId); }
    if (opts.clusterId) { clauses.push("cluster_id = ?"); binds.push(opts.clusterId); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(5000, opts.limit ?? 1000));
    const { results } = await this.db.prepare(`SELECT payload_json FROM ai_cost_events ${where} ORDER BY occurred_at ASC, event_id ASC LIMIT ?`).bind(...binds, limit).all<any>();
    return (results ?? []).map((r: any) => JSON.parse(r.payload_json) as AiCostEvent);
  }

  // ---- Raw payload archive metadata (PRJ-6089) ----
  async saveRawArchive(rec: RawArchiveRecord) {
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO raw_archive (content_hash, feed_id, r2_key, fetched_at, expires_at, bytes, source_id, content_type, encoding, original_bytes)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(rec.contentHash, rec.feedId, rec.r2Key, rec.fetchedAt, rec.expiresAt, rec.bytes, rec.sourceId, rec.contentType, rec.encoding, rec.originalBytes)
      .run();
  }

  async getRawArchive(contentHash: string) {
    const r = await this.db.prepare(`SELECT * FROM raw_archive WHERE content_hash = ?`).bind(contentHash).first<any>();
    return r ? rowToRawArchive(r) : undefined;
  }

  async listRawArchive() {
    const { results } = await this.db.prepare(`SELECT * FROM raw_archive ORDER BY fetched_at DESC, content_hash ASC`).all<any>();
    return results.map(rowToRawArchive);
  }

  async deleteRawArchive(contentHash: string) {
    await this.db.prepare(`DELETE FROM raw_archive_links WHERE content_hash = ?`).bind(contentHash).run();
    await this.db.prepare(`DELETE FROM raw_archive WHERE content_hash = ?`).bind(contentHash).run();
  }

  async linkRawArchive(contentHash: string, articleId: string) {
    await this.db.prepare(`INSERT OR IGNORE INTO raw_archive_links (content_hash, article_id) VALUES (?,?)`).bind(contentHash, articleId).run();
  }

  async linkRawArchives(links: { contentHash: string; articleId: string }[]) {
    const stmts = links.map((l) =>
      this.db.prepare(`INSERT OR IGNORE INTO raw_archive_links (content_hash, article_id) VALUES (?,?)`).bind(l.contentHash, l.articleId),
    );
    await this.execBatch(stmts);
  }

  async listRawArchiveLinks(contentHash?: string) {
    const { results } = contentHash
      ? await this.db.prepare(`SELECT content_hash, article_id FROM raw_archive_links WHERE content_hash = ?`).bind(contentHash).all<any>()
      : await this.db.prepare(`SELECT content_hash, article_id FROM raw_archive_links`).all<any>();
    return results.map((r: any) => ({ contentHash: r.content_hash, articleId: r.article_id }));
  }

  // ---- Agent cost analytics + job kills (PRJ-6210) ----
  async addCostEvent(ev: AgentCostEvent) {
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO agent_cost_events (event_id, ts, day, agent, job_id, run_id, task, provider, model, input_tokens, output_tokens, usd, meta_json)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(ev.eventId, ev.ts, ev.day, ev.agent, ev.jobId, ev.runId, ev.task, ev.provider, ev.model, ev.inputTokens, ev.outputTokens, ev.usd, ev.meta ? JSON.stringify(ev.meta) : null)
      .run();
  }

  async listCostEvents(opts: { day?: string; agent?: string; jobId?: string } = {}) {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    if (opts.day) {
      clauses.push("day = ?");
      binds.push(opts.day);
    }
    if (opts.agent) {
      clauses.push("agent = ?");
      binds.push(opts.agent);
    }
    if (opts.jobId) {
      clauses.push("job_id = ?");
      binds.push(opts.jobId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const { results } = await this.db.prepare(`SELECT * FROM agent_cost_events ${where} ORDER BY ts ASC, event_id ASC`).bind(...binds).all<any>();
    return results.map(rowToCostEvent);
  }

  async saveJobKill(rec: AgentJobKillRecord) {
    await this.db
      .prepare(
        `INSERT INTO agent_job_kills (job_id, killed_at, reason, killed_by, active) VALUES (?,?,?,?,?)
         ON CONFLICT(job_id) DO UPDATE SET killed_at=excluded.killed_at, reason=excluded.reason, killed_by=excluded.killed_by, active=excluded.active`,
      )
      .bind(rec.jobId, rec.killedAt, rec.reason, rec.killedBy, rec.active ? 1 : 0)
      .run();
  }

  async listJobKills() {
    const { results } = await this.db.prepare(`SELECT * FROM agent_job_kills ORDER BY killed_at DESC, job_id ASC`).all<any>();
    return results.map((r: any) => ({ jobId: r.job_id, killedAt: r.killed_at, reason: r.reason, killedBy: r.killed_by, active: Boolean(r.active) })) as AgentJobKillRecord[];
  }

  // ---- Incidents / status page (PRJ-6217) ----
  async saveIncident(rec: IncidentRecord) {
    await this.db
      .prepare(
        `INSERT INTO incidents (incident_id, type, severity, status, title, summary, affected_json, approval_chain_json, created_at, updated_at, resolved_at, created_by, meta_json)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(incident_id) DO UPDATE SET type=excluded.type, severity=excluded.severity, status=excluded.status, title=excluded.title, summary=excluded.summary, affected_json=excluded.affected_json, approval_chain_json=excluded.approval_chain_json, updated_at=excluded.updated_at, resolved_at=excluded.resolved_at, meta_json=excluded.meta_json`,
      )
      .bind(rec.incidentId, rec.type, rec.severity, rec.status, rec.title, rec.summary, JSON.stringify(rec.affected), JSON.stringify(rec.approvalChain), rec.createdAt, rec.updatedAt, rec.resolvedAt, rec.createdBy, rec.meta ? JSON.stringify(rec.meta) : null)
      .run();
  }

  async getIncident(incidentId: string) {
    const r = await this.db.prepare(`SELECT * FROM incidents WHERE incident_id = ?`).bind(incidentId).first<any>();
    return r ? rowToIncident(r) : undefined;
  }

  async listIncidents() {
    const { results } = await this.db.prepare(`SELECT * FROM incidents ORDER BY created_at DESC, incident_id ASC`).all<any>();
    return results.map(rowToIncident);
  }

  async addIncidentUpdate(rec: IncidentUpdateRecord) {
    await this.db
      .prepare(
        `INSERT INTO incident_updates (update_id, incident_id, status, message, author, approvals_json, publish_state, created_at, published_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .bind(rec.updateId, rec.incidentId, rec.status, rec.message, rec.author, JSON.stringify(rec.approvals), rec.publishState, rec.createdAt, rec.publishedAt)
      .run();
  }

  async updateIncidentUpdate(updateId: string, patch: Partial<IncidentUpdateRecord>) {
    const existing = await this.db.prepare(`SELECT * FROM incident_updates WHERE update_id = ?`).bind(updateId).first<any>();
    if (!existing) return;
    const cur = rowToIncidentUpdate(existing);
    const next: IncidentUpdateRecord = {
      ...cur,
      ...patch,
      approvals: patch.approvals ?? cur.approvals,
    };
    await this.db
      .prepare(`UPDATE incident_updates SET status = ?, message = ?, approvals_json = ?, publish_state = ?, published_at = ? WHERE update_id = ?`)
      .bind(next.status, next.message, JSON.stringify(next.approvals), next.publishState, next.publishedAt, updateId)
      .run();
  }

  async listIncidentUpdates(incidentId?: string) {
    const { results } = incidentId
      ? await this.db.prepare(`SELECT * FROM incident_updates WHERE incident_id = ? ORDER BY created_at ASC, update_id ASC`).bind(incidentId).all<any>()
      : await this.db.prepare(`SELECT * FROM incident_updates ORDER BY created_at ASC, update_id ASC`).all<any>();
    return results.map(rowToIncidentUpdate);
  }

  async getLatestSourceRegistryRevision(): Promise<SourceRegistryRevisionRecord | undefined> {
    const r = await this.db.prepare(`SELECT * FROM source_registry_revisions ORDER BY revision DESC LIMIT 1`).first<any>();
    return r ? rowToSourceRegistryRevision(r) : undefined;
  }

  async getSourceRegistryRevision(revision: number): Promise<SourceRegistryRevisionRecord | undefined> {
    const r = await this.db.prepare(`SELECT * FROM source_registry_revisions WHERE revision = ?`).bind(revision).first<any>();
    return r ? rowToSourceRegistryRevision(r) : undefined;
  }

  /** Summaries only: a full snapshot is tens of kilobytes, so history never loads them. */
  async listSourceRegistryRevisions(filter: SourceRegistryRevisionFilter = {}): Promise<SourceRegistryRevisionSummary[]> {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.targetType) (where.push("target_type = ?"), args.push(filter.targetType));
    if (filter.targetId) (where.push("target_id = ?"), args.push(filter.targetId));
    const lim = Math.min(Math.max(Math.floor(filter.limit ?? 50), 1), 200);
    const { results } = await this.db
      .prepare(
        `SELECT revision, saved_at, saved_by, action, target_type, target_id, summary, notes, request_id, publishers_count, feeds_count, enabled_feeds_count
         FROM source_registry_revisions ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY revision DESC LIMIT ?`,
      )
      .bind(...args, lim)
      .all<any>();
    return results.map((r) => ({
      ...rowToRevisionMeta(r),
      counts: { publishers: Number(r.publishers_count), feeds: Number(r.feeds_count), enabledFeeds: Number(r.enabled_feeds_count) },
    }));
  }

  /** Saves the snapshot and the changed registry rows as one batch, so a conflict or error saves nothing. */
  async saveSourceRegistryRevision(rec: SourceRegistryRevisionRecord) {
    const now = rec.savedAt;
    const { publishers, feeds } = rec.registry;
    const stmts: D1Stmt[] = [
      this.db
        .prepare(
          `INSERT INTO source_registry_revisions (revision, saved_at, saved_by, action, target_type, target_id, summary, notes, registry_json, publishers_count, feeds_count, enabled_feeds_count, request_id)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(rec.revision, rec.savedAt, rec.savedBy, rec.action, rec.targetType, rec.targetId, rec.summary, rec.notes ?? null, JSON.stringify(rec.registry), publishers.length, feeds.length, feeds.filter((f) => f.enabled).length, rec.requestId ?? null),
    ];
    for (const p of publishers) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO publishers (id,name,homepage,ownership,ownership_type,region,language,verticals_json,trust_tier,attribution_text,notes,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, homepage=excluded.homepage, ownership=excluded.ownership, ownership_type=excluded.ownership_type, region=excluded.region, language=excluded.language, verticals_json=excluded.verticals_json, trust_tier=excluded.trust_tier, attribution_text=excluded.attribution_text, notes=excluded.notes, updated_at=excluded.updated_at
               WHERE (publishers.name,publishers.homepage,publishers.ownership,publishers.ownership_type,publishers.region,publishers.language,publishers.verticals_json,publishers.trust_tier,publishers.attribution_text,publishers.notes) IS NOT (excluded.name,excluded.homepage,excluded.ownership,excluded.ownership_type,excluded.region,excluded.language,excluded.verticals_json,excluded.trust_tier,excluded.attribution_text,excluded.notes)`,
          )
          .bind(p.id, p.name, p.homepage, p.ownership, p.ownershipType, p.region, p.language, JSON.stringify(p.verticals), p.trustTier, p.attributionText, p.notes ?? null, now, now),
      );
    }
    for (const f of feeds) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO feeds (id,source_id,kind,url,enabled,requires_key,key_env,cadence_minutes,priority,licence_status,paywall,excerpt_limit,image_rights,attribution_text,tos_url,tos_checked_at,robots_status,region,language,query,notes,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET source_id=excluded.source_id, kind=excluded.kind, url=excluded.url, enabled=excluded.enabled, requires_key=excluded.requires_key, key_env=excluded.key_env, cadence_minutes=excluded.cadence_minutes, priority=excluded.priority, licence_status=excluded.licence_status, paywall=excluded.paywall, excerpt_limit=excluded.excerpt_limit, image_rights=excluded.image_rights, attribution_text=excluded.attribution_text, tos_url=excluded.tos_url, tos_checked_at=excluded.tos_checked_at, robots_status=excluded.robots_status, region=excluded.region, language=excluded.language, query=excluded.query, notes=excluded.notes, updated_at=excluded.updated_at
               WHERE (feeds.source_id,feeds.kind,feeds.url,feeds.enabled,feeds.requires_key,feeds.key_env,feeds.cadence_minutes,feeds.priority,feeds.licence_status,feeds.paywall,feeds.excerpt_limit,feeds.image_rights,feeds.attribution_text,feeds.tos_url,feeds.tos_checked_at,feeds.robots_status,feeds.region,feeds.language,feeds.query,feeds.notes) IS NOT (excluded.source_id,excluded.kind,excluded.url,excluded.enabled,excluded.requires_key,excluded.key_env,excluded.cadence_minutes,excluded.priority,excluded.licence_status,excluded.paywall,excluded.excerpt_limit,excluded.image_rights,excluded.attribution_text,excluded.tos_url,excluded.tos_checked_at,excluded.robots_status,excluded.region,excluded.language,excluded.query,excluded.notes)`,
          )
          .bind(
            f.id, f.sourceId, f.kind, f.url, f.enabled ? 1 : 0, f.requiresKey ? 1 : 0, f.keyEnv ?? null, f.cadenceMinutes, f.priority, f.licenceStatus,
            f.paywall ? 1 : 0, f.excerptLimit, f.imageRights, f.attributionText, f.tosUrl ?? null, f.tosCheckedAt ?? null, f.robotsStatus, f.region, f.language,
            f.query ?? null, f.notes ?? null, now, now,
          ),
      );
    }
    await this.execBatch(stmts, stmts.length);
    // Historical article rows keep referencing removed feeds/publishers, so retired registry rows stay in place
    // (the revision snapshot table is authoritative for ingest/admin reads).
  }
}

function rowToSourceRegistryRevision(r: any): SourceRegistryRevisionRecord {
  return { ...rowToRevisionMeta(r), registry: JSON.parse(r.registry_json) };
}

function rowToRevisionMeta(r: any): Omit<SourceRegistryRevisionRecord, "registry"> {
  return {
    revision: Number(r.revision),
    savedAt: r.saved_at,
    savedBy: r.saved_by,
    action: r.action,
    targetType: r.target_type === "feed" ? "feed" : "publisher",
    targetId: r.target_id,
    summary: r.summary,
    notes: r.notes ?? null,
    requestId: r.request_id ?? null,
  };
}

function rowToRawArchive(r: any): RawArchiveRecord {
  return {
    contentHash: r.content_hash,
    feedId: r.feed_id,
    sourceId: r.source_id ?? null,
    r2Key: r.r2_key,
    fetchedAt: r.fetched_at,
    expiresAt: r.expires_at,
    bytes: Number(r.bytes ?? 0),
    originalBytes: Number(r.original_bytes ?? r.bytes ?? 0),
    contentType: r.content_type ?? null,
    encoding: r.encoding === "identity" ? "identity" : "gzip",
    createdAt: r.fetched_at,
  };
}

function rowToCostEvent(r: any): AgentCostEvent {
  return {
    eventId: r.event_id,
    ts: r.ts,
    day: r.day,
    agent: r.agent,
    jobId: r.job_id ?? null,
    runId: r.run_id ?? null,
    task: r.task ?? null,
    provider: r.provider ?? "",
    model: r.model ?? "",
    inputTokens: Number(r.input_tokens ?? 0),
    outputTokens: Number(r.output_tokens ?? 0),
    usd: Number(r.usd ?? 0),
    ...(r.meta_json ? { meta: JSON.parse(r.meta_json) } : {}),
  };
}

function rowToIncident(r: any): IncidentRecord {
  return {
    incidentId: r.incident_id,
    type: r.type as IncidentType,
    severity: r.severity as IncidentSeverity,
    status: r.status as IncidentStatus,
    title: r.title,
    summary: r.summary,
    affected: JSON.parse(r.affected_json ?? "[]"),
    approvalChain: JSON.parse(r.approval_chain_json ?? "[]"),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    resolvedAt: r.resolved_at ?? null,
    createdBy: r.created_by,
    ...(r.meta_json ? { meta: JSON.parse(r.meta_json) } : {}),
  };
}

function rowToOutletAppeal(r: any): OutletAppealRecord {
  return {
    appealId: r.appeal_id,
    sourceId: r.source_id,
    contactEmail: r.contact_email,
    type: r.type as OutletAppealType,
    clusterId: r.cluster_id ?? null,
    storyId: r.story_id ?? null,
    statement: r.statement,
    evidenceUrls: JSON.parse(r.evidence_urls_json ?? "[]"),
    status: r.status as OutletAppealStatus,
    action: (r.action ?? null) as OutletAppealAction | null,
    resolution: r.resolution ?? null,
    reviewer: r.reviewer ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    resolvedAt: r.resolved_at ?? null,
    slaDueAt: r.sla_due_at,
    slaHours: Number(r.sla_hours ?? 120),
  };
}

function rowToSourceQuarantine(r: Record<string, any>): SourceQuarantineRecord {
  return {
    sourceId: r.source_id,
    reason: r.reason,
    quarantinedAt: r.quarantined_at,
    quarantinedBy: r.quarantined_by,
    releasedAt: r.released_at ?? null,
    releasedBy: r.released_by ?? null,
    incidentOpenedAt: r.incident_opened_at ?? null,
  };
}

function rowToIncidentUpdate(r: any): IncidentUpdateRecord {
  return {
    updateId: r.update_id,
    incidentId: r.incident_id,
    status: r.status as IncidentStatus,
    message: r.message,
    author: r.author,
    approvals: JSON.parse(r.approvals_json ?? "[]") as IncidentApproval[],
    publishState: r.publish_state === "published" ? "published" : "pending_approval",
    createdAt: r.created_at,
    publishedAt: r.published_at ?? null,
  };
}
