import { useCallback, useEffect, useMemo, useState } from "react";
import { PRESETS as SHARED_PRESETS } from "@biaslens/shared";
import {
  PRESETS,
  SLIDER_FACTORS,
  buildFeedQuery,
  formatClock,
  localeDirection,
  nextFocusIndex,
  sliderDefaults,
  slidersToWeights,
  type FeedItem,
  type FeedResponse,
  type HealthResponse,
} from "./lib";
import { BriefDrawer, ClusterCompare, Methodology, Onboarding, RiverCard, SourceHealth } from "./components";

const TOPICS = ["politics", "world", "business", "tech", "science", "sport", "culture", "weird", "general"];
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

export default function App() {
  const [view, setView] = useState<"river" | "methodology" | "sources">("river");
  const [theme, setTheme] = useState<Theme>(() => {
    const t = readStored(THEME_KEY);
    return t === "light" || t === "dark" ? t : "auto";
  });
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => readStored(ONBOARD_KEY) !== "1");

  const [preset, setPreset] = useState("balanced");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [topic, setTopic] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [minMeme, setMinMeme] = useState(0);
  const [hideRisky, setHideRisky] = useState(false);
  const [sliders, setSliders] = useState<Record<string, number> | null>(null);

  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [sources, setSources] = useState<{ id: string; name: string }[]>([]);

  const [compareItem, setCompareItem] = useState<FeedItem | null>(null);
  const [briefItem, setBriefItem] = useState<FeedItem | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    store(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    const lang = typeof navigator !== "undefined" && navigator.language ? navigator.language : "en";
    document.documentElement.lang = lang;
    document.documentElement.dir = localeDirection(lang);
  }, []);

  // Keyboard-first river navigation (PRJ-5941): j/k move, o open, s send to meme, m compare, Esc close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const items = feed?.items ?? [];
      const key = e.key.toLowerCase();
      if (key === "escape") {
        setCompareItem(null);
        setBriefItem(null);
        return;
      }
      if (items.length === 0) return;
      const current = Math.min(Math.max(focusedIndex, 0), items.length - 1);
      if (key === "j") {
        e.preventDefault();
        setFocusedIndex(nextFocusIndex(current, 1, items.length));
      } else if (key === "k") {
        e.preventDefault();
        setFocusedIndex(nextFocusIndex(current, -1, items.length));
      } else if (key === "o") {
        e.preventDefault();
        window.open(items[current].url, "_blank", "noopener,noreferrer");
      } else if (key === "s") {
        e.preventDefault();
        setBriefItem(items[current]);
      } else if (key === "m") {
        e.preventDefault();
        const it = items[current];
        if (it.otherHeadlines.length > 0 || it.memberCount > 1) setCompareItem(it);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [feed, focusedIndex]);

  useEffect(() => {
    const cards = document.querySelectorAll("[data-river-card]");
    cards[focusedIndex]?.scrollIntoView({ block: "nearest" });
  }, [focusedIndex]);

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const presetConfig = PRESETS.find((p) => p.id === preset) ?? PRESETS[0];
  const presetWeights = (SHARED_PRESETS[preset as keyof typeof SHARED_PRESETS]?.weights ?? {}) as Record<string, number>;
  const sliderState = sliders ?? sliderDefaults(presetWeights);
  const customWeights = sliders ? slidersToWeights(presetWeights, sliders) : null;

  const query = useMemo(
    () => buildFeedQuery({ preset, q, topic: topic || undefined, sourceId: sourceId || undefined, minMeme, hideRisky, weights: customWeights }),
    [preset, q, topic, sourceId, minMeme, hideRisky, customWeights],
  );

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    if (!feed) setLoading(true);
    setError(null);
    fetch(`/api/v1/feed?${query}`, { signal: controller.signal })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.detail ?? j.title ?? `Request failed (${r.status})`);
        return j as FeedResponse;
      })
      .then((j) => {
        if (cancelled) return;
        setFeed(j);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled || (e as Error).name === "AbortError") return;
        setError((e as Error).message);
        setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [query, refreshTick]);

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
        if (!cancelled && j?.publishers) setSources(j.publishers.map((p: { id: string; name: string }) => ({ id: p.id, name: p.name })));
      })
      .catch(() => {});
    const timer = setInterval(loadHealth, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const clearFilters = useCallback(() => {
    setQInput("");
    setQ("");
    setTopic("");
    setSourceId("");
    setMinMeme(0);
    setHideRisky(false);
    setSliders(null);
  }, []);

  const hasFilters = Boolean(q || topic || sourceId || minMeme > 0 || hideRisky || sliders);
  const stale = Boolean(health?.freshness.stale) || healthError;
  const disabled = Boolean(health?.killSwitches && !health.killSwitches.mcpWritesEnabled);

  return (
    <>
      <a className="skip-link" href="#river">
        Skip to headlines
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
          <nav className="site-nav" aria-label="Primary">
            <button type="button" className={`nav-btn ${view === "river" ? "is-active" : ""}`} onClick={() => setView("river")} aria-current={view === "river" ? "page" : undefined}>
              Headline river
            </button>
            <button type="button" className={`nav-btn ${view === "methodology" ? "is-active" : ""}`} onClick={() => setView("methodology")} aria-current={view === "methodology" ? "page" : undefined}>
              Methodology
            </button>
            <button type="button" className={`nav-btn ${view === "sources" ? "is-active" : ""}`} onClick={() => setView("sources")} aria-current={view === "sources" ? "page" : undefined}>
              Source health
            </button>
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
          <strong>Data may be stale.</strong>{" "}
          {healthError
            ? "Health check failed — the API may be unreachable or degraded."
            : health?.freshness.latestFetchedAt
              ? `Latest ingested story fetched ${formatClock(health.freshness.latestFetchedAt)} (${health.freshness.lagMinutes ?? "?"} min ago; target ${health.freshness.targetMinutes} min). Showing last known data honestly.`
              : "No fetched timestamp yet; showing last known data."}{" "}
          <button type="button" className="btn btn--ghost" onClick={() => setRefreshTick((t) => t + 1)}>
            Retry
          </button>
        </div>
      )}
      {disabled && (
        <div className="banner banner--warn" role="status">
          Agent writes are currently paused by the operator kill switch. Reading and browsing still work.
        </div>
      )}

      <main className="layout" id="river">
        {view === "methodology" ? (
          <Methodology onBack={() => setView("river")} />
        ) : view === "sources" ? (
          <SourceHealth onBack={() => setView("river")} />
        ) : (
          <>
            {showOnboarding && (
              <Onboarding
                onDismiss={() => {
                  setShowOnboarding(false);
                  store(ONBOARD_KEY, "1");
                }}
              />
            )}
            <section className="controls" aria-label="Feed controls">
              <form
                className="filter-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  setQ(qInput);
                }}
              >
                <label className="field field--grow">
                  <span>Search headlines</span>
                  <input type="search" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="e.g. cat, budget, cricket" />
                </label>
                <label className="field">
                  <span>Ranking preset</span>
                  <select
                    value={preset}
                    onChange={(e) => {
                      setPreset(e.target.value);
                      setSliders(null);
                    }}
                  >
                    {PRESETS.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Topic</span>
                  <select value={topic} onChange={(e) => setTopic(e.target.value)}>
                    <option value="">All topics</option>
                    {TOPICS.map((t) => (
                      <option value={t} key={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Source</span>
                  <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                    <option value="">All sources</option>
                    {sources.map((s) => (
                      <option value={s.id} key={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Min meme potential: {minMeme}</span>
                  <input type="range" min={0} max={100} step={5} value={minMeme} onChange={(e) => setMinMeme(Number(e.target.value))} />
                </label>
                <label className="checkbox">
                  <input type="checkbox" checked={hideRisky} onChange={(e) => setHideRisky(e.target.checked)} />
                  <span>Hide review-risk stories (risk ≥ 60)</span>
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
                <strong>{presetConfig.label}:</strong> {presetConfig.description} {customWeights ? " Custom weights active." : ""}
              </p>
              <details className="tuner">
                <summary>Tune ranking weights (advanced)</summary>
                <div className="tuner__grid">
                  {SLIDER_FACTORS.map((f) => (
                    <label className="field" key={f.id}>
                      <span>
                        {f.label}: {sliderState[f.id]}%
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={sliderState[f.id] ?? 0}
                        onChange={(e) => setSliders({ ...sliderState, [f.id]: Number(e.target.value) })}
                      />
                    </label>
                  ))}
                </div>
                <p className="panel__note">Sliders override the preset factors and are normalised; safe presets keep a minimum risk weight. Custom weights are non-personalised and shown in every explanation.</p>
                <button type="button" className="btn btn--ghost" onClick={() => setSliders(null)} disabled={!sliders}>
                  Reset to preset weights
                </button>
              </details>
            </section>

            {briefItem && <BriefDrawer item={briefItem} onClose={() => setBriefItem(null)} />}
            {compareItem && <ClusterCompare item={compareItem} onClose={() => setCompareItem(null)} />}

            {loading && !feed && (
              <section className="river" aria-label="Loading headlines" aria-busy="true">
                {[0, 1, 2, 3].map((i) => (
                  <div className="card skeleton-card" key={i}>
                    <div className="skeleton skeleton--line skeleton--short" />
                    <div className="skeleton skeleton--title" />
                    <div className="skeleton skeleton--line" />
                    <div className="skeleton skeleton--line skeleton--short" />
                    <div className="skeleton skeleton--bar" />
                  </div>
                ))}
              </section>
            )}

            {error && (
              <div className="state state--error" role="alert">
                <h2>Could not load the river</h2>
                <p>{error}</p>
                <div className="card__actions">
                  <button type="button" className="btn btn--primary" onClick={() => setRefreshTick((t) => t + 1)}>
                    Try again
                  </button>
                  {hasFilters && (
                    <button type="button" className="btn btn--ghost" onClick={clearFilters}>
                      Clear filters
                    </button>
                  )}
                </div>
              </div>
            )}

            {feed && !error && (
              <>
                <div className="river-meta">
                  <p>
                    Showing <strong>{feed.items.length}</strong> ranked {feed.items.length === 1 ? "story" : "stories"} for <strong>{presetConfig.label}</strong> · updated {formatClock(feed.generatedAt)} ·{" "}
                    {feed.excludedCount} excluded by risk/policy · personalisation off
                  </p>
                  <p className="kbd-hint">
                    Keyboard: <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>o</kbd> open source · <kbd>s</kbd> send to meme queue · <kbd>m</kbd> compare coverage · <kbd>Esc</kbd> close panels
                  </p>
                </div>
                {feed.items.length === 0 ? (
                  <div className="state state--empty">
                    <h2>No stories match these filters</h2>
                    <p>
                      {hasFilters ? "Try a broader search, another preset, or clear the filters." : "No active stories are available right now. Fresh headlines appear after the next ingestion run."}
                    </p>
                    <div className="card__actions">
                      {hasFilters ? (
                        <button type="button" className="btn btn--primary" onClick={clearFilters}>
                          Clear filters
                        </button>
                      ) : (
                        <button type="button" className="btn btn--primary" onClick={() => setRefreshTick((t) => t + 1)}>
                          Refresh
                        </button>
                      )}
                      <button type="button" className="btn btn--ghost" onClick={() => setView("methodology")}>
                        How scores work
                      </button>
                    </div>
                  </div>
                ) : (
                  <section className="river" aria-label="Ranked headline river">
                    {feed.items.map((item, idx) => (
                      <RiverCard
                        key={item.clusterId}
                        item={item}
                        onCompare={setCompareItem}
                        onSendToMeme={setBriefItem}
                        activeBrief={briefItem?.storyId === item.storyId}
                        focused={Math.min(focusedIndex, feed.items.length - 1) === idx}
                      />
                    ))}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </main>

      <footer className="site-footer">
        <p>
          BiasLens v1 · metadata-only headlines + links · scores are explainable estimates, not verdicts ·{" "}
          <button type="button" className="link-btn" onClick={() => setView("methodology")}>
            Methodology
          </button>{" "}
          ·{" "}
          <a href="/api/v1/openapi.json" target="_blank" rel="noopener noreferrer">
            API/OpenAPI
          </a>{" "}
          · <a href="/api/v1/quickstart" target="_blank" rel="noopener noreferrer">Agent quickstart</a>
        </p>
      </footer>
    </>
  );
}
