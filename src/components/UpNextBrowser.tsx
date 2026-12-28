import { useMemo, useState } from "react";
import type { MediaType } from "../db/schema";
import { mediaTypes } from "../db/schema";
import { collectionLabel, statusLabel } from "../lib/labels";
import {
  durationLabel,
  filterUpNext,
  genreOptions,
  pickRandom,
  platformOptions,
  shortList,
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

export default function UpNextBrowser({ items }: Props) {
  const [collection, setCollection] = useState<MediaType | "all">("all");
  const [timeId, setTimeId] = useState<(typeof TIME_FILTERS)[number]["id"]>("any");
  const [genre, setGenre] = useState("all");
  const [platform, setPlatform] = useState("all");
  const [picked, setPicked] = useState<UpNextCandidate | null>(null);

  const genres = useMemo(() => genreOptions(items), [items]);
  const platforms = useMemo(() => platformOptions(items), [items]);
  const maxMinutes = TIME_FILTERS.find((entry) => entry.id === timeId)?.minutes ?? null;
  const filtered = useMemo(
    () => filterUpNext(items, { collection, maxMinutes, genre, platform }),
    [items, collection, maxMinutes, genre, platform],
  );
  const candidates = shortList(filtered.matches);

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
            setPicked(null);
          }}
          aria-label="Collection"
        >
          <option value="all">All collections</option>
          {mediaTypes.map((type) => (
            <option key={type} value={type}>
              {collectionLabel(type)}
            </option>
          ))}
        </select>
        <select
          value={timeId}
          onChange={(event) => {
            setTimeId(event.target.value as (typeof TIME_FILTERS)[number]["id"]);
            setPicked(null);
          }}
          aria-label="Available time"
        >
          {TIME_FILTERS.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
        <select
          value={genre}
          onChange={(event) => {
            setGenre(event.target.value);
            setPicked(null);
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
        <select
          value={platform}
          onChange={(event) => {
            setPlatform(event.target.value);
            setPicked(null);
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
        <button className="btn" type="button" onClick={chooseRandom} disabled={filtered.matches.length === 0}>
          Pick one at random
        </button>
      </div>

      {picked ? (
        <article className="up-next-pick">
          <a href={`/item/${picked.slug}`}>
            <div className={coverClass(picked.mediaType)}>
              <img src={picked.coverUrl} alt="" />
            </div>
          </a>
          <div>
            <p className="kicker">
              {picked.collection} · {statusLabel(picked.status)}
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
                <img src={item.coverUrl} alt="" />
                <span>
                  <strong>{item.title}</strong>
                  <span className="meta">
                    {item.collection} · {statusLabel(item.status)}
                    {item.platform ? ` · ${item.platform}` : ""}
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
          Showing {candidates.length} of {filtered.matches.length}. Narrow the filters or pick one at random.
        </p>
      ) : null}
    </section>
  );
}
