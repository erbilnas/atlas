import { useEffect, useId, useRef, useState } from "react";
import type { SearchHit } from "../lib/search";

const OPEN_HINT = "Ctrl K";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export default function GlobalSearch() {
  const dialogId = useId();
  const inputId = useId();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
        return;
      }
      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !isTypingTarget(event.target)) {
        event.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    inputRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const cleaned = query.trim();
    if (!cleaned) {
      setResults([]);
      setActive(0);
      setStatus("idle");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setStatus("loading");
      fetch(`/api/search?q=${encodeURIComponent(cleaned)}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error("Search failed");
          const payload = (await response.json()) as { results?: SearchHit[] };
          setResults(Array.isArray(payload.results) ? payload.results : []);
          setActive(0);
          setStatus("ready");
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setResults([]);
          setStatus("error");
        });
    }, 120);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, query]);

  function close() {
    setOpen(false);
    setQuery("");
    setResults([]);
    setActive(0);
    setStatus("idle");
  }

  function go(hit: SearchHit | undefined) {
    if (!hit) return;
    window.location.assign(`/item/${hit.slug}`);
  }

  return (
    <>
      <button className="search-launch" type="button" onClick={() => setOpen(true)} aria-haspopup="dialog">
        SEARCH
        <span className="search-hint">{OPEN_HINT}</span>
      </button>
      {open ? (
        <div className="search-overlay" role="presentation" onMouseDown={close}>
          <div
            className="search-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={dialogId}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="search-dialog-head">
              <h2 id={dialogId}>Search the index</h2>
              <button className="btn-quiet" type="button" onClick={close}>
                Close
              </button>
            </div>
            <label className="search-label" htmlFor={inputId}>
              Title
            </label>
            <input
              ref={inputRef}
              id={inputId}
              className="search-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  close();
                  return;
                }
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setActive((current) => (results.length === 0 ? 0 : (current + 1) % results.length));
                  return;
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setActive((current) => (results.length === 0 ? 0 : (current - 1 + results.length) % results.length));
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  go(results[active]);
                }
              }}
              placeholder="Search titles"
              autoComplete="off"
              role="combobox"
              aria-expanded={results.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            />
            <p className="meta search-status" aria-live="polite">
              {status === "loading"
                ? "Searching"
                : status === "error"
                  ? "Search is unavailable right now."
                  : query.trim() && status === "ready" && results.length === 0
                    ? "No titles match."
                    : "Type a title. Arrow keys move, Enter opens, Escape closes."}
            </p>
            <ul className="search-results" id={listId} role="listbox">
              {results.map((hit, index) => (
                <li key={hit.slug} role="presentation">
                  <a
                    id={`${listId}-${index}`}
                    className={index === active ? "search-hit is-active" : "search-hit"}
                    href={`/item/${hit.slug}`}
                    role="option"
                    aria-selected={index === active}
                    onMouseEnter={() => setActive(index)}
                  >
                    <img src={hit.coverUrl} alt="" loading="lazy" decoding="async" />
                    <span>
                      <strong>{hit.title}</strong>
                      <span className="meta">
                        {hit.collection}
                        {hit.year != null ? ` · ${hit.year}` : ""}
                      </span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </>
  );
}
