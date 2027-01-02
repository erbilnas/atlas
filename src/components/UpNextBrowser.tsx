import { useEffect, useMemo, useState } from "react";
import type { MediaType } from "../db/schema";
import { collectionLabel, statusLabel, typeLabel } from "../lib/labels";
import {
  collectionsWithCandidates,
  durationLabel,
  filterUpNext,
  genreOptions,
  pickRandom,
  platformOptions,
  sampleCandidates,
  sampleSeed,
  scopedCandidates,
  type UpNextCandidate,
} from "../lib/up-next";

const TIME_FILTERS = [
  { id: "any", label: "Any time", minutes: null },
  { id: "30", label: "30 min", minutes: 30 },
  { id: "60", label: "1 hour", minutes: 60 },
  { id: "120", label: "2 hours", minutes: 120 },
  { id: "240", label: "4 hours", minutes: 240 },
  { id: "480", label: "8 hours", minutes: 480 },
  { id: "1200", label: "20 hours", minutes: 1200 },
] as const;

type Props = {
  items: UpNextCandidate[];
  seed: number;
};

function coverClass(mediaType: MediaType): string {
  switch (mediaType) {
    case "game":
    case "boardgame":
      return "cover cover-game";
    case "book":
    case "movie":
    case "show":
    case "theater":
      return "cover";
    default: {
      const exhaustive: never = mediaType;
      return exhaustive;
    }
  }
}

function cardDetail(item: UpNextCandidate): string | null {
  if (item.platform) return item.platform;
  if (!item.subtitle) return null;
  if (item.subtitle === item.collection || item.subtitle === typeLabel(item.mediaType)) return null;
  return item.subtitle;
}

export default function UpNextBrowser({ items, seed }: Props) {
  const [collection, setCollection] = useState<MediaType | "all">("all");
  const [timeId, setTimeId] = useState<(typeof TIME_FILTERS)[number]["id"]>("any");
  const [genre, setGenre] = useState("all");
  const [platform, setPlatform] = useState("all");
  const [picked, setPicked] = useState<UpNextCandidate | null>(null);
  const [nonce, setNonce] = useState(0);

  const collections = useMemo(() => collectionsWithCandidates(items), [items]);
  const scoped = useMemo(() => scopedCandidates(items, collection), [items, collection]);
  const genres = useMemo(() => genreOptions(scoped), [scoped]);
  const platforms = useMemo(() => platformOptions(scoped), [scoped]);
  const activeGenre = genre !== "all" && !genres.includes(genre) ? "all" : genre;
  const activePlatform = platform !== "all" && !platforms.includes(platform) ? "all" : platform;
  const maxMinutes = TIME_FILTERS.find((entry) => entry.id === timeId)?.minutes ?? null;
  const filtered = useMemo(
    () => filterUpNext(items, { collection, maxMinutes, genre: activeGenre, platform: activePlatform }),
    [items, collection, maxMinutes, activeGenre, activePlatform],
  );
  const candidates = useMemo(
    () => sampleCandidates(filtered.matches, sampleSeed(seed, nonce)),
    [filtered.matches, seed, nonce],
  );

  useEffect(() => {
    if (activeGenre !== genre) setGenre(activeGenre);
  }, [activeGenre, genre]);

  useEffect(() => {
    if (activePlatform !== platform) setPlatform(activePlatform);
  }, [activePlatform, platform]);

  function refreshSample() {
    setNonce((value) => value + 1);
    setPicked(null);
  }

  function chooseRandom() {
    setPicked(pickRandom(filtered.matches));
  }

  return (
    <section>
      <div className="toolbar">
        <select
          value={collection}
          onChange={(event) => {
            setCollection(event.target.value as MediaType | "all");
            refreshSample();
          }}
          aria-label="Collection"
        >
          <option value="all">All collections</option>
          {collections.map((type) => (
            <option key={type} value={type}>
              {collectionLabel(type)}
            </option>
          ))}
        </select>
        <select
          value={timeId}
          onChange={(event) => {
            setTimeId(event.target.value as (typeof TIME_FILTERS)[number]["id"]);
            refreshSample();
          }}
          aria-label="Available time"
        >
          {TIME_FILTERS.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
        {genres.length > 0 ? (
          <select
            value={activeGenre}
            onChange={(event) => {
              setGenre(event.target.value);
              refreshSample();
            }}
            aria-label="Genre"
          >
            <option value="all">All genres</option>
            {genres.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        ) : null}
        {platforms.length > 0 ? (
          <select
            value={activePlatform}
            onChange={(event) => {
              setPlatform(event.target.value);
              refreshSample();
            }}
            aria-label="Platform"
          >
            <option value="all">All platforms</option>
            {platforms.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        ) : null}
        <button className="btn" type="button" onClick={chooseRandom} disabled={filtered.matches.length === 0}>
          Pick one at random
        </button>
        <button className="btn" type="button" onClick={refreshSample} disabled={filtered.matches.length === 0}>
          Shuffle
        </button>
      </div>

      {picked ? (
        <article className="up-next-pick">
          <a href={`/item/${picked.slug}`}>
            <div className={coverClass(picked.mediaType)}>
              <img src={picked.coverUrl} alt="" decoding="async" />
            </div>
          </a>
          <div>
            <p className="kicker">
              {picked.collection} · {statusLabel(picked.status)}
              {cardDetail(picked) ? ` · ${cardDetail(picked)}` : ""}
            </p>
            <h2 className="display">
              <a href={`/item/${picked.slug}`}>{picked.title}</a>
            </h2>
            <p className="meta">{durationLabel(picked)}</p>
            {picked.releaseYear != null ? <p className="meta">{picked.releaseYear}</p> : null}
          </div>
        </article>
      ) : null}

      <div className="section-head">
        <h2>Candidates</h2>
        <span className="mono meta">{String(filtered.matches.length).padStart(2, "0")}</span>
      </div>
      {maxMinutes != null && filtered.missingDuration > 0 ? (
        <p className="meta up-next-note">
          {filtered.missingDuration} {filtered.missingDuration === 1 ? "title has" : "titles have"} no duration data and{" "}
          {filtered.missingDuration === 1 ? "is" : "are"} left out of this time filter.
        </p>
      ) : null}
      {filtered.matches.length === 0 ? (
        <p className="meta">
          {items.length === 0
            ? "Nothing is waiting in the backlog or watchlist."
            : "No titles match these filters."}
        </p>
      ) : (
        <ol className="up-next-list">
          {candidates.map((item) => (
            <li key={item.id}>
              <a className="up-next-row" href={`/item/${item.slug}`}>
                <img src={item.coverUrl} alt="" loading="lazy" decoding="async" />
                <span>
                  <strong>{item.title}</strong>
                  <span className="meta">
                    {item.collection} · {statusLabel(item.status)}
                    {cardDetail(item) ? ` · ${cardDetail(item)}` : ""}
                  </span>
                </span>
                <span className={item.durationMinutes == null ? "mono meta" : "mono"}>{durationLabel(item)}</span>
              </a>
            </li>
          ))}
        </ol>
      )}
      {filtered.matches.length > candidates.length ? (
        <p className="meta up-next-note">
          Showing a sample of {candidates.length} of {filtered.matches.length}. Shuffle for another set, or pick one at
          random.
        </p>
      ) : null}
    </section>
  );
}
