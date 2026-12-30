import { useEffect, useMemo, useRef, useState } from "react";
import { biasToPercent } from "./lib";
import { MIN_SEARCH, groupHits, moveActive, type NameRow, type SearchHit, type StoryRow } from "./search";

const WAIT_MS = 200;

export function SearchPalette({
  outlets,
  topics,
  recent,
  onClearRecent,
  onPick,
  onClose,
}: {
  outlets: { id: string; name: string }[];
  topics: readonly string[];
  recent: string[];
  onClearRecent: () => void;
  onPick: (hit: SearchHit, term: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  /** The answer, and the search text it belongs to. */
  const [answer, setAnswer] = useState<{ term: string; rows: StoryRow[]; names: NameRow[]; failed: boolean; corrected?: string }>({ term: "", rows: [], names: [], failed: false });
  const [active, setActive] = useState(0);
  const [moved, setMoved] = useState(false);
  /** Enter was pressed before the stories arrived. */
  const [openWhenReady, setOpenWhenReady] = useState(false);

  const term = text.trim();
  const searching = term.length >= MIN_SEARCH && answer.term !== term;
  const groups = useMemo(() => groupHits(term, answer.term === term ? answer.rows : [], outlets, topics, answer.term === term ? answer.names : []), [term, answer, outlets, topics]);
  const hits = groups.flatMap((g) => g.hits);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    setActive(0);
    setMoved(false);
    setOpenWhenReady(false);
    if (term.length < MIN_SEARCH) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      const get = (path: string) => fetch(`/api/v1/${path}&q=${encodeURIComponent(term)}`, { signal: stop.signal }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
      // Stories still show when names could not be read.
      Promise.all([get("stories?limit=8"), get("names?limit=4").catch(() => ({ items: [] }))])
        .then(([body, names]: [{ items: StoryRow[]; correctedQuery?: string }, { items: NameRow[] }]) => setAnswer({ term, rows: body.items, names: names.items, failed: false, corrected: body.correctedQuery }))
        .catch(() => {
          if (!stop.signal.aborted) setAnswer({ term, rows: [], names: [], failed: true });
        });
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [term]);

  useEffect(() => {
    if (!openWhenReady || searching) return;
    setOpenWhenReady(false);
    if (hits[0]) onPick(hits[0], term);
  }, [openWhenReady, searching, hits, onPick, term]);

  useEffect(() => {
    if (hits[active]) document.getElementById(`search-${hits[active].key}`)?.scrollIntoView({ block: "nearest" });
  }, [active, hits]);

  /** close() gives focus back to where it was; onClose does not wait for the "close" event, which some browsers delay. */
  const close = () => {
    dialog.current?.close();
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive(moveActive(active, e.key, hits.length));
      setMoved(true);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (searching && !moved) setOpenWhenReady(true);
      else if (hits[active]) onPick(hits[active], term);
    }
  };

  const status = term.length < MIN_SEARCH ? "" : searching ? "Searching…" : answer.failed ? "Stories could not be searched. Try again." : hits.length === 0 ? "No results." : `${hits.length} result${hits.length === 1 ? "" : "s"}${answer.corrected ? `. No stories match “${term}”, so these are for “${answer.corrected}”.` : ""}`;

  return (
    <dialog
      ref={dialog}
      className="search-palette"
      aria-label="Search"
      onClose={onClose}
      onKeyDown={(e) => {
        // Keep the page's own shortcuts out of the way, and close on the first Escape even when there is text to clear.
        e.stopPropagation();
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="search-palette__box">
        <div className="search-palette__head">
          <input
            ref={input}
            type="search"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search stories, names, outlets and topics"
            aria-label="Search stories, names, outlets and topics"
            role="combobox"
            aria-expanded={hits.length > 0}
            aria-controls="search-results"
            aria-autocomplete="list"
            aria-activedescendant={hits[active] ? `search-${hits[active].key}` : undefined}
          />
          <button type="button" className="btn btn--ghost" onClick={close}>
            Close
          </button>
        </div>
        <p className="search-palette__status" role="status">
          {status}
        </p>
        <div id="search-results" role="listbox" aria-label="Results" className="search-palette__results">
          {groups.map((g) => (
            <div key={g.label} role="group" aria-label={g.label}>
              <p className="search-palette__group" aria-hidden="true">
                {g.label}
              </p>
              {g.hits.map((h) => {
                const i = hits.indexOf(h);
                return (
                  <div key={h.key} id={`search-${h.key}`} role="option" aria-selected={i === active} className="palette-hit" onMouseMove={() => i !== active && setActive(i)} onClick={() => onPick(h, term)}>
                    <span className="palette-hit__title">{h.title}</span>
                    <span className="palette-hit__detail">
                      {h.detail}
                      {h.bias !== undefined && (
                        <span className="palette-hit__lean">
                          <span className="palette-hit__bar" aria-hidden="true">
                            <span style={{ left: `${biasToPercent(h.bias)}%` }} />
                          </span>
                          Lean {h.biasText}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {term.length < MIN_SEARCH && recent.length > 0 && (
          <div className="search-palette__recent" role="group" aria-label="Recent searches">
            <span>Recent searches</span>
            {recent.map((r) => (
              <button
                key={r}
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setText(r);
                  input.current?.focus();
                }}
              >
                {r}
              </button>
            ))}
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                onClearRecent();
                input.current?.focus();
              }}
            >
              Clear recent searches
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
