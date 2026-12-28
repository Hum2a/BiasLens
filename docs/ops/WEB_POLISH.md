# Reader web polish: SEO, social cards, localisation, keyboard and live river controls

- **Tickets:** PRJ-6230, PRJ-6231, PRJ-6232, PRJ-5941, PRJ-5937, PRJ-5938, PRJ-5940, PRJ-5944, PRJ-5955, PRJ-5971, PRJ-5942, PRJ-5965, PRJ-5962, PRJ-6015, PRJ-6020, PRJ-6229, PRJ-5989, PRJ-5992, PRJ-6021, PRJ-5986, PRJ-5988, PRJ-5998, PRJ-5966, PRJ-6005, PRJ-6011, PRJ-6019, PRJ-5993, PRJ-5985, PRJ-5997, PRJ-5994, PRJ-5995, PRJ-5974, PRJ-5996, PRJ-5887, PRJ-5895, PRJ-5867, PRJ-5614, PRJ-5980
- **Status:** v1, 2026-12-28

## River grouping, chronological purity, anti-bubble warning (PRJ-5942, PRJ-5965, PRJ-5962)

- **Group by**: None (ranked list) / Time (Last hour, Today, This week, Older/unknown) / Cluster / Source / Topic; persisted in `biaslens_group_by`; headings show group count; keyboard focus order matches grouped display.
- **Chronological (no ranking)** toggle: sorts visible stories strictly by `publishedAt` desc (undated last), bypasses preset ranking, shows an explicit "Chronological purity mode" note; persisted `biaslens_chrono`.
- **Echo-chamber check** banner (`diversityWarning`): appears for views with 3+ stories when fewer than 3 outlets or >50% from one outlet; offers "Try Deep dive", "Clear source filter", "Unhide sources".
- **Mobile compare** (PRJ-6015): under 640px the compare table becomes stacked framing cards with sticky outlet headers (`th[scope=row]`) and `data-label` rows.
- **Reduced data / save-data** (PRJ-6020): CSS `prefers-reduced-data` removes gradients/shadows/skeleton animation; JS respects `navigator.connection.saveData` (defaults to Scan density and paused live updates).
- **Performance budget** (PRJ-6229): `scripts/check-bundle-size.mjs` + `npm run check:bundle` enforced in CI after Build; budgets in `docs/ops/PERFORMANCE_BUDGET.md` (JS ≤180 KB gzip, CSS ≤30 KB, HTML ≤10 KB, total ≤220 KB).
- **Search privacy + syntax** (PRJ-5991, PRJ-5990): recent searches (max 8) kept only in browser `localStorage` (`biaslens_search_history`) with clear button; no analytics/tracking; search box supports `source:`, `before:`, `after:`, `spectrum:` syntax with inline hint; backend parses/returns `query`.
- **Zero-results recovery** (PRJ-5989): `searchStories` and `feed` include `recovery.suggestions` (top 3 nearest clusters via prefix/token/edit-distance-1 match on title/excerpt/topics; falls back to recent stories with `fallbackRecent: true`) when results are empty; UI empty state shows suggestion chips that retry search.
- **Saved library** (PRJ-5992): dedicated Saved view (`Saved (n)` nav) loads saved cluster ids via `POST /api/v1/stories/batch`, shows compact card metadata, removes/missing states, export JSON + markdown, import saved JSON (max 500), clear; stored in browser localStorage only.
- **Text scaling & 400% reflow** (PRJ-6021): A−/A+ text-size control (100/112.5/125/150% root rem scale, persisted `biaslens_text_size`), `text-size-adjust: 100%`, and a `max-width: 24em` reflow block (stacked controls, single-column grids, wrapped tables/long words, no horizontal scroll) that triggers at ~320 CSS px (400% desktop zoom).
- **Search explain & sort** (PRJ-5986): search (`/api/v1/stories`) and feed (`/api/v1/feed`) explain matches with `match: { terms, fields:[{field: headline|summary|topic|source, terms}], score }`; AND-semantics term matching across headline/summary/topic/source/member titles; deterministic `sort=relevance|recency|spread` (search defaults to relevance with text; feed defaults to preset ranking unless text/sort given). UI: sort select (Default/Relevance/Recency/Spectrum spread), `<mark>` highlights in headline+summary and "Matched in …" label.
- **Beat presets** (PRJ-5988): one-tap chips Politics / Tech / Sport / Local / Weird (`BEATS`) apply documented bundle of preset+topic+multi-source (Local: BBC, Independent, Evening Standard, Metro with Deep dive); multi-source `sourceId=a,b,c` supported in core filters/search/feed; any edit clears active beat and shows "Custom"; no sign-in/localStorage required.
- **Portable export/import** (PRJ-5998): Saved view exports JSON bundle v2 (`savedClusterIds`, `searchHistory`, `hiddenSources`), markdown, and OPML sources (`/api/v1/sources/opml`); import parses legacy array or bundle, shows preview (new vs duplicate counts + ignored invalid entries) before Confirm; round-trip preserves items, duplicates skipped.
- **Ranking changelog + previous profile opt-out** (PRJ-5966): shared `RANKING_CHANGELOG` (presets-v1 entries with before/after per preset factor) and `PREVIOUS_RANKING_PROFILE` (presets-v0 weights for balanced/meme-hunt/wholesome); banner (dismissed once via `biaslens_ranking_changelog_seen_v1`) shows summary with Restore previous profile / View changelog / Dismiss; changelog reachable from the ranking panel (`#ranking-tuner` → `#ranking-changelog`) with before → after list and restore/use-current buttons; previous profile applied as non-personalised weights override and persisted (`biaslens_legacy_profile`); preset desc shows active profile with link to restore defaults; applying a beat resets to current profile.
- **Attribution badges** (PRJ-6005): distinct shape + text label + border style badges (Agent diamond dashed, Human circle solid, Human-verified shield thick, Imported square dotted); shown on river cards, brief, saved library; legend in onboarding/footer/methodology; test asserts unique shapes/labels.
- **Iconography** (PRJ-6011): inline 24px/1.75-stroke SVG icon set `icons.tsx` with custom spectrum/cluster/meme glyphs; save/opportunity/risk emoji replaced with icons + text labels; Methodology renders grouped IconGallery; test checks paths/labels/no emoji.
- **Touch targets & thumb zone** (PRJ-6019): coarse-pointer 44px min targets, no hover-only actions, sticky mobile thumb-bar (River/Saved/Insights/Method) with safe-area padding, gesture alternatives via visible buttons/list views; audit in `docs/design/ICONS_AND_TOUCH.md`.
- **Reading queue** (PRJ-5993): Saved view shows a prominent Reading queue with progress ring (% read), read/unread counts, estimated minutes (~1.5 min/unread), Resume next unread (opens story + marks read), Up/Down keyboard buttons (persisted `biaslens_reading_order`), Mark read/unread (`biaslens_read_ids`), unread list plus collapsible "Read items" section; queue order and progress survive reload; pure helpers tested (`normalizeReadingQueue`, `reorderReadingQueue`, `readingQueueStats`).
- **Saved searches with alert opt-in** (PRJ-5985): save current filters/ranking/sort/group/chronology/custom weights as named views (`biaslens_saved_searches`); chips apply exact view (including weights override); saved view query reproduces filters (`savedSearchQuery`, unit tested); Alert preview shows match count + top matches and filters before enabling; alerts off by default, frequency daily/weekly, in-app batched reminder banner when due (persisted `lastRunAt`); delete has Undo.
- **Saved-item change alerts** (PRJ-5997): local snapshots per saved cluster (`biaslens_saved_snapshots`); opt-in "Alert me" per item (`biaslens_saved_alert_opts`) and batch-digest toggle; triggers new outlet(s), representative headline correction, or lean shift ≥ 8 pts / spread shift ≥ 15 pts; batched digest banner lists changed items with expandable before→after diff and links to story; thresholds explained in UI + helpers tested.
- **Meme queue board** (PRJ-5994): Saved view "Meme queue board" tab with 4 columns (Candidate/Drafting/Posted/Dropped), drag-and-drop + keyboard-accessible "Move to" select on every card; assignee select (Unassigned/Agent/Human) + visible assign-pill; context packet details (scores, lean/spread/confidence, topics, attribution, rights, brief JSON + original links, private note); risk flags for risk ≥60; posted requires valid http(s) URL and links out; dropped requires reason; ageing tint fresh <2h / aging 2–12h / stale 12–24h / cold ≥24h; persisted `biaslens_queue_board`; helpers unit-tested.
- **Collections** (PRJ-5995): Saved view "Collections" tab: create private-by-default collection, editable title/description, explicit Private vs Public read-only link toggle, per-cluster editable note, remove/add-all saved items, collection spectrum computed from member clusters (median/min/max, avg spread, left/centre/right counts, outlet count), URL-safe public snapshot link `?collection=…` with read-only shared view fetched via batch; persisted `biaslens_collections`; helpers unit-tested incl. round-trip encode/decode and private returns null.
- **Memeability explainability & calibration** (PRJ-5974): Methodology section (`#memeability`) shows live weights from shared `MEMEABILITY_WEIGHTS` (30/25/20/15/10), risk modifiers (≥85 → 0, 60–84 ×0.5), honest failure modes list, and local calibration (posted vs dropped mean predicted memeability from queue board) with METRICS doc link; every "Why this order?" panel links to it via navigation event.
- **Queue sharing & agent handoff view** (PRJ-5996): queue board share panel creates read-only or assignable links via `POST /api/v1/queues/share` (agent API key kept in memory only, never stored); list shares with permission labels/status/completion count, copy URL, revoke (`POST /api/v1/queues/shares/:shareId/revoke` → 410 `QUEUE_SHARE_REVOKED`), sync completions into the local board; option to list/revoke; public handoff page `/?queue=<token>` shows packet, instructions, permissions label, completion state + event log (polls 5s), assignable links accept completion callbacks (`POST /api/v1/queues/share/:token/complete`) validated for posted URL / dropped reason, read-only links reject completion with 403 `SHARE_READ_ONLY`; expires in 1–720h → 410 `QUEUE_SHARE_EXPIRED`; public view never leaks owner agent/audit events; migration 0005 shared_queues/events; API tests cover permissions, revoke, expiry, validations and live board sync.
- **Hook-first caption templates** (PRJ-5895): `HOOK_TEMPLATE_LIBRARY` + `renderHookTemplates` in core generate one validated hook-first template per suggested format (headline-remix, two-panel-pov, reaction-caption, before-after, lore-card, tier-list, chart, long-description) with slots filled from brief data and personal-name fallback; briefs carry `hookTemplates`; override path documented (custom captions validated by `/api/v1/captions/validate`).
- **Scheduled-post target slot** (PRJ-5887): `parseTargetSlot` accepts ISO offset/Z or naive `YYYY-MM-DDTHH:mm` in Europe/London with DST handling, 5-min grace–14-day range; stored on claims + handoffs + draft payload `targetSlot`; 30-min queue conflict check returns `slotWarning` without blocking; migration 0006; tests cover DST/UTC parsing, reuse, claim/handoff conflict warnings and invalid slots.
- **Agent identity profile & /me** (PRJ-5867): optional key profile (name/owner/purpose/contact) stored with key + inherited on rotation; `GET /api/v1/me` returns identity/scopes/profile/quotas/usage/active claims/subscriptions; claims snapshot `agentProfile` internally and admin audit (`GET /api/v1/admin/audit`) records actor profiles for key issue/claim create; public dossiers and 409 conflict errors never leak profile; tests cover issuance validation, /me, env loading, rotation inheritance, audit, non-leakage.
- **Meme-use attribution bundle** (PRJ-5614): pick_for_meme responses include `attributionBundle` with attribution/source credit, timestamps, freshness rubric, rights flags, source legal status (robots/ToS/licence), lineage IDs and reuse policy; tested against story/brief/rights/registry.
- **Corrections & retractions feed** (PRJ-5980): admin `POST /api/v1/admin/corrections` records correction/retraction with severity, note, corrected headline, source URL, publishedAt, computed response time; public `GET /api/v1/corrections` filterable by source/cluster/story/type/severity/since with summary counts + avg response time and bidirectional links; story dossier includes `corrections`; river feed items carry `correctionBadge` (`retracted`/`corrected`) + `corrections` details (shown as badges and expandable details on cards); Source health view lists/filters correction feed with severity/response time and dossier/source links; migration 0008 + API tests.
- **Screen-reader model** (PRJ-6017): cluster compare exposes an `sr-only` narrative summary (outlet/headline/lean or blind-mode state) + accessible caption/header table + spectrum `role=img` descriptions; `aria-describedby` links the summary to the panel.

## Live river updates, pause and catch-up digest (PRJ-5937, PRJ-5940)

- Background poll every 45s using the same `/api/v1/feed` query. If the reader has scrolled (>250px) or paused live updates, new/changed items are buffered in a `pendingFeed` and a non-intrusive banner appears: "N new or updated stories available — Update feed / Dismiss". Scroll position is never moved automatically.
- "Pause live updates" freezes the visible snapshot and keeps polling into a buffer. "Resume live updates" computes a **catch-up digest** via `diffFeedItems` (new vs updated by cluster id, composite/scores/headline/outlet-count/lifecycle), lists up to 5 headlines and the total count, and offers "Apply N updates" or "Dismiss".
- At the top of the page with live updates running, new data refreshes in place without injecting above the fold while reading.

## River density modes (PRJ-5938)

- Segmented control: **Scan** (compact cards, hides summary/why/spectrum-note/risk-note), **Standard**, **Deep read** (larger summary/typography, expanded why section). Persisted in localStorage (`biaslens_density`); implemented via `river--scan|standard|deep-read` CSS classes.

## River card quick actions (PRJ-5944)

- **Save** (★ toggle persisted in `biaslens_saved`; "Saved only (N)" filter in controls + reset from empty state), **Send to meme queue** (brief drawer), **Compare coverage** (multi-outlet), **Share** (Web Share API when available, else copies `headline — via source` + `/?cluster=<id>` link with "Link copied" feedback), **Hide `<source>`** (persisted `biaslens_hidden_sources`, banner button "Show hidden sources (N)"). Keyboard actions operate on visible (filtered) items.

## Blind comparison mode (PRJ-5955)

- In Compare coverage, "Blind comparison mode" hides outlet names (replaced with `Outlet A/B/C…` via `maskOutletName`) and lean estimates ("? ? ?"), hides the representative tag, and provides "Reveal outlets & leans". Spectrum and headline links remain for comparison; spread/confidence meta remains visible (could be hidden in fast-follow).

## Caption angle generator panel (PRJ-5971)

- BriefDrawer: selectable angle buttons (`aria-pressed`) show the selected angle label/description ("agent drafts, human picks"); caption drafts are radio-selectable; "Copy picked caption + credit" copies the chosen caption plus `attributionLine` to clipboard. All drafts remain guardrail-checked from MemeBrief v1.

## SEO (PRJ-6230)

- `apps/web/index.html`: canonical URL `https://biaslens.humza.website/`, `robots` meta, Open Graph/Twitter meta, JSON-LD `@graph` (`WebSite` + `Organization` with `inLanguage: en-GB`, logo `favicon.svg`).
- `apps/web/public/sitemap.xml` lists homepage + methodology anchor; API `/robots.txt` references `https://biaslens.humza.website/sitemap.xml` and disallows `/api/v1/admin/`.
- Story/cluster canonical URLs are represented by API provenance (`story.canonicalUrl`, `cluster.id`) and reader citation links point to publisher canonical URLs; dynamic per-cluster SEO pages are fast-follow (SPA served single index).

## Social sharing cards with safe previews (PRJ-6231)

- `apps/web/public/og-card.svg` — original text-only card (blue/grey/amber spectrum mark, tagline, "ESTIMATES, NOT VERDICTS · biaslens.humza.website"); no publisher images/logos, no personal names.
- Meta `og:image`/`twitter:image` point to the static safe card; title/description match positioning line; `og:image:alt` provided.
- No headline text is embedded in static social preview image; dynamic per-cluster previews must reuse only safe template + headline + attribution, never publisher thumbnails, and are fast-follow.

## Localisation readiness (PRJ-6232)

- Dates/clocks use `toLocaleString`/`Intl` based on user locale (`formatClock`); numbers use `formatNumber(value, locale?, options?)` wrapping `Intl.NumberFormat` with fallback.
- `localeDirection(locale)` detects RTL base languages (ar, he, fa, ur, ps, yi, dv, ku, ckb); App sets `document.documentElement.lang` and `dir` from `navigator.language`; CSS mirrors text alignment and accent borders under `[dir="rtl"]` while keeping the bias spectrum LTR.
- UI copy is British English; metadata stored/displayed UTC; timezones localised in browser. No translated UI strings in v1 (fast-follow).

## Keyboard-first river navigation (PRJ-5941)

| Key | Action |
| --- | --- |
| `j` / `k` | Focus next / previous story card (wraps; scrolls into view; visible focus ring) |
| `o` | Open focused story source in new tab (`noopener noreferrer`) |
| `s` | Open meme brief / send focused story to meme queue |
| `m` | Open compare coverage for focused story (when multi-outlet) |
| `Esc` | Close compare/brief panels |

Keys are ignored while typing in inputs/selects/textareas. Pure wrap logic `nextFocusIndex` is unit tested; a visible keyboard hint is shown above the river.
