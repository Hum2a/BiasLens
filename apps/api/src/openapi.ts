import { STRIKE_REASONS } from "@biaslens/shared";

const json = (schema: Record<string, unknown>) => ({ "application/json": { schema } });
const errResp = { description: "Problem details (RFC 9457 style)", content: json({ $ref: "#/components/schemas/Problem" }) };

export function buildOpenApi(baseUrl = "https://biaslens.humza.website") {
  return {
    openapi: "3.1.0",
    info: {
      title: "BiasLens Headline Engine API",
      version: "1.0.0",
      description: "Fresh, clustered, explainable headlines for humans and meme agents. Metadata-only; respect source rights. REST parity for every MCP tool.",
      license: { name: "MIT" },
    },
    servers: [{ url: baseUrl }],
    tags: [{ name: "Reader" }, { name: "Agents" }, { name: "Claims" }, { name: "Handoff" }, { name: "System" }],
    paths: {
      "/api/v1/health": { get: { tags: ["System"], summary: "Health, freshness and kill switches", responses: { "200": { description: "OK", content: json({ type: "object" }) } } } },
      "/api/v1/quickstart": { get: { tags: ["System"], summary: "Agent quickstart", responses: { "200": { description: "Markdown/text quickstart" } } } },
      "/api/v1/openapi.json": { get: { tags: ["System"], summary: "OpenAPI 3.1 spec", responses: { "200": { description: "Spec" } } } },
      "/api/v1/feed": {
        get: {
          tags: ["Reader"],
          summary: "Reader feed with cluster framing and explanations",
          parameters: [
            { name: "preset", in: "query", schema: { type: "string", enum: ["balanced", "breaking", "meme-hunt", "lore-drop", "shitpost", "wholesome", "safe-viral", "deep-dive"] } },
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "topic", in: "query", schema: { type: "string" } },
            { name: "sourceId", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", description: "How many events to return", schema: { type: "integer", minimum: 1, maximum: 60, default: 60 } },
          ],
          responses: { "200": { description: "Ranked feed", content: json({ type: "object" }) } },
        },
      },
      "/api/v1/sources": { get: { tags: ["Reader"], summary: "Source registry (publishers + feeds, no secrets)", responses: { "200": { description: "Registry", content: json({ type: "object" }) } } } },
      "/api/v1/stories": {
        get: {
          tags: ["Agents"],
          summary: "Search stories/clusters (search_stories)",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "preset", in: "query", schema: { type: "string" } },
            { name: "topic", in: "query", schema: { type: "string" } },
            { name: "sourceId", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
            { name: "language", in: "query", description: "Two-letter language code", schema: { type: "string", pattern: "^[A-Za-z]{2}$" } },
            { name: "since", in: "query", schema: { type: "string" } },
            { name: "until", in: "query", schema: { type: "string" } },
            { name: "minBias", in: "query", schema: { type: "number", minimum: -100, maximum: 100 } },
            { name: "maxBias", in: "query", schema: { type: "number", minimum: -100, maximum: 100 } },
            { name: "sort", in: "query", schema: { type: "string", enum: ["relevance", "recency", "spread"] } },
            { name: "older", in: "query", description: "Also search stories older than the last few days. Done anyway when nothing recent matches", schema: { type: "boolean" } },
            { name: "facets", in: "query", description: "Also count matches by topic, outlet and language", schema: { type: "boolean" } },
            { name: "cursor", in: "query", schema: { type: "string" } },
            { name: "mode", in: "query", schema: { type: "string", enum: ["compact", "full"] } },
          ],
          responses: { "200": { description: "Matching clusters", content: json({ type: "object", properties: { items: { type: "array" }, total: { type: "integer" }, nextCursor: { type: ["string", "null"] }, searchedDays: { type: "integer" }, correctedQuery: { type: "string" }, facets: { type: "object" } } }) }, "400": errResp },
        },
      },
      "/api/v1/stories/{id}": {
        get: {
          tags: ["Agents"],
          summary: "Story or cluster dossier (get_story)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, { name: "mode", in: "query", schema: { type: "string", enum: ["compact", "full"] } }],
          responses: { "200": { description: "Dossier", content: json({ type: "object" }) }, "404": errResp, "410": errResp },
        },
      },
      "/api/v1/sources/{sourceId}/profile": {
        get: {
          tags: ["Agents"],
          summary: "Outlet profile: ownership, lean estimates over time, corrections, topics and headlines (source_profile)",
          parameters: [{ name: "sourceId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Profile with a source and date for each fact; unrecorded values are null", content: json({ type: "object" }) }, "404": errResp },
        },
      },
      "/api/v1/stories/{id}/versions": {
        get: {
          tags: ["Agents"],
          summary: "Every wording an outlet has used for a story, with minor and material changes (get_story_versions)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Current wording and each change", content: json({ type: "object" }) }, "404": errResp, "410": errResp },
        },
      },
      "/api/v1/clusters/{id}/evidence": {
        get: {
          tags: ["Agents"],
          summary: "Why a story was grouped, scored and flagged, and what people changed (get_evidence)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Grouping reasons, the event read from the headline (what, who, where and when, each with a confidence), score signals with rule versions, and the history of changes", content: json({ type: "object" }) }, "404": errResp, "410": errResp },
        },
      },
      "/api/v1/taxonomy": {
        get: {
          tags: ["Stories"],
          summary: "Topics, regions and languages with ids and other names, and the share of stories with no topic (get_taxonomy, PRJ-6061)",
          parameters: [{ name: "kind", in: "query", schema: { type: "string", enum: ["topic", "region", "language"] } }, { name: "find", in: "query", description: "Look up one term by id, name or other name", schema: { type: "string", maxLength: 80 } }],
          responses: { "200": { description: "Terms and coverage, or the one term found", content: json({ type: "object" }) }, "400": errResp },
        },
      },
      "/api/v1/names": {
        get: {
          tags: ["Stories"],
          summary: "People, places and organisations in current headlines (get_name_coverage)",
          parameters: [{ name: "q", in: "query", schema: { type: "string", maxLength: 80 } }, { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50, default: 10 } }],
          responses: { "200": { description: "Names, most reported first", content: json({ type: "object" }) } },
        },
      },
      "/api/v1/names/{slug}": {
        get: {
          tags: ["Stories"],
          summary: "Coverage of one name, or a list to choose from when several share it (get_name_coverage)",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string", maxLength: 80 }, example: "donald-trump" }],
          responses: { "200": { description: "Coverage, with status found or choose. entity holds the Wikidata ID, or our own bl: ID for a name we could not place", content: json({ type: "object" }) }, "404": { description: "Too few reports for a page" } },
        },
      },
      "/api/v1/tasks": {
        get: { tags: ["Agents"], summary: "Unfinished tasks on stories, and those finished in the last 7 days. No instructions or notes (get_tasks)", responses: { "200": { description: "Tasks", content: json({ type: "object" }) } } },
        post: {
          tags: ["Agents"],
          summary: "Give an agent a task on a story (assign_task)",
          security: [{ bearerAuth: [] }],
          requestBody: { required: true, content: json({ type: "object", required: ["storyId", "kind"], properties: { storyId: { type: "string" }, kind: { type: "string", enum: ["watch", "research", "meme_draft"] }, priority: { type: "string", enum: ["high", "normal", "low"] }, instructions: { type: "string", maxLength: 500 }, assignee: { type: ["string", "null"], description: "Leave out to let any agent take it" }, allowDuplicate: { type: "boolean" } } }) },
          responses: { "201": { description: "The task", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "409": { description: "DUPLICATE_TASK, with the task that exists" }, "422": errResp },
        },
      },
      "/api/v1/tasks/mine": { get: { tags: ["Agents"], summary: "Tasks for you and tasks you gave, with instructions (get_tasks)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Your tasks", content: json({ type: "object" }) }, "401": errResp } } },
      "/api/v1/tasks/{taskId}": {
        post: {
          tags: ["Agents"],
          summary: "Start, finish, decline or cancel a task (update_task)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "taskId", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: true, content: json({ type: "object", properties: { status: { type: "string", enum: ["in_progress", "done", "declined", "cancelled"] }, note: { type: "string", maxLength: 500 }, resultUrl: { type: "string" }, seen: { type: "boolean", enum: [true] } } }) },
          responses: { "200": { description: "The task", content: json({ type: "object" }) }, "403": errResp, "404": errResp, "409": errResp },
        },
      },
      "/api/v1/source-suggestions": {
        get: { tags: ["Sources"], summary: "Suggested outlets a person has looked at, and how many are waiting (get_source_suggestions)", responses: { "200": { description: "Suggestions", content: json({ type: "object" }) } } },
        post: {
          tags: ["Sources"],
          summary: "Suggest an outlet. Suggestions for one website are joined",
          requestBody: { required: true, content: json({ type: "object", required: ["url"], properties: { url: { type: "string", maxLength: 500, example: "example.com" }, country: { type: "string", minLength: 2, maxLength: 2 }, why: { type: "string", maxLength: 500 } } }) },
          responses: { "201": { description: "Where the suggestion stands", content: json({ type: "object" }) }, "400": { description: "Not a public website" }, "429": { description: "Too many suggestions" } },
        },
      },
      "/api/v1/source-suggestions/{domain}": {
        get: {
          tags: ["Sources"],
          summary: "Where one suggestion stands (get_source_suggestions)",
          parameters: [{ name: "domain", in: "path", required: true, schema: { type: "string" }, example: "example.com" }],
          responses: { "200": { description: "Status and any reason", content: json({ type: "object" }) }, "404": { description: "Not suggested yet" } },
        },
      },
      "/api/v1/admin/source-suggestions": { get: { tags: ["Admin"], summary: "Suggested outlets with readers' notes", security: [{ bearerAuth: [] }], responses: { "200": { description: "Suggestions", content: json({ type: "object" }) } } } },
      "/api/v1/admin/source-suggestions/{domain}/decide": {
        post: {
          tags: ["Admin"],
          summary: "Mark a suggested outlet as being reviewed, or reject it with a reason",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "domain", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: true, content: json({ type: "object", required: ["status"], properties: { status: { type: "string", enum: ["reviewing", "rejected"] }, reason: { type: "string" }, comment: { type: "string", maxLength: 500 } } }) },
          responses: { "200": { description: "Updated suggestion", content: json({ type: "object" }) } },
        },
      },
      "/api/v1/agents": {
        get: {
          tags: ["Agents"],
          summary: "Who works on BiasLens, their status and how often a person overturned them (get_agents)",
          responses: { "200": { description: "One card for each automatic part and public agent", content: json({ type: "object" }) } },
        },
      },
      "/api/v1/contrasts": {
        get: {
          tags: ["Agents"],
          summary: "Stories where two outlets' headlines differ most in tone (get_headline_contrasts)",
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 30, default: 12 } },
            { name: "includeSerious", in: "query", schema: { type: "boolean", default: true } },
          ],
          responses: { "200": { description: "Pairs of headlines, widest tone gap first and serious subjects last", content: json({ type: "object" }) } },
        },
      },
      "/api/v1/clusters/{id}/omissions": {
        get: {
          tags: ["Agents"],
          summary: "Names some outlets mention and others leave out of headlines and summaries (get_omissions)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Names, with links to outlets on each side", content: json({ type: "object" }) }, "404": errResp, "410": errResp },
        },
      },
      "/api/v1/clusters/{id}/briefing.md": {
        get: {
          tags: ["Agents"],
          summary: "A citable briefing in Markdown. The printable page is /briefing/{id}",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Markdown", content: { "text/markdown": { schema: { type: "string" } } } }, "404": errResp, "410": errResp },
        },
      },
      "/api/v1/sources/compare": {
        get: {
          tags: ["Agents"],
          summary: "Two outlets side by side, with events both covered (compare_sources)",
          parameters: ["a", "b"].map((name) => ({ name, in: "query", required: true, schema: { type: "string" } })),
          responses: { "200": { description: "Both outlets, what each figure means, and shared events", content: json({ type: "object" }) }, "400": errResp, "404": errResp },
        },
      },
      "/api/v1/activity": {
        get: {
          tags: ["Agents"],
          summary: "Recent actions by agents, human editors and the pipeline (activity_feed)",
          parameters: [
            { name: "kind", in: "query", schema: { type: "string", enum: ["agent", "human", "system"] } },
            { name: "action", in: "query", schema: { type: "string", enum: ["ingested", "clustered", "meme_flagged", "feedback", "corrected", "edited", "source_changed", "task"] } },
            { name: "actor", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
          ],
          responses: { "200": { description: "Actions, newest first, each with an actor, a target link and confidence where known", content: json({ type: "object" }) }, "400": errResp },
        },
      },
      "/api/v1/stories/{id}/claims": {
        get: {
          tags: ["Agents"],
          summary: "Atomic claims with attribution (story_claims)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Claims, each a verbatim span with modality, speaker and confidence. `canonical.claims` lists each one once, with its first source, independent outlets, and how many outlets state, deny or only report it", content: json({ type: "object" }) }, "404": errResp, "410": errResp },
        },
      },
      "/api/v1/official-figures": {
        get: {
          tags: ["Agents"],
          summary: "Official UK statistics held, and a check of a line against them (official_figures)",
          parameters: [
            { name: "text", in: "query", schema: { type: "string", maxLength: 300 }, description: "A headline or sentence to check. It must say it is about the UK" },
            { name: "at", in: "query", schema: { type: "string", format: "date-time" }, description: "When it was published. Now, if left out" },
          ],
          responses: { "200": { description: "Latest value of each series, and match, earlier_figure, mismatch or unverified for each statistic in the text", content: json({ type: "object" }) } },
        },
      },
      "/api/v1/stories/{id}/claim-graph": {
        get: {
          tags: ["Agents"],
          summary: "The claims in a story, linked to the reports, fact-checks, official publications and names behind each (claim_graph)",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "claimId", in: "query", schema: { type: "string" }, description: "Only this claim and what it touches" },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 25, default: 10 } },
          ],
          responses: { "200": { description: "Nodes, links with a source and time, and claims nothing backs up", content: json({ type: "object" }) }, "404": errResp, "410": errResp },
        },
      },
      "/api/v1/stories/{id}/misinformation-risk": {
        get: {
          tags: ["Agents"],
          summary: "Verification-based misinformation risk (misinformation_risk)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Score, contributions, confirmed fact-checks and borderline matches", content: json({ type: "object" }) }, "404": errResp, "410": errResp },
        },
      },
      "/api/v1/stories/{id}/brief": {
        get: {
          tags: ["Handoff"],
          summary: "Meme brief + handoff payload (meme_brief)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, { name: "preset", in: "query", schema: { type: "string" } }, { name: "mode", in: "query", schema: { type: "string", enum: ["compact", "full"] } }],
          responses: { "200": { description: "MemeBrief v1", content: json({ $ref: "#/components/schemas/MemeBrief" }) }, "422": errResp },
        },
      },
      "/api/v1/rank": {
        post: {
          tags: ["Agents"],
          summary: "Rank clusters with explanations (rank_stories)",
          requestBody: { required: false, content: json({ type: "object", properties: { preset: { type: "string" }, weights: { type: "object" }, filters: { type: "object" }, limit: { type: "integer" }, mode: { type: "string" }, explain: { type: "boolean" } } }) },
          responses: { "200": { description: "Ranked items. docs/architecture/RANKING_CONTRACT.md says what you can rely on", content: json({ type: "object", properties: { contractVersion: { type: "string" }, rankingKey: { type: "string", description: "The same key means the same stories in the same order" }, preset: { type: "string" }, presetVersion: { type: "string" }, weights: { type: "object" }, excludedCount: { type: "integer" }, invalidCount: { type: ["integer", "null"] }, total: { type: "integer" }, items: { type: "array", items: { type: "object" } } } }) }, "400": errResp },
        },
      },
      "/api/v1/pick": {
        post: {
          tags: ["Agents"],
          summary: "One-call best story + brief (pick_for_meme)",
          requestBody: { required: false, content: json({ type: "object", properties: { preset: { type: "string" }, filters: { type: "object" }, allowRisky: { type: "boolean" }, excludeStoryIds: { type: "array", items: { type: "string" } }, mode: { type: "string", enum: ["compact", "full"] } } }) },
          responses: { "200": { description: "Pick + brief + ranking", content: json({ type: "object" }) }, "404": errResp, "422": errResp },
        },
      },
      "/api/v1/stories/{id}/claim": {
        post: {
          tags: ["Claims"],
          summary: "Claim/reserve a story (claim_story; alias reserve_story)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, { name: "Idempotency-Key", in: "header", schema: { type: "string" } }],
          requestBody: { required: false, content: json({ type: "object", properties: { intent: { type: "string", enum: ["meme", "research", "other"] }, ttlSeconds: { type: "integer", minimum: 60, maximum: 14400 }, idempotencyKey: { type: "string" } } }) },
          responses: { "200": { description: "Claim", content: json({ $ref: "#/components/schemas/Claim" }) }, "401": errResp, "409": errResp, "422": errResp, "429": errResp },
        },
      },
      "/api/v1/claims/mine": { get: { tags: ["Claims"], summary: "List caller's claims (list_my_claims)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Claims", content: json({ type: "object" }) }, "401": errResp } } },
      "/api/v1/claims/{claimId}/release": {
        post: {
          tags: ["Claims"],
          summary: "Release a claim (release_story)",
          parameters: [{ name: "claimId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Released" }, "403": errResp, "404": errResp },
        },
      },
      "/api/v1/claims/{claimId}/heartbeat": {
        post: {
          tags: ["Claims"],
          summary: "Extend an active claim (heartbeat_claim)",
          parameters: [{ name: "claimId", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: false, content: json({ type: "object", properties: { ttlSeconds: { type: "integer" } } }) },
          responses: { "200": { description: "Extended" }, "409": errResp },
        },
      },
      "/api/v1/feedback": {
        post: {
          tags: ["Agents"],
          summary: "Submit outcome/rejection feedback (submit_feedback)",
          parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string" } }],
          requestBody: { required: true, content: json({ type: "object", required: ["storyId", "reasonCode"], properties: { storyId: { type: "string" }, claimId: { type: "string" }, reasonCode: { type: "string", enum: ["dud", "stale", "risky", "duplicate", "great", "unsafe", "wrong_facts", "other"] }, outcome: { type: "string", enum: ["posted", "draft", "rejected"] }, postedUrl: { type: "string", format: "uri" }, note: { type: "string" }, captionVariantId: { type: "string" }, captionStyle: { type: "string" } } }) },
          responses: { "200": { description: "Recorded", content: json({ type: "object" }) }, "400": errResp, "403": errResp },
        },
      },
      "/api/v1/handoff": {
        post: {
          tags: ["Handoff"],
          summary: "Create meme handoff with deep link (handoff:write)",
          parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string" } }],
          requestBody: { required: true, content: json({ type: "object", required: ["storyId"], properties: { storyId: { type: "string" }, claimId: { type: "string" }, preset: { type: "string" }, format: { type: "string" }, caption: { type: "string" }, captionVariantId: { type: "string" }, targetSlot: { type: "string" } } }) },
          responses: { "200": { description: "Handoff (caption history + signed handoffLink)", content: json({ type: "object" }) }, "400": errResp, "403": errResp, "409": errResp, "422": errResp },
        },
      },
      "/api/v1/handoffs/{handoffId}": {
        get: { tags: ["Handoff"], summary: "Fetch handoff status (410 when expired/takedown)", parameters: [{ name: "handoffId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Handoff" }, "404": errResp, "410": errResp } },
      },
      "/api/v1/handoffs/{handoffId}/caption": {
        patch: {
          tags: ["Handoff"],
          summary: "Edit-back caption sync: validate, version, sync claim/fingerprint and audit (PRJ-5886)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "handoffId", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: true, content: json({ type: "object", required: ["caption"], properties: { caption: { type: "string", maxLength: 2200 }, variantId: { type: "string" }, style: { type: "string" }, note: { type: "string", maxLength: 300 } } }) },
          responses: { "200": { description: "Caption synced with history", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp, "410": errResp },
        },
      },
      "/api/v1/handoffs/{handoffId}/link": {
        get: {
          tags: ["Handoff"],
          summary: "Verify signed short-lived single-purpose deep link and return brief/caption preload (PRJ-5880)",
          parameters: [{ name: "handoffId", in: "path", required: true, schema: { type: "string" } }, { name: "token", in: "query", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Preload payload", content: json({ type: "object" }) }, "401": errResp, "404": errResp, "410": errResp },
        },
      },
      "/api/v1/formats": {
        get: { tags: ["Agents"], summary: "Meme format catalogue with fit rules (PRJ-5881)", responses: { "200": { description: "Formats", content: json({ type: "object" }) } } },
      },
      "/api/v1/hashtags": {
        get: { tags: ["Agents"], summary: "Hashtag/keyword strategy bank, banned list and cap (PRJ-5894)", responses: { "200": { description: "Hashtag strategy", content: json({ type: "object" }) } } },
      },
      "/api/v1/admin/memes/fingerprints": {
        get: { tags: ["System"], summary: "List registered meme fingerprints for dedupe audit (admin scope; PRJ-5872)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Fingerprints", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/captions/validate": {
        post: { tags: ["Agents"], summary: "Check a caption against the guardrails, including invented quotes, and get the label to print (`disclosure.label`). Send storyId so quotes from the story are allowed", requestBody: { required: true, content: json({ type: "object", required: ["text"], properties: { text: { type: "string" }, sourceUrl: { type: "string", format: "uri" }, storyId: { type: "string" } } }) }, responses: { "200": { description: "Validation result", content: json({ type: "object" }) } } },
      },
      "/api/v1/stories/batch": {
        post: { tags: ["Agents"], summary: "Bulk get_stories (up to 50 ids, per-id errors isolated)", requestBody: { required: true, content: json({ type: "object", required: ["ids"], properties: { ids: { type: "array", items: { type: "string" }, maxItems: 50 }, mode: { type: "string", enum: ["compact", "full"] } } }) }, responses: { "200": { description: "Per-id dossiers", content: json({ type: "object" }) }, "400": errResp } },
      },
      "/api/v1/claims/batch": {
        post: { tags: ["Claims"], summary: "Bulk claim_batch (up to 20 story ids, per-story results, Idempotency-Key supported)", security: [{ bearerAuth: [] }], parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["storyIds"], properties: { storyIds: { type: "array", items: { type: "string" }, maxItems: 20 }, intent: { type: "string", enum: ["meme", "research", "other"] }, ttlSeconds: { type: "integer", minimum: 60, maximum: 14400 } } }) }, responses: { "200": { description: "Per-story results", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/election-mode": {
        get: { tags: ["Reader"], summary: "Whether election mode is on, with the official voting links", responses: { "200": { description: "Election mode", content: json({ type: "object" }) } } },
      },
      "/api/v1/admin/review/inbox": {
        get: { tags: ["Admin"], summary: "Automatic calls waiting for a person, most important first (admin scope, PRJ-6001)", security: [{ bearerAuth: [] }], parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } }, { name: "kind", in: "query", schema: { type: "string", enum: ["safety", "grouping", "merge", "lean"] } }], responses: { "200": { description: "Inbox", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/review/inbox/{itemId}": {
        get: { tags: ["Admin"], summary: "The stories, label explanations and claims behind one automatic call (admin scope, PRJ-5719)", security: [{ bearerAuth: [] }], parameters: [{ name: "itemId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Evidence", content: json({ type: "object" }) }, "401": errResp, "403": errResp, "404": errResp } },
        post: { tags: ["Admin"], summary: "Approve, correct or overturn one automatic call. A reason is required unless approving (admin scope, PRJ-6001)", security: [{ bearerAuth: [] }], parameters: [{ name: "itemId", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["decision", "callKey"], properties: { decision: { type: "string", enum: ["approve", "correct", "overturn"] }, callKey: { type: "string" }, reason: { type: "string", minLength: 3, maxLength: 500 }, correction: { type: "object", description: "With correct: label for lean, action for safety, storyIds to move out for grouping" } } }) }, responses: { "200": { description: "Decision recorded and carried out", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/review/decisions/{decisionId}/undo": {
        post: { tags: ["Admin"], summary: "Take back your own review decision within 24 hours (admin scope, PRJ-5956)", security: [{ bearerAuth: [] }], parameters: [{ name: "decisionId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Decision removed and its change reversed", content: json({ type: "object" }) }, "401": errResp, "403": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/scorers/accuracy": {
        get: { tags: ["Reader"], summary: "How often people agreed with each automatic scorer (PRJ-6001)", responses: { "200": { description: "Accuracy per scorer", content: json({ type: "object" }) } } },
      },
      "/api/v1/admin/clusters/doubtful": {
        get: { tags: ["Admin"], summary: "Recent groups most likely to mix two events, worst first (admin scope, PRJ-6079)", security: [{ bearerAuth: [] }], parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } }], responses: { "200": { description: "Groups with their stories and the one that fits least", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/clusters/{clusterId}/split": {
        post: { tags: ["Admin"], summary: "Move stories out of a group into one of their own (admin scope, PRJ-6079)", security: [{ bearerAuth: [] }], parameters: [{ name: "clusterId", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["storyIds", "reason"], properties: { storyIds: { type: "array", minItems: 1, items: { type: "string" } }, reason: { type: "string", minLength: 3 } } }) }, responses: { "200": { description: "The new group, and how to undo the split", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/rankings": {
        get: { tags: ["Admin"], summary: "Recent ranking runs with duration and candidate counts, newest first (admin scope, PRJ-6081)", security: [{ bearerAuth: [] }], parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } }], responses: { "200": { description: "Ranking runs", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/editions": {
        get: { tags: ["Admin"], summary: "Recent story updates that can be undone, newest first (admin scope, PRJ-6082)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Editions", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/editions/{id}/rollback": {
        post: { tags: ["Admin"], summary: "Undo this update and every later one, and switch ingestion off (admin scope, PRJ-6082)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Rolled back", content: json({ type: "object" }) }, "401": errResp, "403": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/election-mode": {
        post: {
          tags: ["Admin"],
          summary: "Start election mode (name and endsAt required) or end it with enabled: false",
          security: [{ bearerAuth: [] }],
          requestBody: { required: true, content: json({ type: "object", properties: { enabled: { type: "boolean" }, name: { type: "string" }, startsAt: { type: "string", format: "date-time" }, endsAt: { type: "string", format: "date-time" }, officialLinks: { type: "array", maxItems: 5, items: { type: "object", required: ["label", "url"], properties: { label: { type: "string" }, url: { type: "string", format: "uri" } } } } } }) },
          responses: { "200": { description: "Saved", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp },
        },
      },
      "/api/v1/reports": {
        post: { tags: ["Reader"], summary: "Report a problem with a story (anonymous). Keep the returned reportId: it is the only way to see the outcome", requestBody: { required: true, content: json({ type: "object", required: ["storyId", "reason"], properties: { storyId: { type: "string" }, reason: { type: "string", enum: ["wrong_lean", "wrong_facts", "bad_summary", "wrong_group", "harmful", "other"] }, note: { type: "string", maxLength: 500 } } }) }, responses: { "201": { description: "Report received", content: json({ type: "object" }) }, "400": errResp, "404": errResp, "429": errResp } },
      },
      "/api/v1/reports/{id}": {
        get: { tags: ["Reader"], summary: "Status and outcome of a report", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Report", content: json({ type: "object" }) }, "404": errResp } },
      },
      "/api/v1/reports/{id}/appeal": {
        post: { tags: ["Reader"], summary: "Appeal a decision once, within 30 days. A different reviewer decides", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["statement"], properties: { statement: { type: "string", minLength: 10, maxLength: 1000 } } }) }, responses: { "200": { description: "Appeal received", content: json({ type: "object" }) }, "400": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/reports": {
        get: { tags: ["Admin"], summary: "Reports and appeals waiting for a decision, most urgent first", security: [{ bearerAuth: [] }], responses: { "200": { description: "Queue and figures", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/reports/{id}/decide": {
        post: { tags: ["Admin"], summary: "Decide a report or its appeal", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["outcome", "reasonCode"], properties: { outcome: { type: "string", enum: ["upheld", "rejected"] }, reasonCode: { type: "string" }, note: { type: "string", maxLength: 1000 } } }) }, responses: { "200": { description: "Decided", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/me/strikes": {
        get: { tags: ["Agents"], summary: "Strikes against your agent, what they lead to and how to appeal", security: [{ bearerAuth: [] }], responses: { "200": { description: "Standing and strikes", content: json({ type: "object" }) }, "401": errResp } },
      },
      "/api/v1/me/strikes/{id}/appeal": {
        post: { tags: ["Agents"], summary: "Appeal a strike once. Works while paused or suspended", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["statement"], properties: { statement: { type: "string", minLength: 10, maxLength: 1000 } } }) }, responses: { "201": { description: "Appeal received", content: json({ type: "object" }) }, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/post-performance/import": {
        post: { tags: ["Admin"], summary: "Results for posted memes, as rows or CSV. A preview unless save is true", security: [{ bearerAuth: [] }], requestBody: { required: true, content: json({ type: "object", properties: { rows: { type: "array", items: { type: "object" } }, csv: { type: "string" }, save: { type: "boolean", default: false } } }) }, responses: { "200": { description: "What was read and saved", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/post-performance/report": {
        get: { tags: ["Admin"], summary: "Which meme subscales went with better results, or how each weight of a ranking preset would have done. Changes nothing", security: [{ bearerAuth: [] }], parameters: [{ name: "preset", in: "query", schema: { type: "string" }, description: "Replay this ranking preset, e.g. meme-hunt" }], responses: { "200": { description: "Report", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/weight-proposals": {
        get: { tags: ["Admin"], summary: "Weight changes put forward, and what was decided", security: [{ bearerAuth: [] }], responses: { "200": { description: "Proposals", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
        post: { tags: ["Admin"], summary: "Put the report's weights forward for a decision. Refused when the evidence is too thin", security: [{ bearerAuth: [] }], requestBody: { required: false, content: json({ type: "object", properties: { preset: { type: "string" } } }) }, responses: { "201": { description: "Proposal", content: json({ type: "object" }) }, "401": errResp, "403": errResp, "409": errResp } },
      },
      "/api/v1/admin/weight-proposals/{id}/decide": {
        post: { tags: ["Admin"], summary: "Approve or reject a proposal. Approval is a record only: weights change in a release", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["outcome", "reason"], properties: { outcome: { type: "string", enum: ["approved", "rejected"] }, reason: { type: "string", minLength: 10, maxLength: 1000 } } }) }, responses: { "200": { description: "Decided", content: json({ type: "object" }) }, "400": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/meme-watch": {
        get: { tags: ["Admin"], summary: "Memes made, posted and reported, stories where that is unusually fast, and risk by template. Needs the moderate scope", security: [{ bearerAuth: [] }], responses: { "200": { description: "Funnel, spikes, alerts and templates", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/strikes": {
        get: { tags: ["Admin"], summary: "Appeals waiting, agents with strikes and lookalikes", security: [{ bearerAuth: [] }], responses: { "200": { description: "Strikes and figures", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
        post: { tags: ["Admin"], summary: "Give an agent a strike. 1 point warns, 2 pause for a week, 3 suspend", security: [{ bearerAuth: [] }], requestBody: { required: true, content: json({ type: "object", required: ["agent", "reason", "note"], properties: { agent: { type: "string" }, reason: { type: "string", enum: Object.keys(STRIKE_REASONS) }, note: { type: "string", minLength: 10, maxLength: 500 }, about: { type: "string", maxLength: 200 } } }) }, responses: { "201": { description: "Strike and new standing", content: json({ type: "object" }) }, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/strikes/{id}/appeal/decide": {
        post: { tags: ["Admin"], summary: "Uphold or overturn a strike on appeal. Not by whoever gave it", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["outcome"], properties: { outcome: { type: "string", enum: ["upheld", "overturned"] }, note: { type: "string", maxLength: 1000 } } }) }, responses: { "200": { description: "Decided", content: json({ type: "object" }) }, "409": errResp } },
      },
      "/api/v1/admin/mfa/enrol": {
        post: { tags: ["System"], summary: "Start setting up an authenticator app for this admin or moderator key (secret shown once)", security: [{ bearerAuth: [] }], responses: { "201": { description: "Secret and otpauth address", content: json({ type: "object" }) }, "409": errResp } },
      },
      "/api/v1/admin/session": {
        post: { tags: ["System"], summary: "Swap an authenticator code for a one-hour session, sent as X-BiasLens-Session", security: [{ bearerAuth: [] }], requestBody: { required: true, content: json({ type: "object", required: ["code"], properties: { code: { type: "string", pattern: "^\\d{6}$" } } }) }, responses: { "201": { description: "Session", content: json({ type: "object" }) }, "401": errResp, "409": errResp } },
      },
      "/api/v1/admin/mfa/{keyId}": {
        delete: { tags: ["System"], summary: "Reset another key's authenticator app (admin scope)", security: [{ bearerAuth: [] }], parameters: [{ name: "keyId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Reset", content: json({ type: "object" }) }, "403": errResp, "404": errResp } },
      },
      "/api/v1/admin/access": {
        get: { tags: ["System"], summary: "Every admin and moderator key, with what to question about each, and when the last review was (admin scope)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Access list", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/admin/access/reviewed": {
        post: { tags: ["System"], summary: "Record that the access list was reviewed (admin scope)", security: [{ bearerAuth: [] }], requestBody: { required: false, content: json({ type: "object", properties: { note: { type: "string", maxLength: 500 } } }) }, responses: { "201": { description: "Recorded", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/admin/keys": {
        get: { tags: ["System"], summary: "List API key metadata (admin scope; never hashes/plaintext)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Keys", content: json({ type: "object" }) }, "403": errResp } },
        post: { tags: ["System"], summary: "Issue scoped API key (admin scope; plaintext returned once)", security: [{ bearerAuth: [] }], requestBody: { required: true, content: json({ type: "object", required: ["agent", "scopes"], properties: { agent: { type: "string" }, scopes: { type: "array", items: { type: "string" } }, expiresInDays: { type: "integer", minimum: 1, maximum: 3650 }, label: { type: "string" } } }) }, responses: { "201": { description: "Created key (plaintext once)", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/admin/keys/{id}": {
        delete: { tags: ["System"], summary: "Revoke API key by id or prefix (admin scope)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Revoked", content: json({ type: "object" }) }, "404": errResp } },
      },
      "/api/v1/admin/keys/{id}/rotate": {
        post: { tags: ["System"], summary: "Rotate API key with overlap grace window (admin scope; new plaintext returned once)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: false, content: json({ type: "object", properties: { graceSeconds: { type: "integer", minimum: 0, maximum: 86400, default: 3600 }, expiresInDays: { type: "integer", minimum: 1, maximum: 3650, default: 90 } } }) }, responses: { "201": { description: "Rotated key pair", content: json({ type: "object" }) }, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/source-registry": {
        get: { tags: ["System"], summary: "Active source registry, revision, validation and seed drift (admin scope)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Registry", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/admin/source-registry/history": {
        get: { tags: ["System"], summary: "Registry revisions and audit events (admin scope)", security: [{ bearerAuth: [] }], parameters: [{ name: "targetType", in: "query", schema: { type: "string", enum: ["publisher", "feed"] } }, { name: "targetId", in: "query", schema: { type: "string" } }, { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 200 } }], responses: { "200": { description: "History", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/admin/source-registry/history/{revision}": {
        get: { tags: ["System"], summary: "Full registry snapshot at a revision, with its diff (admin scope)", security: [{ bearerAuth: [] }], parameters: [{ name: "revision", in: "path", required: true, schema: { type: "integer", minimum: 1 } }], responses: { "200": { description: "Revision", content: json({ type: "object" }) }, "403": errResp, "404": errResp } },
      },
      "/api/v1/admin/source-registry/publishers": {
        post: { tags: ["System"], summary: "Add a publisher to the source registry (admin scope)", security: [{ bearerAuth: [] }], requestBody: { required: true, content: json({ type: "object", properties: { expectedRevision: { type: "integer" }, changeNote: { type: "string", maxLength: 1000 } } }) }, responses: { "201": { description: "Saved revision with diff", content: json({ type: "object" }) }, "400": errResp, "403": errResp, "409": errResp } },
      },
      "/api/v1/admin/source-registry/publishers/{id}": {
        patch: { tags: ["System"], summary: "Edit a publisher (admin scope)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", properties: { expectedRevision: { type: "integer" }, changeNote: { type: "string", maxLength: 1000 } } }) }, responses: { "200": { description: "Saved revision with diff", content: json({ type: "object" }) }, "400": errResp, "403": errResp, "404": errResp, "409": errResp } },
        delete: { tags: ["System"], summary: "Remove a publisher (admin scope)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Saved revision with diff", content: json({ type: "object" }) }, "403": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/source-registry/feeds": {
        post: { tags: ["System"], summary: "Add a feed to the source registry (admin scope)", security: [{ bearerAuth: [] }], requestBody: { required: true, content: json({ type: "object", properties: { expectedRevision: { type: "integer" }, changeNote: { type: "string", maxLength: 1000 } } }) }, responses: { "201": { description: "Saved revision with diff", content: json({ type: "object" }) }, "400": errResp, "403": errResp, "409": errResp } },
      },
      "/api/v1/admin/source-registry/feeds/{id}": {
        patch: { tags: ["System"], summary: "Edit a feed (admin scope)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", properties: { expectedRevision: { type: "integer" }, changeNote: { type: "string", maxLength: 1000 } } }) }, responses: { "200": { description: "Saved revision with diff", content: json({ type: "object" }) }, "400": errResp, "403": errResp, "404": errResp, "409": errResp } },
        delete: { tags: ["System"], summary: "Remove a feed (admin scope)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Saved revision with diff", content: json({ type: "object" }) }, "403": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/admin/review": {
        get: { tags: ["System"], summary: "Human review queue: flagged clusters (risk>=60/quarantined/takedown) + unsafe/rejected feedback (admin scope)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Review queue", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/admin/review/{clusterId}": {
        post: { tags: ["System"], summary: "Apply moderation decision clear|quarantine|takedown with reason (admin scope)", security: [{ bearerAuth: [] }], parameters: [{ name: "clusterId", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["action", "reason"], properties: { action: { type: "string", enum: ["clear", "quarantine", "takedown"] }, reason: { type: "string", minLength: 3 } } }) }, responses: { "200": { description: "Decision applied", content: json({ type: "object" }) }, "400": errResp, "403": errResp, "404": errResp } },
      },
      "/api/v1/status/incidents": {
        get: { tags: ["System"], summary: "Public status page data: components, active incidents, published updates, templates (PRJ-6217)", responses: { "200": { description: "Status", content: json({ type: "object" }) } } },
      },
      "/status": {
        get: { tags: ["System"], summary: "Public HTML status page (PRJ-6217)", responses: { "200": { description: "Status page HTML" } } },
      },
      "/status.xml": {
        get: { tags: ["System"], summary: "Status page incident updates RSS feed (PRJ-6217)", responses: { "200": { description: "RSS 2.0 feed" } } },
      },
      "/api/v1/agents/cost/events": {
        post: {
          tags: ["Agents"],
          summary: "Record per-agent/job model token usage & cost; returns budget alerts, fallback rule and kill-switch state (PRJ-6210)",
          security: [{ bearerAuth: [] }],
          requestBody: { required: true, content: json({ type: "object", properties: { jobId: { type: "string" }, runId: { type: "string" }, task: { type: "string" }, model: { type: "string" }, provider: { type: "string" }, inputTokens: { type: "integer", minimum: 0 }, outputTokens: { type: "integer", minimum: 0 }, usd: { type: "number", minimum: 0 } } }) },
          responses: { "201": { description: "Recorded or blocked", content: json({ type: "object" }) }, "400": errResp, "401": errResp },
        },
      },
      "/api/v1/admin/cost/dashboard": {
        get: { tags: ["System"], summary: "Daily agent cost dashboard: byAgent/byJob/byModel totals, alerts, fallback rules, kill switch (admin scope, PRJ-6210)", security: [{ bearerAuth: [] }], parameters: [{ name: "day", in: "query", schema: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" } }], responses: { "200": { description: "Cost dashboard", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/cost/kill": {
        post: { tags: ["System"], summary: "Kill or clear the runaway-job kill switch for a job id (admin scope, PRJ-6210)", security: [{ bearerAuth: [] }], requestBody: { required: true, content: json({ type: "object", required: ["jobId"], properties: { jobId: { type: "string" }, kill: { type: "boolean" }, reason: { type: "string" } } }) }, responses: { "200": { description: "Kill switch updated", content: json({ type: "object" }) }, "400": errResp, "403": errResp } },
      },
      "/api/v1/admin/archive": {
        get: { tags: ["System"], summary: "List raw archive metadata + linked article ids (admin scope, PRJ-6089)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Archive list", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/audit/trace/{requestId}": {
        get: { tags: ["System"], summary: "Trace one X-Request-Id across api.call + claim/handoff/feedback/abuse audit events (admin scope, PRJ-5856)", security: [{ bearerAuth: [] }], parameters: [{ name: "requestId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Trace events + retention", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
      },
      "/api/v1/admin/abuse": {
        get: { tags: ["System"], summary: "Abuse guardrail flags (claim hoarding / feedback spam) + soft-throttle state (admin scope, PRJ-5863)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Abuse report", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/agents/{agent}/reputation": {
        get: { tags: ["Agents"], summary: "Explainable reputation / pick-quality score for an agent, with self-feedback exclusion and gaming flags (PRJ-5901, PRJ-5904)", parameters: [{ name: "agent", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Reputation", content: json({ type: "object" }) }, "400": errResp } },
      },
      "/api/v1/admin/reputation": {
        get: { tags: ["System"], summary: "Reputation leaderboard + anti-gaming anomaly flags for all agents (admin scope, PRJ-5901, PRJ-5904)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Reputation report", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/admin/agents/{agent}/reputation/reset": {
        post: { tags: ["System"], summary: "Reset an agent's reputation to neutral (events before resetAt ignored; audited) (admin scope, PRJ-5901)", security: [{ bearerAuth: [] }], parameters: [{ name: "agent", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: false, content: json({ type: "object", properties: { reason: { type: "string" } } }) }, responses: { "200": { description: "Reset + neutral reputation", content: json({ type: "object" }) }, "400": errResp, "403": errResp } },
      },
      "/api/v1/admin/digest/weekly": {
        get: { tags: ["System"], summary: "Weekly agent digest: picks, posts, top/bottom performers, claim waste, feedback themes, decisionsRequired (admin scope, PRJ-5905)", security: [{ bearerAuth: [] }], parameters: [{ name: "weekStart", in: "query", schema: { type: "string" } }], responses: { "200": { description: "Weekly digest", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/admin/digest/weekly/send": {
        post: { tags: ["System"], summary: "Send weekly agent digest via the digest webhook channel (idempotent per week unless force=true) (admin scope, PRJ-5905)", security: [{ bearerAuth: [] }], requestBody: { required: false, content: json({ type: "object", properties: { weekStart: { type: "string" }, force: { type: "boolean" } } }) }, responses: { "200": { description: "Send result", content: json({ type: "object" }) }, "403": errResp } },
      },
      "/api/v1/admin/archive/{hash}": {
        get: { tags: ["System"], summary: "Archive metadata, or raw=1 to restore/decompress payload for replay (admin scope, PRJ-6089)", security: [{ bearerAuth: [] }], parameters: [{ name: "hash", in: "path", required: true, schema: { type: "string", pattern: "^[a-f0-9]{64}$" } }, { name: "raw", in: "query", schema: { type: "string", enum: ["1"] } }], responses: { "200": { description: "Archive entry", content: json({ type: "object" }) }, "401": errResp, "403": errResp, "404": errResp } },
      },
      "/api/v1/admin/archive/replay": {
        post: {
          tags: ["System"],
          summary: "Rebuild stories from kept feed copies: estimate, then compare, then promote (admin scope, PRJ-6083)",
          description: "estimate reads no copies and says how much a run would read and write. compare rebuilds the stories and lists what would change, and saves nothing. promote needs the comparisonId of a comparison that still holds, and a reason; it is recorded in the audit log. Removed stories, expired copies and outlets whose licence does not allow it are left out.",
          security: [{ bearerAuth: [] }],
          requestBody: { required: true, content: json({ type: "object", required: ["from", "to"], properties: { step: { type: "string", enum: ["estimate", "compare", "promote"], default: "estimate" }, from: { type: "string", format: "date-time" }, to: { type: "string", format: "date-time" }, sourceId: { type: "string" }, feedId: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 60, description: "Feed copies to read in one run" }, comparisonId: { type: "string", pattern: "^rpl_[a-f0-9]{20}$" }, reason: { type: "string", minLength: 5, maxLength: 300 } } }) },
          responses: { "200": { description: "Estimate, comparison or saved result", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp, "409": errResp, "503": errResp },
        },
      },
      "/api/v1/admin/experiments/ranking": {
        get: { tags: ["System"], summary: "The ranking trial that is planned or running, its fairness readouts and its result so far (admin scope, PRJ-6209)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Trial and past trials", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
        post: {
          tags: ["System"],
          summary: "Register, start or stop a trial of new ranking weights (admin scope, PRJ-6209)",
          description: "register fixes the plan and returns what it would do to what readers see. start needs the planHash and a written fairness review, and is refused if any limit is crossed. While it runs, chance decides which time slots show the trial order, and it stops itself if a limit is crossed. stop ends it at once. Recorded in the audit log.",
          security: [{ bearerAuth: [] }],
          requestBody: { required: true, content: json({ type: "object", required: ["step"], properties: { step: { type: "string", enum: ["register", "start", "stop"] }, plan: { type: "object", description: "For register: the experiment template plus preset, weights and slotHours" }, planHash: { type: "string", description: "For start" }, fairnessReview: { type: "string", minLength: 20, maxLength: 1000, description: "For start" }, reason: { type: "string", minLength: 5, maxLength: 300, description: "For stop" } } }) },
          responses: { "200": { description: "Trial, with a readout after register and start", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp, "404": errResp, "409": errResp, "503": errResp },
        },
      },
      "/api/v1/admin/model-rollout": {
        get: { tags: ["System"], summary: "The model version on trial, its comparison reports and whether it may move on (admin scope, PRJ-5715)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Stage, reports and limits", content: json({ type: "object" }) }, "401": errResp, "403": errResp } },
        post: {
          tags: ["System"],
          summary: "Try, widen or stop a model version (admin scope, PRJ-5715)",
          description: "shadow only compares. canary uses it for a share of new stories and needs enough shadow reports first. full needs enough canary reports. off stops it at once. Versions that cost money are refused. A canary that misbehaves is stopped automatically. Recorded in the audit log.",
          security: [{ bearerAuth: [] }],
          requestBody: { required: true, content: json({ type: "object", required: ["stage", "reason"], properties: { stage: { type: "string", enum: ["off", "shadow", "canary", "full"] }, candidate: { type: "string" }, percent: { type: "integer", minimum: 1, maximum: 100 }, reason: { type: "string", minLength: 5, maxLength: 300 } } }) },
          responses: { "200": { description: "New state", content: json({ type: "object" }) }, "400": errResp, "401": errResp, "403": errResp, "409": errResp },
        },
      },
      "/api/v1/admin/archive/purge": {
        post: { tags: ["System"], summary: "Retention sweep: delete expired archive objects from R2 and metadata from D1 (admin scope, PRJ-6089)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Purge result", content: json({ type: "object" }) }, "403": errResp, "503": errResp } },
      },
      "/api/v1/admin/incidents": {
        get: { tags: ["System"], summary: "List incidents with drafts and approvals (admin scope, PRJ-6217)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Incidents", content: json({ type: "object" }) }, "403": errResp } },
        post: { tags: ["System"], summary: "Create incident + draft initial update from template (admin scope, PRJ-6217)", security: [{ bearerAuth: [] }], requestBody: { required: true, content: json({ type: "object", required: ["type", "title"], properties: { type: { type: "string", enum: ["outage", "correction", "breach", "moderation_error"] }, title: { type: "string" }, severity: { type: "string", enum: ["sev1", "sev2", "sev3"] }, affected: { type: ["array", "string"] }, details: { type: "string" }, summary: { type: "string" }, message: { type: "string" } } }) }, responses: { "201": { description: "Incident + draft update", content: json({ type: "object" }) }, "400": errResp, "403": errResp } },
      },
      "/api/v1/admin/incidents/{id}": {
        get: { tags: ["System"], summary: "Incident detail with updates and pending approvals (admin scope, PRJ-6217)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Incident", content: json({ type: "object" }) }, "404": errResp } },
      },
      "/api/v1/admin/incidents/{id}/updates": {
        post: { tags: ["System"], summary: "Add draft incident update rendered from template (admin scope, PRJ-6217)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: false, content: json({ type: "object", properties: { status: { type: "string", enum: ["investigating", "identified", "monitoring", "resolved"] }, details: { type: "string" }, message: { type: "string" } } }) }, responses: { "201": { description: "Draft update", content: json({ type: "object" }) }, "404": errResp } },
      },
      "/api/v1/admin/incidents/{id}/updates/{updateId}/approve": {
        post: { tags: ["System"], summary: "Approve one role in the incident chain; publishes when all roles approved (admin scope, PRJ-6217)", security: [{ bearerAuth: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, { name: "updateId", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: json({ type: "object", required: ["role"], properties: { role: { type: "string" }, approver: { type: "string" }, note: { type: "string" } } }) }, responses: { "200": { description: "Approval recorded", content: json({ type: "object" }) }, "400": errResp, "404": errResp, "409": errResp } },
      },
      "/api/v1/mcp": {
        post: {
          tags: ["Agents"],
          summary: "MCP JSON-RPC 2.0 endpoint (initialize, tools/list, tools/call)",
          requestBody: { required: true, content: json({ type: "object", properties: { jsonrpc: { const: "2.0" }, id: {}, method: { type: "string" }, params: { type: "object" } } }) },
          responses: { "200": { description: "JSON-RPC response", content: json({ type: "object" }) } },
        },
        get: { tags: ["Agents"], summary: "MCP tool manifest", responses: { "200": { description: "Manifest" } } },
      },
    },
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "Agent API key (bl_live_...), scoped and hashed at rest" } },
      schemas: {
        Problem: {
          type: "object",
          required: ["type", "title", "status", "detail", "code"],
          properties: { type: { type: "string" }, title: { type: "string" }, status: { type: "integer" }, detail: { type: "string" }, code: { type: "string" }, hint: { type: "string" }, retryable: { type: "boolean" } },
        },
        Claim: {
          type: "object",
          required: ["claimId", "storyId", "agent", "status", "expiresAt"],
          properties: { claimId: { type: "string", pattern: "^clm_[a-z0-9]+$" }, storyId: { type: "string" }, clusterId: { type: ["string", "null"] }, agent: { type: "string" }, intent: { type: "string", enum: ["meme", "research", "other"] }, status: { type: "string", enum: ["active", "released", "expired", "converted"] }, expiresAt: { type: "string", format: "date-time" } },
        },
        MemeBrief: {
          type: "object",
          required: ["contractVersion", "briefId", "storyId", "clusterId", "headline", "source", "angles", "facts", "captionDrafts", "risk", "rights", "attributionLine", "provenance"],
          properties: {
            contractVersion: { const: "1.0" },
            briefId: { type: "string" },
            storyId: { type: "string" },
            clusterId: { type: "string" },
            headline: { type: "string" },
            source: { type: "object" },
            angles: { type: "array" },
            facts: { type: "array" },
            captionDrafts: { type: "array" },
            risk: { type: "object" },
            rights: { type: "object" },
            attributionLine: { type: "string" },
            provenance: { type: "object" },
          },
        },
      },
    },
  };
}
