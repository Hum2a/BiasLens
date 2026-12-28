/**
 * Backup / restore / DR drill runner (PRJ-6215).
 * Seeds a representative store (stories, clusters with a quarantined cluster = moderation history, claims,
 * feedback, audit events, corrections, overrides), creates a backup snapshot, restores into a fresh store,
 * verifies integrity + RTO/RPO and optionally writes docs/ops/DR_DRILL_REPORT.md.
 * Usage: tsx scripts/dr-drill.ts [--json] [--write docs/ops/DR_DRILL_REPORT.md]
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { runPipeline } from "@biaslens/core";
import { parseFeedXml } from "@biaslens/ingestion";
import { MemoryStore } from "../apps/api/src/store";
import { runRestoreDrill } from "../apps/api/src/backup";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");

async function buildSeedStore(): Promise<MemoryStore> {
  const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
  const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
  const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  const pipeline = runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
  const story = pipeline.stories.find((s) => s.lifecycle === "active" && (s.scores?.risk.score ?? 0) < 85)!;
  const cluster = pipeline.clusters.find((c) => c.representativeArticleId === story.id) ?? pipeline.clusters[0];
  // Claims + feedback (including a converted pick).
  const claimId = "clm_backup_demo_1";
  await store.saveClaim({
    claimId,
    storyId: story.id,
    clusterId: cluster.id,
    agent: "meme-agent",
    intent: "meme",
    status: "converted",
    createdAt: "2026-12-28T11:00:00Z",
    expiresAt: "2026-12-28T11:30:00Z",
    releasedAt: null,
    idempotencyKey: null,
    targetSlot: null,
    agentProfile: { name: "Meme Agent", owner: "opencode", purpose: "meme creation" },
    requestId: "req_backup_demo",
  });
  await store.addFeedback({
    feedbackId: "fb_backup_demo_1",
    storyId: story.id,
    claimId,
    agent: "meme-agent",
    reasonCode: "great",
    outcome: "posted",
    postedUrl: "https://meme.humza.website/p/backup-demo",
    note: "drill seed",
    createdAt: "2026-12-28T11:15:00Z",
  });
  // Moderation history: one cluster quarantined by human review + correction + audit trail.
  const otherCluster = pipeline.clusters.find((c) => c.id !== cluster.id) ?? cluster;
  await store.setClusterLifecycle(otherCluster.id, "quarantined");
  await store.saveCorrection({
    id: "cor_backup_demo_1",
    sourceId: otherCluster.sourceIds[0] ?? "bbc-news",
    clusterId: otherCluster.id,
    storyId: otherCluster.representativeArticleId,
    type: "correction",
    severity: "minor",
    originalHeadline: otherCluster.representativeHeadline,
    correctedHeadline: `${otherCluster.representativeHeadline} (corrected)`,
    note: "drill correction",
    sourceUrl: "https://www.bbc.co.uk/news/drill-correction",
    publishedAt: "2026-12-28T10:30:00Z",
    detectedAt: "2026-12-28T11:40:00Z",
    responseTimeMinutes: 70,
    createdBy: "opencode",
  });
  await store.saveLabelOverride({
    overrideId: "ov_backup_demo_1",
    targetType: "cluster",
    clusterId: otherCluster.id,
    storyId: null,
    value: "quarantined_by_review",
    reason: "drill moderation history",
    author: "opencode",
    createdAt: "2026-12-28T11:45:00Z",
    expiresAt: null,
    status: "active",
    revokedAt: null,
    expiredAt: null,
  });
  await store.addAuditEvent({ ts: "2026-12-28T11:45:00Z", actor: "opencode", actorProfile: null, action: "moderation.review", targetType: "cluster", targetId: otherCluster.id, meta: { decision: "quarantine", requestId: "req_backup_demo" }, requestId: "req_backup_demo" });
  await store.addAuditEvent({ ts: "2026-12-28T11:46:00Z", actor: "opencode", actorProfile: null, action: "label.override_created", targetType: "cluster", targetId: otherCluster.id, meta: { overrideId: "ov_backup_demo_1", requestId: "req_backup_demo" }, requestId: "req_backup_demo" });
  return store;
}

const args = process.argv.slice(2);
const sourceStore = await buildSeedStore();
const backupAt = new Date(NOW.getTime() - 4 * 60_000); // snapshot taken 4 minutes before the incident/restore
const drill = await runRestoreDrill({ sourceStore, now: NOW, backupAt, env: {} });

if (args.includes("--json")) {
  console.log(JSON.stringify(drill, null, 2));
} else {
  console.log(`DR restore drill: ${drill.passed ? "PASS" : "FAIL"} | RTO ${drill.rtoMinutes} min (target <= ${drill.targets.rtoMinutes}) | RPO ${drill.rpoMinutes} min (target <= ${drill.targets.rpoMinutes})`);
  console.log(`  restored: ${JSON.stringify(drill.restore.restored)}`);
  console.log(`  integrity=${drill.intact} audit=${drill.auditHistoryIntact} moderation=${drill.moderationHistoryIntact} claims=${drill.claimsHistoryIntact}`);
}

const outIdx = args.indexOf("--write");
if (outIdx >= 0) {
  const out = path.resolve(root, args[outIdx + 1] ?? "docs/ops/DR_DRILL_REPORT.md");
  const md = [
    "# Backup / restore / DR drill report (PRJ-6215)",
    "",
    "- **Generated by:** `npm run dr:drill -- --write docs/ops/DR_DRILL_REPORT.md` (in-memory logical backup + restore into a fresh store; no production data)",
    `- **Drill at:** ${drill.drillAt}`,
    `- **Backup snapshot at:** ${drill.backupAt} (hash \`${drill.snapshot.hash.slice(0, 16)}…\`)`,
    `- **Result:** **${drill.passed ? "PASS" : "FAIL"}**`,
    `- **RTO:** ${drill.rtoMinutes} minutes (target ≤ ${drill.targets.rtoMinutes} minutes) — ${drill.meetsRto ? "PASS" : "FAIL"}`,
    `- **RPO:** ${drill.rpoMinutes} minutes (snapshot age; target ≤ ${drill.targets.rpoMinutes} minutes) — ${drill.meetsRpo ? "PASS" : "FAIL"}`,
    "",
    "## Integrity checks",
    "",
    "| Check | Result |",
    "| --- | --- |",
    `| Full snapshot hash match | ${drill.intact ? "PASS" : "FAIL"} |`,
    `| Moderation history intact (cluster lifecycles, corrections, overrides) | ${drill.moderationHistoryIntact ? "PASS" : "FAIL"} |`,
    `| Audit history intact | ${drill.auditHistoryIntact ? "PASS" : "FAIL"} |`,
    `| Claims + feedback intact | ${drill.claimsHistoryIntact ? "PASS" : "FAIL"} |`,
    "",
    "## Restored record counts",
    "",
    "| Record | Count |",
    "| --- | --- |",
    ...Object.entries(drill.restore.restored).map(([k, v]) => `| ${k} | ${v} |`),
    "",
    `Snapshots exclude API key hashes/secrets (rotated through key management); raw payload bytes live in R2 and are referenced by metadata/archive hash. See \`docs/ops/BACKUP_DR.md\`.`,
    "",
  ].join("\n");
  writeFileSync(out, md, "utf8");
  console.log(`wrote ${path.relative(root, out).replace(/\\/g, "/")}`);
}
if (!drill.passed) process.exit(1);
