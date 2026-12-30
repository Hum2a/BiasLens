import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PRESETS as SHARED_PRESETS, PREVIOUS_RANKING_PROFILE, RANKING_CHANGELOG, TOPIC_DEFINITIONS } from "@biaslens/shared";
import {
  BEATS,
  DENSITY_MODES,
  GROUP_BY_MODES,
  PRESETS,
  SLIDER_FACTORS,
  TEXT_SIZE_LABELS,
  ALERT_FREQUENCIES,
  buildFeedQuery,
  createSavedSearch,
  describeSavedSearch,
  dueSavedSearchAlerts,
  findBeat,
  isTextSize,
  markSavedSearchAlertRun,
  normalizeReadingQueue,
  removeSavedSearch,
  restoreSavedSearch,
  savedSearchAlertPreview,
  savedSearchQuery,
  setSavedSearchAlert,
  textSizeStep,
  chronologicalSort,
  diffFeedItems,
  diversityWarning,
  formatClock,
  groupFeedItems,
  localeDirection,
  nextFocusIndex,
  previousProfileWeights,
  sliderDefaults,
  slidersToWeights,
  type FeedItem,
  type FeedResponse,
  type BeatBundle,
  type GroupByMode,
  type HealthResponse,
  type RiverDensity,
  type AlertFrequency,
  type DeletedSearchRecord,
  type SavedSearch,
  type TextSize,
  pollWhileVisible
} from "./lib";
import { BriefDrawer, ClusterCompare, Methodology, Onboarding, RiverCard, SavedLibrary, SourceHealth, loadSharedStory } from "./components";
import { ActivityFeed } from "./activity";
import { TaskNews, TasksProvider } from "./tasks";
import { SuggestSource } from "./suggestSource";
import { FOLLOWED_NAMES_KEY, NamePage, nameFromHash, namesFollowed, readFollowedNames, saveFollowedNames, toggleName } from "./namePage";
import { ReviewInbox } from "./review";
import { Gallery } from "./gallery";
import { cardPositions, playMoves } from "./motion";
import { effectsOff } from "./effects";
import { Insights } from "./insights";
import { SharedQueuePage } from "./queue";
import { isSearchShortcut, type SearchHit } from "./search";
import { asLoadError, Failure, getJson, type LoadError } from "./load";
import { CompareSkeleton, RiverSkeleton } from "./skeletons";
import { storyUrl } from "./shareCard";
import { FeedSetupPanel, readSetup, SETUP_KEY, TOUR_KEY, type FeedSetup } from "./firstRun";
import { SearchPalette } from "./searchPalette";
import { AttributionLegend } from "./badges";
import { Icon } from "./icons";
import { SourcePrefsContext, readSourcePrefs, setTrust, toggleFollowed, toggleMuted, writeSourcePrefs, type SourcePrefs } from "./sourcePrefs";
import { SourceDirectory } from "./sourceDirectory";
import { applyTrust, readRankingLink, type SharedRanking } from "./rankingProfiles";
import { OutletTrust, RankingTuner, type TrustOutlet } from "./rankingTuner";
import { StatusStrip, updateNote } from "./statusStrip";

const TOPICS = Object.keys(TOPIC_DEFINITIONS);
const ONBOARD_KEY = "biaslens_onboarding_seen";
const THEME_KEY = "biaslens_theme";

type Theme = "auto" | "light" | "dark";

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode / storage disabled */
  }
}

const FEED_COPY = "biaslens_feed_copy";
/** Stories kept for when the server cannot be reached (PRJ-6031). */
const COPY_ITEMS = 20;
function readFeedCopy(): FeedResponse | null {
  try {
    const copy = JSON.parse(readStored(FEED_COPY) ?? "null");
    return Array.isArray(copy?.items) && copy.items.length > 0 ? copy : null;
  } catch {
    return null;
  }
}

/** The story a link points at: /story/<id>, or the older /?cluster=<id>. */
function linkedStory(): string | null {
  const path = window.location.pathname.match(/^\/story\/([^/]+)\/?$/);
  if (!path) return new URLSearchParams(window.location.search).get("cluster");
  try {
    return decodeURIComponent(path[1]);
  } catch {
    return null;
  }
}

const VIEW_TITLES: Record<string, string> = { clusters: "Clusters", queue: "Meme queue", methodology: "Methodology", sources: "Outlets", saved: "Saved", insights: "Insights", activity: "Activity", review: "Reviewer inbox", gallery: "Component gallery", name: "Coverage of a name" };

export default function App() {
  const [view, setView] = useState<"river" | "clusters" | "queue" | "methodology" | "sources" | "saved" | "insights" | "activity" | "review" | "gallery" | "name">(() => (nameFromHash(window.location.hash) ? "name" : window.location.hash.startsWith("#sources") ? "sources" : window.location.hash === "#review" ? "review" : window.location.hash === "#gallery" ? "gallery" : "river"));
  const [nameSlug, setNameSlug] = useState(() => nameFromHash(window.location.hash));
  useEffect(() => {
    const onHash = () => {
      const slug = nameFromHash(window.location.hash);
      if (slug) {
        setNameSlug(slug);
        setView("name");
        window.scrollTo(0, 0);
        setTimeout(() => document.getElementById("name-title")?.focus({ preventScroll: true }));
      } else setView((v) => (v === "name" ? "river" : v));
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  // Leaving the page by the menu also leaves its address, so the same name can be opened again.
  useEffect(() => {
    if (view !== "name" && nameFromHash(window.location.hash)) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, [view]);
  // So browser tabs, history and screen readers can tell the views apart.
  useEffect(() => {
    document.title = VIEW_TITLES[view] ? `${VIEW_TITLES[view]} | BiasLens` : "BiasLens — same story, different framing";
  }, [view]);
  /** On phones the menu and the filters start folded away, so headlines come first (PRJ-6014). */
  const [menuOpen, setMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => {
    const t = readStored(THEME_KEY);
    return t === "light" || t === "dark" ? t : "auto";
  });
  const [textSize, setTextSize] = useState<TextSize>(() => {
    const t = readStored("biaslens_text_size");
    return isTextSize(t) ? t : "normal";
  });
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => readStored(ONBOARD_KEY) !== "1");
  const [shareToken] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get("queue");
    } catch {
      return null;
    }
  });

  const [startSetup] = useState(() => readSetup(readStored(SETUP_KEY), TOPICS));
  const [memes, setMemes] = useState(startSetup.memes);
  /** What to go back to if setup is skipped. Null while setup is closed. */
  const [beforeSetup, setBeforeSetup] = useState<{ setup: FeedSetup; prefs: SourcePrefs } | null>(null);
  const [tour, setTour] = useState(false);
  const [tourSeen, setTourSeen] = useState(() => readStored(TOUR_KEY) === "seen");
  /** A ranking someone shared by link, until the reader keeps it or goes back to their own (PRJ-5961). */
  const [sharedRanking, setSharedRanking] = useState<SharedRanking | null>(() => readRankingLink(window.location.search));
  const [preset, setPreset] = useState(sharedRanking?.preset ?? startSetup.preset);
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [topic, setTopic] = useState(startSetup.topics.join(","));
  const [sourceId, setSourceId] = useState("");
  const [minMeme, setMinMeme] = useState(0);
  const [hideRisky, setHideRisky] = useState(false);
  const [sliders, setSliders] = useState<Record<string, number> | null>(null);
  const [sort, setSort] = useState<string>(() => readStored("biaslens_sort") ?? "");
  const [beatId, setBeatId] = useState<string | null>(null);
  const [legacyProfile, setLegacyProfile] = useState<boolean>(() => readStored("biaslens_legacy_profile") === "1");
  const [rankingBannerDismissed, setRankingBannerDismissed] = useState<boolean>(() => readStored("biaslens_ranking_changelog_seen_v1") === "1");
  const activeBeat = findBeat(beatId);

  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [feedQuery, setFeedQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [sources, setSources] = useState<TrustOutlet[]>([]);

  const [compareItem, setCompareItem] = useState<FeedItem | null>(null);
  const riverRef = useRef<HTMLElement>(null);
  const movedFrom = useRef<Map<string, number> | null>(null);
  const [newIds, setNewIds] = useState<string[]>([]);
  const [briefItem, setBriefItem] = useState<FeedItem | null>(null);
  const [sharedMissing, setSharedMissing] = useState(false);
  const [sharedLoading, setSharedLoading] = useState<string | null>(linkedStory);
  const [sharedError, setSharedError] = useState<{ id: string; error: LoadError } | null>(null);
  const sharedRef = useRef<HTMLDivElement | null>(null);
  const scrollToShared = useRef(false);
  useEffect(() => {
    if (!compareItem || !scrollToShared.current) return;
    scrollToShared.current = false;
    sharedRef.current?.scrollIntoView({ block: "start" });
  }, [compareItem]);
  // Open the story a shared link points at (PRJ-5975).
  useEffect(() => {
    if (!sharedLoading) return;
    let cancelled = false;
    loadSharedStory(sharedLoading)
      .then(
        (item) => {
          if (cancelled) return;
          if (!item) return setSharedMissing(true);
          scrollToShared.current = true;
          setCompareItem(item);
        },
        (e) => !cancelled && setSharedError({ id: sharedLoading, error: asLoadError(e) }),
      )
      .then(() => !cancelled && setSharedLoading(null));
    return () => {
      cancelled = true;
    };
  }, [sharedLoading]);
  const openStory = (id: string) => {
    setSharedMissing(false);
    setSharedError(null);
    setCompareItem(null);
    setSharedLoading(id);
  };
  // Saving in one tab must not undo what was saved in another (PRJ-6031).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== "biaslens_saved") return;
      try {
        const ids = JSON.parse(e.newValue ?? "[]");
        if (Array.isArray(ids)) setSavedIds(ids.filter((x): x is string => typeof x === "string"));
      } catch {
        /* not ours */
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const movedByKey = useRef(false);
  /** Single-key shortcuts clash with voice control, so they can be turned off (WCAG 2.1.4, PRJ-6016). */
  const [shortcutsOn, setShortcutsOn] = useState(() => readStored("biaslens_shortcuts") !== "off");

  const saveDataPreferred = typeof navigator !== "undefined" && (navigator as unknown as { connection?: { saveData?: boolean } }).connection?.saveData === true;
  const [density, setDensity] = useState<RiverDensity>(() => {
    const d = readStored("biaslens_density");
    return (DENSITY_MODES as readonly string[]).includes(d ?? "") ? (d as RiverDensity) : saveDataPreferred ? "scan" : "standard";
  });
  const [groupBy, setGroupBy] = useState<GroupByMode>(() => {
    const g = readStored("biaslens_group_by");
    return (GROUP_BY_MODES as readonly string[]).includes(g ?? "") ? (g as GroupByMode) : "none";
  });
  const [chronological, setChronological] = useState<boolean>(() => readStored("biaslens_chrono") === "1");
  const [livePaused, setLivePaused] = useState<boolean>(() => saveDataPreferred);
  const [pendingFeed, setPendingFeed] = useState<FeedResponse | null>(null);
  const [catchUp, setCatchUp] = useState<{ items: FeedItem[]; changed: number; feed: FeedResponse } | null>(null);
  const [savedIds, setSavedIds] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(readStored("biaslens_saved") ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const [readingOrder, setReadingOrder] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(readStored("biaslens_reading_order") ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const [readIds, setReadIds] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(readStored("biaslens_read_ids") ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>(() => {
    try {
      const parsed = JSON.parse(readStored("biaslens_saved_searches") ?? "[]");
      return Array.isArray(parsed) ? (parsed as SavedSearch[]).filter((s) => s && typeof s.id === "string" && typeof s.name === "string") : [];
    } catch {
      return [];
    }
  });
  const [savingSearchName, setSavingSearchName] = useState<string | null>(null);
  const [deletedSearch, setDeletedSearch] = useState<DeletedSearchRecord | null>(null);
  const [alertPreviewId, setAlertPreviewId] = useState<string | null>(null);
  const [alertBanner, setAlertBanner] = useState<{ search: SavedSearch; preview: ReturnType<typeof savedSearchAlertPreview> } | null>(null);
  const [weightOverride, setWeightOverride] = useState<Record<string, number> | null>(sharedRanking?.weights ?? null);
  const [openedViewId, setOpenedViewId] = useState<string | null>(null);
  const [savedOnly, setSavedOnly] = useState(false);
  const [sourcePrefs, setSourcePrefs] = useState<SourcePrefs>(() => readSourcePrefs(readStored));
  const mutedSources = sourcePrefs.muted;
  const [followedNames, setFollowedNames] = useState(() => readFollowedNames(readStored(FOLLOWED_NAMES_KEY)));
  useEffect(() => saveFollowedNames(followedNames, store), [followedNames]);
  const following = sourcePrefs.followed.length + followedNames.length;
  const [followedOnly, setFollowedOnly] = useState(startSetup.followedOnly);
  const [muteUndo, setMuteUndo] = useState<{ message: string; before: SourcePrefs } | null>(null);
  const [shownMuted, setShownMuted] = useState<string[]>([]);
  const [shareCopiedId, setShareCopiedId] = useState<string | null>(null);
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(readStored("biaslens_search_history") ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, 8) : [];
    } catch {
      return [];
    }
  });
  const feedRef = useRef<FeedResponse | null>(null);
  const orderedItemsRef = useRef<FeedItem[]>([]);

  useEffect(() => {
    store("biaslens_search_history", JSON.stringify(searchHistory));
  }, [searchHistory]);

  const rememberSearch = (term: string) => {
    const t = term.trim();
    if (t.length < 2) return;
    setSearchHistory((prev) => [t, ...prev.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, 8));
  };

  useEffect(() => {
    feedRef.current = feed;
  }, [feed]);

  useEffect(() => {
    store("biaslens_density", density);
  }, [density]);

  useEffect(() => {
    if (readStored("biaslens_saved") !== JSON.stringify(savedIds)) store("biaslens_saved", JSON.stringify(savedIds));
    setReadingOrder((prev) => normalizeReadingQueue(savedIds, prev));
    setReadIds((prev) => prev.filter((id) => savedIds.includes(id)));
  }, [savedIds]);

  useEffect(() => {
    store("biaslens_reading_order", JSON.stringify(readingOrder));
  }, [readingOrder]);

  useEffect(() => {
    store("biaslens_read_ids", JSON.stringify(readIds));
  }, [readIds]);

  useEffect(() => {
    store("biaslens_saved_searches", JSON.stringify(savedSearches));
  }, [savedSearches]);

  // Saved-search in-app alert digest: when an enabled search interval elapses, show one batched preview (PRJ-5985).
  useEffect(() => {
    if (!feed) return;
    const due = dueSavedSearchAlerts(savedSearches, new Date());
    if (due.length === 0) return;
    const first = due[0];
    setAlertBanner({ search: first, preview: savedSearchAlertPreview(first, feed.items) });
    setSavedSearches((prev) => prev.map((s) => (due.some((d) => d.id === s.id) ? markSavedSearchAlertRun(s) : s)));
  }, [feed, savedSearches]);

  useEffect(() => {
    writeSourcePrefs(sourcePrefs, store);
  }, [sourcePrefs]);

  useEffect(() => {
    store("biaslens_group_by", groupBy);
  }, [groupBy]);

  useEffect(() => {
    store("biaslens_chrono", chronological ? "1" : "0");
  }, [chronological]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    store(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.effectsOff = effectsOff(view, health?.killSwitches?.disabledEffects);
  }, [view, health]);

  useEffect(() => {
    document.documentElement.dataset.textSize = textSize;
    store("biaslens_text_size", textSize);
  }, [textSize]);

  useEffect(() => {
    // The page text is English whatever the browser language is; saying otherwise makes screen readers mispronounce it.
    document.documentElement.lang = "en";
    document.documentElement.dir = localeDirection("en");
  }, []);

  const [searchOpen, setSearchOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e)) return;
      e.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const clearSearchHistory = () => {
    setSearchHistory([]);
    try {
      localStorage.removeItem("biaslens_search_history");
    } catch {
      /* storage disabled */
    }
  };
  const openHit = (hit: SearchHit, term: string) => {
    rememberSearch(term);
    setSearchOpen(false);
    if (hit.kind === "outlet") {
      window.location.assign(`/sources/${encodeURIComponent(hit.id)}`);
      return;
    }
    if (hit.kind === "name") {
      window.location.hash = `name=${encodeURIComponent(hit.id)}`;
      return;
    }
    setView("river");
    if (hit.kind === "topic") {
      setTopic(hit.id);
      setTimeout(() => document.getElementById("headlines")?.focus());
      return;
    }
    openStory(hit.id);
  };

  /** Opens the brief and puts the story on the meme queue board, which is made of saved stories (PRJ-6014). */
  const sendToMeme = useCallback((item: FeedItem) => {
    setBriefItem(item);
    setSavedIds((prev) => (prev.includes(item.clusterId) ? prev : [...prev, item.clusterId]));
  }, []);

  // Keyboard-first river navigation (PRJ-5941): j/k move, o open, s send to meme, m compare, Esc close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const items = orderedItemsRef.current;
      const key = e.key.toLowerCase();
      if (key === "escape") {
        setCompareItem(null);
        setBriefItem(null);
        return;
      }
      // The river keeps its place while another page is showing, but must not answer keys meant for that page.
      if (view !== "river" && view !== "clusters") return;
      if (!shortcutsOn || items.length === 0) return;
      const current = Math.min(Math.max(focusedIndex, 0), items.length - 1);
      if (key === "j") {
        e.preventDefault();
        movedByKey.current = true;
        setFocusedIndex(nextFocusIndex(current, 1, items.length));
      } else if (key === "k") {
        e.preventDefault();
        movedByKey.current = true;
        setFocusedIndex(nextFocusIndex(current, -1, items.length));
      } else if (key === "o") {
        e.preventDefault();
        window.open(items[current].url, "_blank", "noopener,noreferrer");
      } else if (key === "s" && memes) {
        e.preventDefault();
        sendToMeme(items[current]);
      } else if (key === "m") {
        e.preventDefault();
        const it = items[current];
        if (it.otherHeadlines.length > 0 || it.memberCount > 1) setCompareItem(it);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusedIndex, shortcutsOn, sendToMeme, memes, view]);

  useEffect(() => store("biaslens_shortcuts", shortcutsOn ? "on" : "off"), [shortcutsOn]);

  useEffect(() => {
    const cards = document.querySelectorAll("[data-river-card]");
    cards[focusedIndex]?.scrollIntoView({ block: "nearest" });
    if (movedByKey.current) (cards[focusedIndex] as HTMLElement | undefined)?.focus({ preventScroll: true });
    movedByKey.current = false;
  }, [focusedIndex]);

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const presetConfig = PRESETS.find((p) => p.id === preset) ?? PRESETS[0];
  const presetWeights = (SHARED_PRESETS[preset as keyof typeof SHARED_PRESETS]?.weights ?? {}) as Record<string, number>;
  const customRanking = Boolean(sliders || weightOverride);
  const legacyWeights = legacyProfile ? previousProfileWeights(preset) : null;
  const customWeights = sliders ? slidersToWeights(presetWeights, sliders) : weightOverride ?? legacyWeights;
  const sliderState = sliders ?? sliderDefaults(customWeights ?? presetWeights);

  const query = useMemo(
    () => buildFeedQuery({ preset, q, topic: topic || undefined, sourceId: sourceId || undefined, minMeme, hideRisky, weights: customWeights, sort: sort || undefined }),
    [preset, q, topic, sourceId, minMeme, hideRisky, customWeights, sort],
  );

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    if (!feed) setLoading(true);
    setError(null);
    setPendingFeed(null);
    setCatchUp(null);
    getJson<FeedResponse>(`/api/v1/feed?${query}`, { signal: controller.signal })
      .then((j) => {
        if (cancelled) return;
        setFeed(j);
        setFeedQuery(query);
        setLoading(false);
        if (j.items.length > 0) store(FEED_COPY, JSON.stringify({ ...j, items: j.items.slice(0, COPY_ITEMS) }));
      })
      .catch((e) => {
        if (cancelled || (e as Error).name === "AbortError") return;
        setError(asLoadError(e));
        setFeed((cur) => cur ?? readFeedCopy());
        setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [query, refreshTick]);

  // Background live updates: poll feed and never yank the reader's scroll (PRJ-5937, PRJ-5940).
  useEffect(() => {
    const poll = async () => {
      try {
        const r = await fetch(`/api/v1/feed?${query}`);
        if (!r.ok) return;
        const next = (await r.json()) as FeedResponse;
        const cur = feedRef.current;
        if (!cur) {
          setFeed(next);
          return;
        }
        const diff = diffFeedItems(cur.items, next.items);
        if (diff.totalChanged === 0 && next.generatedAt === cur.generatedAt) return;
        const scrolled = typeof window !== "undefined" && window.scrollY > 250;
        if (livePaused || scrolled) setPendingFeed(next);
        else showUpdate(next);
      } catch {
        /* ignore transient poll errors; manual refresh still available */
      }
    };
    return pollWhileVisible(() => void poll(), 45_000);
  }, [query, livePaused]);

  useEffect(() => {
    let cancelled = false;
    const loadHealth = () =>
      fetch("/api/v1/health")
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("health failed"))))
        .then((j: HealthResponse) => {
          if (!cancelled) {
            setHealth(j);
            setHealthError(false);
          }
        })
        .catch(() => {
          if (!cancelled) setHealthError(true);
        });
    loadHealth();
    fetch("/api/v1/sources")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && j?.publishers) setSources(j.publishers.map(({ id, name, trustTier, ownership, active }: TrustOutlet) => ({ id, name, trustTier, ownership, active })));
      })
      .catch(() => {});
    const stop = pollWhileVisible(() => void loadHealth(), 60_000);
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  useEffect(() => {
    store("biaslens_sort", sort);
  }, [sort]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail === "methodology" || detail === "river" || detail === "sources" || detail === "saved" || detail === "insights") setView(detail);
    };
    window.addEventListener("biaslens:navigate", handler);
    return () => window.removeEventListener("biaslens:navigate", handler);
  }, []);

  useEffect(() => {
    store("biaslens_legacy_profile", legacyProfile ? "1" : "0");
  }, [legacyProfile]);

  const openRankingChangelog = () => {
    for (const id of ["more-filters", "ranking-tuner"]) (document.getElementById(id) as HTMLDetailsElement | null)?.setAttribute("open", "");
    const cl = document.getElementById("ranking-changelog") as HTMLDetailsElement | null;
    if (cl) {
      cl.open = true;
      cl.scrollIntoView({ block: "nearest" });
    }
  };

  const clearFilters = useCallback(() => {
    setQInput("");
    setQ("");
    setTopic("");
    setSourceId("");
    setMinMeme(0);
    setHideRisky(false);
    setSliders(null);
    setWeightOverride(null);
    setSort("");
    setBeatId(null);
  }, []);

  const leaveSharedRanking = () => {
    if (!sharedRanking) return;
    setSharedRanking(null);
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  };

  const applySavedSearch = (s: SavedSearch) => {
    setPreset(s.preset);
    setQInput(s.q);
    setQ(s.q);
    setTopic(s.topic);
    setSourceId(s.sourceId);
    setMinMeme(s.minMeme);
    setHideRisky(s.hideRisky);
    setSort(s.sort);
    setGroupBy(s.groupBy);
    setChronological(s.chronological);
    setSliders(null);
    setWeightOverride(s.weights);
    leaveSharedRanking();
    setOpenedViewId(s.id);
    setLegacyProfile(false);
    setBeatId(null);
  };

  const saveCurrentSearch = () => {
    const name = (savingSearchName ?? "").trim();
    if (!name) return;
    const created = createSavedSearch(name, {
      preset,
      q,
      topic,
      sourceId,
      minMeme,
      hideRisky,
      sort,
      groupBy,
      chronological,
      weights: customWeights,
    });
    setSavedSearches((prev) => [...prev, created]);
    setOpenedViewId(created.id);
    leaveSharedRanking();
    setSavingSearchName(null);
  };

  const deleteSavedSearch = (id: string) => {
    const res = removeSavedSearch(savedSearches, id);
    if (!res.removed) return;
    setSavedSearches(res.list);
    setDeletedSearch(res.removed);
    setAlertPreviewId((cur) => (cur === id ? null : cur));
  };

  const toggleSavedRead = (id: string) => {
    setReadIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const markCustom = () => {
    if (beatId) setBeatId(null);
  };

  const applyBeat = (beat: BeatBundle) => {
    setBeatId(beat.id);
    setPreset(beat.preset);
    setTopic(beat.topic ?? "");
    setSourceId(beat.sourceId ?? "");
    setQInput(beat.q ?? "");
    setQ(beat.q ?? "");
    setMinMeme(beat.minMeme ?? 0);
    setHideRisky(Boolean(beat.hideRisky));
    setSliders(null);
    setLegacyProfile(false);
    setWeightOverride(null);
  };

  /** The saved view on screen, until something in it is changed. */
  const openedView = savedSearches.find((s) => s.id === openedViewId && savedSearchQuery(s) === query && s.groupBy === groupBy && s.chronological === chronological);
  const choosePreset = (id: string) => {
    if (openedView) clearFilters();
    setOpenedViewId(null);
    setPreset(id);
    setSliders(null);
    setWeightOverride(null);
    leaveSharedRanking();
    markCustom();
  };

  const filtersOn = [q, topic, sourceId, minMeme > 0, hideRisky, customRanking, savedOnly, followedOnly, chronological, sort].filter(Boolean).length;
  const showsRiver = (view === "river" || view === "clusters") && !shareToken;
  const goTo = (next: typeof view) => {
    setView(next);
    window.scrollTo(0, 0);
  };
  const hasFilters = Boolean(q || topic || sourceId || minMeme > 0 || hideRisky || customRanking);
  /** Settings in use inside the closed "More filters" part, so nothing hidden changes the list unseen. */
  const extraFilters = [sort, groupBy !== "none", sourceId, minMeme > 0, hideRisky, savedOnly, chronological, followedOnly, livePaused, customRanking].filter(Boolean).length;
  const stale = Boolean(health?.freshness.stale) || healthError;
  const disabled = Boolean(health?.killSwitches && !health.killSwitches.mcpWritesEnabled);

  /** The reader's own outlet trust changes the ranked order only, never a sort they asked for. */
  const rankedItems = useMemo(() => (sort || chronological ? feed?.items ?? [] : applyTrust(feed?.items ?? [], sourcePrefs.trust)), [feed, sort, chronological, sourcePrefs.trust]);
  const visibleItems = useMemo(
    () => rankedItems.filter((i) => (view !== "clusters" || i.otherHeadlines.length > 0) && (!followedOnly || sourcePrefs.followed.includes(i.sourceName) || namesFollowed([i.headline, ...i.otherHeadlines.map((h) => h.headline)], followedNames)) && (!savedOnly || savedIds.includes(i.clusterId))),
    [rankedItems, view, followedOnly, sourcePrefs.followed, followedNames, savedOnly, savedIds],
  );
  const pendingDiff = useMemo(() => (feed && pendingFeed ? diffFeedItems(feed.items, pendingFeed.items) : null), [feed, pendingFeed]);
  const sortedVisible = useMemo(() => (chronological ? chronologicalSort(visibleItems) : visibleItems), [visibleItems, chronological]);
  const groups = useMemo(() => (groupBy === "none" ? null : groupFeedItems(sortedVisible, groupBy)), [sortedVisible, groupBy]);
  const orderedItems = useMemo(() => (groups ? groups.flatMap((g) => g.items) : sortedVisible), [groups, sortedVisible]);
  const focusedClusterId = orderedItems[Math.min(focusedIndex, Math.max(0, orderedItems.length - 1))]?.clusterId;
  orderedItemsRef.current = orderedItems;
  const bubble = useMemo(() => diversityWarning(orderedItems.filter((i) => !mutedSources.includes(i.sourceName))), [orderedItems, mutedSources]);

  const currentSetup: FeedSetup = { topics: topic ? topic.split(",") : [], preset, memes, followedOnly };
  const applySetup = (s: FeedSetup) => {
    setTopic(s.topics.join(","));
    setPreset(s.preset);
    setMemes(s.memes);
    setFollowedOnly(s.followedOnly);
    setBeatId(null);
    if (s.preset !== preset) setSliders(null);
  };
  const openSetup = () => {
    setBeforeSetup({ setup: currentSetup, prefs: sourcePrefs });
    window.scrollTo(0, 0);
  };
  const closeIntro = () => {
    setBeforeSetup(null);
    setShowOnboarding(false);
    store(ONBOARD_KEY, "1");
    // Someone new has no older ranking to compare with, so the notice about the change is not for them.
    setRankingBannerDismissed(true);
    store("biaslens_ranking_changelog_seen_v1", "1");
  };
  /** The tour uses the story with the most outlets, so there is something to compare. */
  const tourStory = orderedItems.reduce<FeedItem | null>((best, i) => (i.otherHeadlines.length > (best?.otherHeadlines.length ?? 0) ? i : best), null);
  const startTour = tourStory
    ? () => {
        setView("river");
        scrollToShared.current = true;
        setCompareItem(tourStory);
        setTour(true);
        setTourSeen(true);
        store(TOUR_KEY, "seen");
      }
    : null;

  /** Puts new results on the page and moves cards from where they were. */
  const showUpdate = (next: FeedResponse) => {
    movedFrom.current = cardPositions(riverRef.current);
    setNewIds(feedRef.current ? diffFeedItems(feedRef.current.items, next.items).newItems.map((i) => i.clusterId) : []);
    setFeed(next);
  };
  useLayoutEffect(() => {
    if (movedFrom.current) playMoves(riverRef.current, movedFrom.current);
    movedFrom.current = null;
  }, [feed]);
  const applyPending = () => {
    if (pendingFeed) {
      showUpdate(pendingFeed);
      setPendingFeed(null);
      setCatchUp(null);
    }
  };
  const dismissPending = () => {
    setPendingFeed(null);
    setCatchUp(null);
  };
  const toggleLive = () => {
    if (!livePaused) {
      setLivePaused(true);
      return;
    }
    const pending = pendingFeed;
    setLivePaused(false);
    if (pending && feed) {
      const diff = diffFeedItems(feed.items, pending.items);
      if (diff.totalChanged > 0) {
        setCatchUp({ items: [...diff.newItems, ...diff.updatedItems].slice(0, 5), changed: diff.totalChanged, feed: pending });
        return;
      }
    }
    setPendingFeed(null);
  };
  const applyCatchUp = () => {
    if (catchUp) {
      showUpdate(catchUp.feed);
      setCatchUp(null);
      setPendingFeed(null);
    }
  };
  const toggleSave = (item: FeedItem) => {
    setSavedIds((prev) => (prev.includes(item.clusterId) ? prev.filter((id) => id !== item.clusterId) : [...prev, item.clusterId]));
  };
  const shareItem = async (item: FeedItem) => {
    const url = storyUrl(item.clusterId);
    const text = `${item.headline} — via ${item.sourceName}`;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title: "BiasLens", text, url });
        setShareCopiedId(item.clusterId);
      } else {
        await navigator.clipboard.writeText(`${text}\n${url}`);
        setShareCopiedId(item.clusterId);
      }
      setTimeout(() => setShareCopiedId((cur) => (cur === item.clusterId ? null : cur)), 2000);
    } catch {
      /* user cancelled share or clipboard unavailable */
    }
  };
  const removeSavedId = (id: string) => {
    setSavedIds((prev) => prev.filter((x) => x !== id));
  };

  const muteSource = (name: string) => {
    const muting = !mutedSources.includes(name);
    setMuteUndo({ message: muting ? `Muted ${name}. Its stories are collapsed.` : `Unmuted ${name}.`, before: sourcePrefs });
    setShownMuted([]);
    setSourcePrefs(toggleMuted(sourcePrefs, name));
  };
  const unmuteAll = () => {
    setMuteUndo({ message: "Unmuted all sources.", before: sourcePrefs });
    setSourcePrefs({ ...sourcePrefs, muted: [] });
  };
  const sourcePrefsApi = {
    prefs: sourcePrefs,
    idByName: Object.fromEntries(sources.map((s) => [s.name, s.id])),
    onMute: muteSource,
    onFollow: (name: string) => {
      setMuteUndo(null);
      setSourcePrefs(toggleFollowed(sourcePrefs, name));
    },
    onTrust: (name: string, value: number | null) => setSourcePrefs(setTrust(sourcePrefs, name, value)),
  };

  const renderCard = (item: FeedItem) => (
    <RiverCard
      key={item.clusterId}
      item={item}
      onCompare={setCompareItem}
      onSendToMeme={memes ? sendToMeme : undefined}
      activeBrief={briefItem?.storyId === item.storyId}
      focused={focusedClusterId === item.clusterId}
      saved={savedIds.includes(item.clusterId)}
      copied={shareCopiedId === item.clusterId}
      isNew={newIds.includes(item.clusterId)}
      onToggleSave={toggleSave}
      onShare={shareItem}
      mutedBySource={mutedSources.includes(item.sourceName) && !shownMuted.includes(item.clusterId)}
      onShowMuted={(it) => setShownMuted((prev) => [...prev, it.clusterId])}
    />
  );

  return (
    <SourcePrefsContext.Provider value={sourcePrefsApi}>
    <TasksProvider>
      <a className="skip-link" href={showsRiver && feed ? "#headlines" : "#river"}>
        {showsRiver && feed ? "Skip to headlines" : "Skip to content"}
      </a>
      <header className="site-header">
        <div className="site-header__inner">
          <div className="brand">
            <span className="brand__mark" aria-hidden="true">
              BL
            </span>
            <div>
              <h1 className="brand__name">BiasLens</h1>
              <p className="brand__tagline">Same story, different framing. Estimates, not verdicts.</p>
            </div>
          </div>
          <button type="button" className="btn btn--ghost menu-toggle" aria-expanded={menuOpen} aria-controls="site-nav" onClick={() => setMenuOpen(!menuOpen)}>
            Menu
          </button>
          <nav
            id="site-nav"
            className={`site-nav ${menuOpen ? "is-open" : ""}`}
            aria-label="Primary"
            onClick={(e) => {
              if ((e.target as Element).closest(".nav-btn")) setMenuOpen(false);
            }}
          >
            {!shareToken && (
              <button type="button" className="btn btn--ghost search-open" onClick={() => setSearchOpen(true)} aria-keyshortcuts="Control+K Meta+K">
                <Icon name="search" size={16} /> Search <kbd>{/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl K"}</kbd>
              </button>
            )}
            <button type="button" className={`nav-btn ${view === "river" ? "is-active" : ""}`} onClick={() => setView("river")} aria-current={view === "river" ? "page" : undefined}>
              Headline river
            </button>
            <button type="button" className={`nav-btn ${view === "insights" ? "is-active" : ""}`} onClick={() => setView("insights")} aria-current={view === "insights" ? "page" : undefined}>
              Insights
            </button>
            <button type="button" className={`nav-btn ${view === "activity" ? "is-active" : ""}`} onClick={() => setView("activity")} aria-current={view === "activity" ? "page" : undefined}>
              Activity
            </button>
            <button type="button" className={`nav-btn ${view === "methodology" ? "is-active" : ""}`} onClick={() => setView("methodology")} aria-current={view === "methodology" ? "page" : undefined}>
              Methodology
            </button>
            <button type="button" className={`nav-btn ${view === "saved" ? "is-active" : ""}`} onClick={() => setView("saved")} aria-current={view === "saved" ? "page" : undefined}>
              Saved{savedIds.length > 0 ? ` (${savedIds.length})` : ""}
            </button>
            <button type="button" className={`nav-btn ${view === "sources" ? "is-active" : ""}`} onClick={() => setView("sources")} aria-current={view === "sources" ? "page" : undefined}>
              Outlets
            </button>
            <span className="text-size-control" role="group" aria-label="Text size">
              <button
                type="button"
                className="btn btn--ghost btn--icon"
                onClick={() => setTextSize((s) => textSizeStep(s, -1))}
                disabled={textSize === "normal"}
              >
                <span aria-hidden="true">A−</span>
                <span className="sr-only">Decrease text size</span>
              </button>
              <span className="text-size-label" aria-live="polite">
                <span className="sr-only">Text size </span>
                {TEXT_SIZE_LABELS[textSize]}
              </span>
              <button
                type="button"
                className="btn btn--ghost btn--icon"
                onClick={() => setTextSize((s) => textSizeStep(s, 1))}
                disabled={textSize === "xxlarge"}
              >
                <span aria-hidden="true">A+</span>
                <span className="sr-only">Increase text size</span>
              </button>
            </span>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setTheme(theme === "auto" ? "light" : theme === "light" ? "dark" : "auto")}
              aria-label={`Colour theme: ${theme}. Click to change.`}
            >
              Theme: {theme}
            </button>
          </nav>
        </div>
      </header>

      {stale && (
        <div className="banner banner--stale" role="status">
          <strong>{healthError ? "BiasLens is not answering." : "These headlines are older than usual."}</strong>{" "}
          {healthError
            ? "What you see may be out of date."
            : health?.freshness.latestFetchedAt
              ? `They were last updated ${formatClock(health.freshness.latestFetchedAt)}. ${updateNote(health.updates)}`
              : `There has been no update yet. ${updateNote(health?.updates)}`}{" "}
          <button type="button" className="btn btn--ghost" onClick={() => setRefreshTick((t) => t + 1)}>
            Retry
          </button>
        </div>
      )}
      {showsRiver && <TaskNews onOpen={() => setView("activity")} />}
      {showsRiver && (health ? <StatusStrip health={health} /> : <p className="status-strip status-strip--waiting">{healthError ? "Update times are not available right now." : "Checking when headlines were updated…"}</p>)}
      {sharedRanking && showsRiver && (
        <div className="banner" role="status">
          <strong>You opened a shared ranking.</strong> It uses the {presetConfig.label} preset with changed weights. The link says nothing about you or the sender.{" "}
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              const more = document.getElementById("more-filters");
              if (more instanceof HTMLDetailsElement) more.open = true;
              setFiltersOpen(true);
              setSavingSearchName(`Shared ${presetConfig.label}`);
              setTimeout(() => document.querySelector<HTMLInputElement>(".saved-search-save input")?.focus());
            }}
          >
            Save it as a view
          </button>{" "}
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              setPreset(startSetup.preset);
              setWeightOverride(null);
              setSliders(null);
              leaveSharedRanking();
            }}
          >
            Back to my ranking
          </button>
        </div>
      )}
      {disabled && (
        <div className="banner banner--warn" role="status">
          Agent writes are currently paused by the operator kill switch. Reading and browsing still work.
        </div>
      )}

      {muteUndo && (
        <div className="banner banner--undo" role="status">
          {muteUndo.message}{" "}
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              setSourcePrefs({ ...sourcePrefs, muted: muteUndo.before.muted, followed: muteUndo.before.followed });
              setMuteUndo(null);
            }}
          >
            Undo
          </button>{" "}
          <button type="button" className="btn btn--ghost" onClick={() => setMuteUndo(null)}>
            Dismiss
          </button>
        </div>
      )}
      {searchOpen && <SearchPalette outlets={sources} topics={TOPICS} recent={searchHistory} onClearRecent={clearSearchHistory} onPick={openHit} onClose={closeSearch} />}
      <main className="layout" id="river">
        {feed?.election && !shareToken && (
          <section className="banner banner--election" aria-labelledby="election-title">
            <h2 id="election-title">{feed.election.name}: official voting information</h2>
            <p>BiasLens is not an official source. Check how, when and where to vote here:</p>
            <ul>
              {feed.election.officialLinks.map((l) => (
                <li key={l.url}>
                  <a href={l.url} target="_blank" rel="noopener noreferrer">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        {shareToken ? (
          <SharedQueuePage token={shareToken} />
        ) : view === "methodology" ? (
          <Methodology onBack={() => setView("river")} onTour={startTour} />
        ) : view === "sources" ? (
          <>
            <SourceDirectory />
            <SuggestSource />
            <SourceHealth onBack={() => setView("river")} />
          </>
        ) : view === "activity" ? (
          <ActivityFeed onBack={() => setView("river")} />
        ) : view === "name" && nameSlug ? (
          <NamePage key={nameSlug} slug={nameSlug} followed={followedNames} onFollow={(n) => setFollowedNames((l) => toggleName(l, n))} onBack={() => goTo("river")} />
        ) : view === "review" ? (
          <ReviewInbox onBack={() => goTo("river")} />
        ) : view === "gallery" ? (
          <Gallery onBack={() => goTo("river")} />
        ) : view === "insights" ? (
          <Insights
            items={feed?.items ?? []}
            generatedAt={feed?.generatedAt}
            onQueue={(item) => {
              sendToMeme(item);
              setView("river");
            }}
            onBack={() => setView("river")}
          />
        ) : view === "saved" || view === "queue" ? (
          <SavedLibrary
            key={view}
            firstTab={view === "queue" ? "board" : "queue"}
            savedIds={savedIds}
            searchHistory={searchHistory}
            hiddenSources={mutedSources}
            readingOrder={readingOrder}
            readIds={readIds}
            onReadingOrder={setReadingOrder}
            onToggleRead={toggleSavedRead}
            onRemove={removeSavedId}
            onClear={() => setSavedIds([])}
            onImportBundle={(next) => {
              setSavedIds(next.savedIds);
              setSearchHistory(next.searchHistory);
              setSourcePrefs((prev) => ({ ...prev, muted: next.hiddenSources, followed: prev.followed.filter((n) => !next.hiddenSources.includes(n)) }));
            }}
            onBack={() => setView("river")}
          />
        ) : (
          <>
            {beforeSetup ? (
              <FeedSetupPanel
                setup={currentSetup}
                topics={TOPICS}
                outlets={sources}
                preview={orderedItems.filter((i) => !mutedSources.includes(i.sourceName)).slice(0, 3)}
                loading={loading || feedQuery !== query}
                onChange={applySetup}
                onDone={() => {
                  store(SETUP_KEY, JSON.stringify(currentSetup));
                  closeIntro();
                }}
                onSkip={() => {
                  applySetup(beforeSetup.setup);
                  setSourcePrefs(beforeSetup.prefs);
                  closeIntro();
                }}
              />
            ) : (
              showOnboarding && <Onboarding onSetup={openSetup} onTour={startTour} onDismiss={closeIntro} />
            )}
            <section className={`controls ${filtersOpen ? "is-open" : ""}`} aria-label="Feed controls">
              <button type="button" className="btn btn--ghost filters-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
                <Icon name="sliders" size={16} /> Filters and sorting{filtersOn > 0 ? ` (${filtersOn} on)` : ""}
              </button>
              {alertBanner && (
                <div className="banner banner--alert" role="status">
                  <strong>Saved search alert — {alertBanner.search.name} ({alertBanner.search.alerts.frequency}):</strong> {alertBanner.preview.summary}
                  <ul className="saved-search-alert-list">
                    {alertBanner.preview.topMatches.map((m) => (
                      <li key={m.clusterId}>
                        <a href={m.url} target="_blank" rel="noopener noreferrer">
                          {m.headline}
                        </a>{" "}
                        <small>({m.sourceName})</small>
                      </li>
                    ))}
                  </ul>
                  <div className="card__actions">
                    <button type="button" className="btn btn--ghost" onClick={() => { applySavedSearch(alertBanner.search); setAlertBanner(null); }}>
                      Apply view
                    </button>
                    <button type="button" className="btn btn--ghost" onClick={() => setAlertBanner(null)}>
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
              {deletedSearch && (
                <div className="banner" role="status">
                  Deleted saved view “{deletedSearch.search.name}”.{" "}
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => {
                      setSavedSearches((prev) => restoreSavedSearch(deletedSearch, prev));
                      setDeletedSearch(null);
                    }}
                  >
                    Undo delete
                  </button>
                  <button type="button" className="btn btn--ghost" onClick={() => setDeletedSearch(null)}>
                    Dismiss
                  </button>
                </div>
              )}
              <div className="beat-row" role="group" aria-label="Beat presets">
                <span className="density-row__label">Beats:</span>
                {BEATS.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className={`beat-btn ${beatId === b.id ? "is-active" : ""}`}
                    aria-pressed={beatId === b.id}
                    title={b.description}
                    onClick={() => applyBeat(b)}
                  >
                    {b.label}
                  </button>
                ))}
                <span className={`beat-status ${activeBeat ? "" : "beat-status--custom"}`} aria-live="polite">
                  {activeBeat ? `Beat: ${activeBeat.label}` : "Custom"}
                </span>
              </div>
              <form
                className="filter-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  setQ(qInput);
                  rememberSearch(qInput);
                  markCustom();
                }}
              >
                <label className="field field--grow">
                  <span>Search headlines</span>
                  <input
                    type="search"
                    value={qInput}
                    onChange={(e) => {
                      setQInput(e.target.value);
                      markCustom();
                    }}
                    placeholder="e.g. cat, source:bbc-news, spectrum:left"
                  />
                </label>
                <label className="field">
                  <span>Ranking preset</span>
                  <select
                    value={openedView ? `view:${openedView.id}` : preset}
                    onChange={(e) => {
                      const view = savedSearches.find((s) => `view:${s.id}` === e.target.value);
                      if (view) applySavedSearch(view);
                      else choosePreset(e.target.value);
                    }}
                  >
                    {PRESETS.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.label}
                      </option>
                    ))}
                    {savedSearches.length > 0 && (
                      <optgroup label="Your saved views">
                        {savedSearches.map((s) => (
                          <option value={`view:${s.id}`} key={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
                <label className="field">
                  <span>Topic</span>
                  <select
                    value={topic}
                    onChange={(e) => {
                      setTopic(e.target.value);
                      markCustom();
                    }}
                  >
                    <option value="">All topics</option>
                    {topic.includes(",") && <option value={topic}>{topic.split(",").join(", ")}</option>}
                    {TOPICS.map((t) => (
                      <option value={t} key={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="filter-bar__actions">
                  <button type="submit" className="btn btn--primary">
                    Search
                  </button>
                  <button type="button" className="btn btn--ghost" onClick={clearFilters} disabled={!hasFilters}>
                    Clear filters
                  </button>
                  <button type="button" className="btn btn--ghost" onClick={() => setRefreshTick((t) => t + 1)} aria-label="Refresh feed">
                    Refresh
                  </button>
                </div>
              </form>
              <p className="preset-desc">
                {chronological ? (
                  <>
                    <strong>Chronological purity mode:</strong> stories are ordered by publish time only; the {presetConfig.label} ranking is bypassed.
                  </>
                ) : (
                  <>
                    <strong>{presetConfig.label}:</strong> {presetConfig.description}{" "}
                    {customRanking
                      ? "With changed weights."
                      : legacyProfile && legacyWeights
                        ? ` Previous ranking profile (${PREVIOUS_RANKING_PROFILE.version}) active — `
                        : ""}
                    {!customRanking && legacyProfile && legacyWeights && (
                      <button type="button" className="link-btn" onClick={() => setLegacyProfile(false)}>
                        restore current defaults
                      </button>
                    )}
                  </>
                )}
              </p>
              {!rankingBannerDismissed && !showOnboarding && (
                <div className="banner banner--ranking" role="status">
                  <strong>
                    Ranking defaults updated ({RANKING_CHANGELOG[0].version}, {RANKING_CHANGELOG[0].date}):
                  </strong>{" "}
                  {RANKING_CHANGELOG[0].summary}{" "}
                  <div className="card__actions">
                    {legacyProfile ? (
                      <button type="button" className="btn btn--ghost" onClick={() => setLegacyProfile(false)}>
                        Use current profile ({RANKING_CHANGELOG[0].version})
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--ghost"
                        onClick={() => {
                          setLegacyProfile(true);
                          setSliders(null);
                        }}
                      >
                        Restore previous profile ({PREVIOUS_RANKING_PROFILE.version})
                      </button>
                    )}
                    <button type="button" className="btn btn--ghost" onClick={openRankingChangelog}>
                      View changelog
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        setRankingBannerDismissed(true);
                        store("biaslens_ranking_changelog_seen_v1", "1");
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
              <details className="more-filters" id="more-filters">
                <summary>More filters and settings{extraFilters > 0 && ` (${extraFilters} on)`}</summary>
                <div className="filter-bar">
                <label className="field">
                  <span>Sort results</span>
                  <select value={sort} onChange={(e) => setSort(e.target.value)} title="Search result ordering">
                    <option value="">Default (preset ranking)</option>
                    <option value="relevance">Relevance</option>
                    <option value="recency">Recency</option>
                    <option value="spread">Spectrum spread</option>
                  </select>
                </label>
                <label className="field">
                  <span>Group by</span>
                  <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupByMode)}>
                    <option value="none">None (ranked list)</option>
                    <option value="time">Time</option>
                    <option value="cluster">Cluster</option>
                    <option value="source">Source</option>
                    <option value="topic">Topic</option>
                  </select>
                </label>
                <label className="field">
                  <span>Source</span>
                  <select
                    value={sourceId}
                    onChange={(e) => {
                      setSourceId(e.target.value);
                      markCustom();
                    }}
                  >
                    <option value="">All sources</option>
                    {sourceId.includes(",") && <option value={sourceId}>Beat: multiple outlets ({sourceId.split(",").length})</option>}
                    {sources.map((s) => (
                      <option value={s.id} key={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Min meme potential: {minMeme}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={minMeme}
                    onChange={(e) => {
                      setMinMeme(Number(e.target.value));
                      markCustom();
                    }}
                  />
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={hideRisky}
                    onChange={(e) => {
                      setHideRisky(e.target.checked);
                      markCustom();
                    }}
                  />
                  <span>Hide review-risk stories (risk ≥ 60)</span>
                </label>
                <label className="checkbox">
                  <input type="checkbox" checked={savedOnly} onChange={(e) => setSavedOnly(e.target.checked)} />
                  <span>Saved only ({savedIds.length})</span>
                </label>
                <label className="checkbox" title="Strict recency order; preset ranking is bypassed">
                  <input type="checkbox" checked={chronological} onChange={(e) => setChronological(e.target.checked)} />
                  <span>Chronological (no ranking)</span>
                </label>
                </div>
              <div className="saved-searches" role="group" aria-label="Saved views">
                <div className="saved-searches__row">
                  <span className="density-row__label">Saved views:</span>
                  {savedSearches.length === 0 && <span className="panel__meta">None yet — set filters and save the view.</span>}
                  {savedSearches.map((s) => (
                    <span key={s.id} className={`saved-search-chip ${alertPreviewId === s.id ? "is-open" : ""}`}>
                      <button type="button" className="btn btn--ghost" onClick={() => applySavedSearch(s)} title={describeSavedSearch(s)}>
                        {s.name} {s.alerts.enabled ? `· alert ${s.alerts.frequency}` : ""}
                      </button>
                      <button type="button" className="btn btn--ghost" onClick={() => setAlertPreviewId(alertPreviewId === s.id ? null : s.id)} aria-label={`Alert preview for ${s.name}`}>
                        Alert
                      </button>
                      <button type="button" className="btn btn--ghost" onClick={() => deleteSavedSearch(s.id)} aria-label={`Delete saved view ${s.name}`}>
                        <Icon name="trash" size={14} /> Delete
                      </button>
                    </span>
                  ))}
                  {savingSearchName === null ? (
                    <button type="button" className="btn btn--ghost" onClick={() => setSavingSearchName("")}>
                      <Icon name="plus" size={14} /> Save current view
                    </button>
                  ) : (
                    <span className="saved-search-save">
                      <input
                        type="text"
                        value={savingSearchName}
                        onChange={(e) => setSavingSearchName(e.target.value)}
                        placeholder="View name (e.g. UK politics)"
                        aria-label="Saved view name"
                        maxLength={60}
                      />
                      <button type="button" className="btn btn--primary" onClick={saveCurrentSearch} disabled={!savingSearchName.trim()}>
                        Save
                      </button>
                      <button type="button" className="btn btn--ghost" onClick={() => setSavingSearchName(null)}>
                        Cancel
                      </button>
                    </span>
                  )}
                </div>
                {savedSearches.map((s) => {
                  if (alertPreviewId !== s.id) return null;
                  const preview = savedSearchAlertPreview(s, feed?.items ?? []);
                  return (
                    <div className="saved-search-preview" key={`preview-${s.id}`} role="region" aria-label={`Alert preview for ${s.name}`}>
                      <p className="panel__meta">
                        <strong>{s.name}</strong> · filters: {describeSavedSearch(s)}
                      </p>
                      <p>
                        {preview.summary} Alerts are off by default and stay in this browser (no email/tracking). Alerts appear as a batched in-app reminder when you open BiasLens.
                      </p>
                      {preview.topMatches.length > 0 && (
                        <ul className="saved-search-alert-list">
                          {preview.topMatches.map((m) => (
                            <li key={m.clusterId}>{m.headline} <small>({m.sourceName})</small></li>
                          ))}
                        </ul>
                      )}
                      <div className="card__actions">
                        <label className="field">
                          <span>Alert frequency</span>
                          <select
                            value={s.alerts.frequency}
                            onChange={(e) => {
                              const frequency = e.target.value as AlertFrequency;
                              setSavedSearches((prev) => prev.map((x) => (x.id === s.id ? setSavedSearchAlert(x, x.alerts.enabled, frequency) : x)));
                            }}
                          >
                            {ALERT_FREQUENCIES.map((f) => (
                              <option key={f} value={f}>{f === "daily" ? "Daily" : "Weekly"}</option>
                            ))}
                          </select>
                        </label>
                        {s.alerts.enabled ? (
                          <button
                            type="button"
                            className="btn btn--ghost"
                            onClick={() => setSavedSearches((prev) => prev.map((x) => (x.id === s.id ? setSavedSearchAlert(x, false) : x)))}
                          >
                            <Icon name="close" size={14} /> Turn alert off
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn--primary"
                            onClick={() => setSavedSearches((prev) => prev.map((x) => (x.id === s.id ? setSavedSearchAlert(x, true) : x)))}
                          >
                            <Icon name="check" size={14} /> Enable {s.alerts.frequency} alert
                          </button>
                        )}
                        <button type="button" className="btn btn--ghost" onClick={() => setAlertPreviewId(null)}>
                          Close preview
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="panel__note">
                Search syntax: <code>source:bbc-news</code> · <code>before:2026-12-28</code> · <code>after:2026-12-28</code> · <code>spectrum:left|centre|right</code>. Search history stays in this browser only (no analytics/tracking).
              </p>
              {searchHistory.length > 0 && (
                <div className="history-row" role="group" aria-label="Recent searches">
                  <span className="density-row__label">Recent searches:</span>
                  {searchHistory.map((term) => (
                    <button
                      key={term}
                      type="button"
                      className="btn btn--ghost history-chip"
                      onClick={() => {
                        setQInput(term);
                        setQ(term);
                        rememberSearch(term);
                        markCustom();
                      }}
                    >
                      {term}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={clearSearchHistory}
                  >
                    Clear history
                  </button>
                </div>
              )}
              <div className="density-row">
                <span className="density-row__label">River density:</span>
                <div className="density-toggle" role="group" aria-label="River density">
                  {DENSITY_MODES.map((m) => (
                    <button key={m} type="button" className={`seg-btn ${density === m ? "is-active" : ""}`} aria-pressed={density === m} onClick={() => setDensity(m)}>
                      {m === "deep-read" ? "Deep read" : m === "scan" ? "Scan" : "Standard"}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn btn--ghost" onClick={toggleLive} aria-pressed={livePaused}>
                  {livePaused ? "Resume live updates" : "Pause live updates"}
                </button>
                <button type="button" className="btn btn--ghost" onClick={openSetup}>
                  Set up my feed
                </button>
                <button type="button" className="btn btn--ghost" aria-pressed={followedOnly} disabled={!followedOnly && following === 0} onClick={() => setFollowedOnly((v) => !v)}>
                  Followed only ({following})
                </button>
                {followedNames.length > 0 && (
                  <details className="muted-sources">
                    <summary>Followed names ({followedNames.length})</summary>
                    <ul className="name-links">
                      {followedNames.map((n) => (
                        <li key={n.slug}>
                          <a href={`#name=${encodeURIComponent(n.slug)}`}>{n.name}</a>{" "}
                          <button type="button" className="link-btn" onClick={() => setFollowedNames((l) => toggleName(l, n))} aria-label={`Stop following ${n.name}`}>
                            Stop following
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {mutedSources.length > 0 && (
                  <details className="muted-sources">
                    <summary>Muted sources ({mutedSources.length})</summary>
                    <ul>
                      {mutedSources.map((name) => (
                        <li key={name}>
                          {name}{" "}
                          <button type="button" className="btn btn--ghost" aria-label={`Unmute ${name}`} onClick={() => muteSource(name)}>
                            Unmute
                          </button>
                        </li>
                      ))}
                    </ul>
                    <button type="button" className="btn btn--ghost" onClick={unmuteAll}>
                      Unmute all
                    </button>
                  </details>
                )}
              </div>
              <OutletTrust outlets={sources} trust={sourcePrefs.trust} onTrust={sourcePrefsApi.onTrust} onMethodology={() => goTo("methodology")} />
              <details className="tuner" id="ranking-tuner">
                <summary>Tune ranking weights (advanced)</summary>
                <RankingTuner
                  preset={preset}
                  presetWeights={presetWeights}
                  applied={sliderState}
                  weights={customWeights ?? presetWeights}
                  custom={customRanking}
                  current={feed?.items ?? []}
                  trust={sourcePrefs.trust}
                  buildQuery={(weights) => buildFeedQuery({ preset, q, topic: topic || undefined, sourceId: sourceId || undefined, minMeme, hideRisky, weights })}
                  onApply={(next) => {
                    setSliders(next);
                    setWeightOverride(null);
                    leaveSharedRanking();
                    markCustom();
                  }}
                  onReset={() => {
                    setSliders(null);
                    setWeightOverride(null);
                    leaveSharedRanking();
                    markCustom();
                  }}
                />
                <details className="ranking-changelog" id="ranking-changelog">
                  <summary>Ranking changelog ({RANKING_CHANGELOG.length} entr{RANKING_CHANGELOG.length === 1 ? "y" : "ies"})</summary>
                  {RANKING_CHANGELOG.map((entry) => (
                    <div className="ranking-changelog__entry" key={entry.version}>
                      <p>
                        <strong>
                          {entry.version} · {entry.date}:
                        </strong>{" "}
                        {entry.title}. {entry.summary}
                      </p>
                      <ul>
                        {entry.changes.map((ch, i) => (
                          <li key={`${ch.preset}-${ch.field}-${i}`}>
                            <code>{ch.preset}</code> {ch.field}: {ch.before} &rarr; {ch.after}
                          </li>
                        ))}
                      </ul>
                      <div className="card__actions">
                        <button
                          type="button"
                          className="btn btn--ghost"
                          onClick={() => {
                            setLegacyProfile(true);
                            setSliders(null);
                          }}
                          disabled={legacyProfile && !sliders}
                        >
                          Restore previous profile ({PREVIOUS_RANKING_PROFILE.version})
                        </button>
                        <button type="button" className="btn btn--ghost" onClick={() => setLegacyProfile(false)} disabled={!legacyProfile}>
                          Use current profile ({entry.version})
                        </button>
                      </div>
                    </div>
                  ))}
                </details>
              </details>
                  <p className="kbd-hint">
                    {shortcutsOn && (
                      <>
                        Keyboard: <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>o</kbd> open source · {memes && (
                          <>
                            <kbd>s</kbd> send to meme queue ·{" "}
                          </>
                        )}<kbd>m</kbd> compare coverage · <kbd>Esc</kbd> close panels{" "}
                      </>
                    )}
                    <button type="button" className="btn btn--ghost" onClick={() => setShortcutsOn(!shortcutsOn)}>
                      {shortcutsOn ? "Turn off keyboard shortcuts" : "Turn on keyboard shortcuts"}
                    </button>
                  </p>
              </details>
            </section>

            {briefItem && <BriefDrawer item={briefItem} onClose={() => setBriefItem(null)} />}
            {sharedMissing && (
              <div className="banner" role="status">
                The shared story is no longer available.{" "}
                <button type="button" className="btn btn--ghost" onClick={() => setSharedMissing(false)}>
                  Dismiss
                </button>
              </div>
            )}
            {sharedError && (
              <Failure what="The story" error={sharedError.error} onRetry={() => openStory(sharedError.id)}>
                <button type="button" className="btn btn--ghost" onClick={() => setSharedError(null)}>
                  Dismiss
                </button>
              </Failure>
            )}
            <div ref={sharedRef} className="shared-anchor">{sharedLoading && <CompareSkeleton />}{compareItem && (
                <ClusterCompare
                  item={compareItem}
                  onClose={() => {
                    setTour(false);
                    setCompareItem(null);
                  }}
                  tour={tour}
                  offerTour={!tourSeen}
                  onTour={(open) => {
                    setTour(open);
                    setTourSeen(true);
                    store(TOUR_KEY, "seen");
                  }}
                />
              )}</div>

            {catchUp && (
              <div className="banner banner--update" role="status">
                <strong>Catch-up digest:</strong> {catchUp.changed} new or updated {catchUp.changed === 1 ? "story" : "stories"} arrived while live updates were paused.
                <ul className="digest-list">
                  {catchUp.items.map((it) => (
                    <li key={it.clusterId}>
                      <strong>{it.sourceName}</strong>: {it.headline}
                    </li>
                  ))}
                </ul>
                <div className="card__actions">
                  <button type="button" className="btn btn--primary" onClick={applyCatchUp}>
                    Apply {catchUp.changed} updates
                  </button>
                  <button type="button" className="btn btn--ghost" onClick={dismissPending}>
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            {pendingFeed && !catchUp && pendingDiff && pendingDiff.totalChanged > 0 && (
              <div className="banner banner--update" role="status" aria-live="polite">
                <strong>{pendingDiff.totalChanged}</strong> new or updated {(pendingDiff.totalChanged === 1 ? "story" : "stories")} available — your scroll position has not moved.
                <div className="card__actions">
                  <button type="button" className="btn btn--primary" onClick={applyPending}>
                    Update feed
                  </button>
                  <button type="button" className="btn btn--ghost" onClick={dismissPending}>
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            {livePaused && (
              <div className="banner banner--paused" role="status">
                <strong>Live updates paused.</strong> Showing snapshot from {feed ? formatClock(feed.generatedAt) : "—"}
                {pendingFeed ? " — new stories are buffered for the catch-up digest." : "."}
              </div>
            )}

            {loading && !feed && (
              <RiverSkeleton />
            )}

            {error && (
              <Failure what="The latest headlines" error={error} onRetry={() => setRefreshTick((t) => t + 1)}>
                {hasFilters && (
                  <button type="button" className="btn btn--ghost" onClick={clearFilters}>
                    Clear filters
                  </button>
                )}
              </Failure>
            )}
            {error && feed && <p role="status">Showing headlines from {formatClock(feed.generatedAt)}. They may not match your filters.</p>}

            {feed && (
              <>
                <div className="river-meta">
                  {view === "clusters" && (
                    <p>
                      <strong>Clusters:</strong> only stories covered by several outlets ({visibleItems.length}).
                    </p>
                  )}
                  <p>
                    Showing <strong>{feed.items.length}</strong> ranked {feed.items.length === 1 ? "story" : "stories"} for <strong>{presetConfig.label}</strong> · updated {formatClock(feed.generatedAt)} ·{" "}
                    {feed.excludedCount} excluded by risk/policy · {rankedItems === feed.items ? "personalisation off" : "your outlet trust is on"}
                    {feed.experiment && " · we are trying out a new order, shown at some hours and not others"}
                  </p>
                  <p className="swipe-hint">{memes ? "Swipe a story right to save it, or left to send it to the meme queue. The buttons do the same." : "Swipe a story right to save it. The button does the same."}</p>
                </div>
                {bubble && visibleItems.length > 0 && (
                  <div className="banner banner--bubble" role="status">
                    <strong>Echo-chamber check:</strong> {bubble.message}{" "}
                    <div className="card__actions">
                      <button type="button" className="btn btn--ghost" onClick={() => setPreset("deep-dive")}>
                        Try Deep dive
                      </button>
                      {sourceId && (
                        <button type="button" className="btn btn--ghost" onClick={() => setSourceId("")}>
                          Clear source filter
                        </button>
                      )}
                      {mutedSources.length > 0 && (
                        <button type="button" className="btn btn--ghost" onClick={unmuteAll}>
                          Unmute all sources
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {visibleItems.length === 0 ? (
                  <div className="state state--empty">
                    <h2>No stories match these filters</h2>
                    <p>
                      {view === "clusters" && feed.items.length > 0 && !savedOnly && !followedOnly
                        ? "None of the loaded stories are covered by several outlets."
                        : feed.items.length > 0 && (savedOnly || followedOnly)
                        ? "No loaded stories match your Saved only or Followed only filter."
                        : hasFilters
                          ? "Try a broader search, another preset, or clear the filters."
                          : "No active stories are available right now. Fresh headlines appear after the next ingestion run."}
                    </p>
                    {feed.recovery && feed.recovery.suggestions.length > 0 && (
                      <div className="recovery-box" role="region" aria-label="Suggested searches">
                        <p className="panel__meta">
                          {hasFilters
                            ? feed.recovery.fallbackRecent
                              ? "No close matches — try one of these recent stories:"
                              : "Did you mean one of these?"
                            : "Recent stories:"}
                        </p>
                        <div className="recovery-box__actions">
                          {feed.recovery.suggestions.map((s) => (
                            <button
                              key={s.storyId}
                              type="button"
                              className="btn btn--ghost"
                              onClick={() => {
                                const word = s.headline.split(/\s+/)[0]?.replace(/[^A-Za-z0-9]/g, "") ?? "";
                                if (word.length >= 2) {
                                  setQInput(word);
                                  setQ(word);
                                  rememberSearch(word);
                                  markCustom();
                                }
                              }}
                            >
                              {s.headline}{" "}
                              <small>
                                ({s.sourceName})
                              </small>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="card__actions">
                      {feed.items.length > 0 && (savedOnly || followedOnly) && (
                        <button
                          type="button"
                          className="btn btn--primary"
                          onClick={() => {
                            setSavedOnly(false);
                            setFollowedOnly(false);
                          }}
                        >
                          Reset saved/followed filters
                        </button>
                      )}
                      {hasFilters ? (
                        <button type="button" className="btn btn--primary" onClick={clearFilters}>
                          Clear filters
                        </button>
                      ) : feed.items.length === 0 ? (
                        <button type="button" className="btn btn--primary" onClick={() => setRefreshTick((t) => t + 1)}>
                          Refresh
                        </button>
                      ) : null}
                      <button type="button" className="btn btn--ghost" onClick={() => setView("methodology")}>
                        How scores work
                      </button>
                    </div>
                  </div>
                ) : (
                  <section ref={riverRef} className={`river river--${density} ${groupBy !== "none" ? "river--grouped" : ""}`} aria-label="Ranked headline river" id="headlines" tabIndex={-1}>
                    {groups
                      ? groups.map((group) => (
                          <section className="river-group" key={group.key} aria-labelledby={`river-group-${group.key}`}>
                            <h3 className="group-heading" id={`river-group-${group.key}`}>
                              {group.label} <span className="group-count">{group.items.length}</span>
                            </h3>
                            {group.items.map(renderCard)}
                          </section>
                        ))
                      : orderedItems.map(renderCard)}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </main>

      {!shareToken && (
        <nav className="thumb-bar" aria-label="Quick navigation">
          {(
            [
              ["river", "pulse", "River"],
              ["clusters", "cluster", "Clusters"],
              ["queue", "meme", "Meme queue"],
              ["saved", "bookmark", "Saved"],
            ] as const
          ).map(([id, icon, label]) => (
            <button key={id} type="button" className={view === id ? "is-active" : ""} onClick={() => goTo(id)} aria-current={view === id ? "page" : undefined}>
              <Icon name={icon} size={18} /> {label}
            </button>
          ))}
          <button type="button" onClick={() => setSearchOpen(true)}>
            <Icon name="search" size={18} /> Search
          </button>
        </nav>
      )}

      <footer className="site-footer">
        <AttributionLegend compact />
        <p>
          BiasLens v1 · metadata-only headlines + links · scores are explainable estimates, not verdicts ·{" "}
          <button type="button" className="link-btn" onClick={() => setView("methodology")}>
            Methodology
          </button>{" "}
          ·{" "}
          <a href="/api/v1/openapi.json" target="_blank" rel="noopener noreferrer">
            API/OpenAPI
          </a>{" "}
          · <a href="/api/v1/quickstart" target="_blank" rel="noopener noreferrer">Agent quickstart</a> · <a href="/accessibility.html">Accessibility</a> · <a href="https://github.com/Hum2a/BiasLens/blob/master/docs/legal/PRIVACY_NOTICE.md">Privacy</a> ·{" "}
          <button type="button" className="link-btn" onClick={() => goTo("review")}>
            Reviewers
          </button>
        </p>
      </footer>
    </TasksProvider>
    </SourcePrefsContext.Provider>
  );
}
