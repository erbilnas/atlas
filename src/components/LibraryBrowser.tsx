import { useMemo, useState } from "react";
import type { LibraryCard } from "../lib/queries";
import type { MediaType } from "../db/schema";
import { statusLabel } from "../lib/labels";
import { coverSrc, coverSrcSet, LIBRARY_COVER_SIZES } from "../lib/search";

export type LibraryTab = {
  id: string;
  label: string;
  status?: string;
  platinum?: boolean;
};

type Props = {
  items: LibraryCard[];
  tabs: LibraryTab[];
  platforms?: boolean;
  ratingFilter?: boolean;
  typeFilter?: boolean;
  empty: string;
  initialTab?: string;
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

function matchesTab(item: LibraryCard, tab: LibraryTab | undefined): boolean {
  if (!tab || tab.id === "all") return true;
  if (tab.platinum) return Boolean(item.platinum || (item.achievementPercent ?? 0) >= 100);
  if (tab.status) return item.status === tab.status;
  return true;
}

function metaLine(item: LibraryCard): string {
  return [
    item.platform || item.subtitle || statusLabel(item.status),
    item.rating ? String(item.rating) : null,
    item.earnedAwards != null && item.totalAwards != null ? `${item.earnedAwards}/${item.totalAwards}` : null,
    item.achievementPercent != null ? `${item.achievementPercent}%` : null,
    item.platinum ? "Platinum" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function LibraryBrowser({
  items,
  tabs,
  platforms = false,
  ratingFilter = false,
  typeFilter = false,
  empty,
  initialTab,
}: Props) {
  const [tab, setTab] = useState(
    initialTab && tabs.some((entry) => entry.id === initialTab) ? initialTab : (tabs[0]?.id ?? "all"),
  );
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState("all");
  const [minRating, setMinRating] = useState("0");
  const [type, setType] = useState("all");
  const [sort, setSort] = useState("title");
  const [view, setView] = useState<"grid" | "index">("grid");

  const platformOptions = useMemo(
    () => [...new Set(items.map((item) => item.platform).filter(Boolean))] as string[],
    [items],
  );

  const visible = useMemo(() => {
    const active = tabs.find((entry) => entry.id === tab) ?? tabs[0];
    return items
      .filter((item) => matchesTab(item, active))
      .filter((item) => item.title.toLowerCase().includes(query.toLowerCase()))
      .filter((item) => (platform === "all" ? true : item.platform === platform))
      .filter((item) => (type === "all" ? true : item.mediaType === type))
      .filter((item) => (item.rating ?? 0) >= Number(minRating))
      .sort((a, b) => {
        if (sort === "rating") return (b.rating ?? 0) - (a.rating ?? 0);
        if (sort === "recent") return (b.completedAt ?? b.addedAt ?? "").localeCompare(a.completedAt ?? a.addedAt ?? "");
        if (sort === "progress") return (b.achievementPercent ?? 0) - (a.achievementPercent ?? 0);
        return a.title.localeCompare(b.title);
      });
  }, [items, tab, query, platform, minRating, type, sort, tabs]);

  return (
    <section>
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Status filters">
          {tabs.map((entry) => (
            <button
              key={entry.id}
              className="tab"
              type="button"
              aria-pressed={tab === entry.id}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </div>
      <div className="toolbar">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search titles"
          aria-label="Search titles"
        />
        {platforms ? (
          <select value={platform} onChange={(event) => setPlatform(event.target.value)} aria-label="Platform">
            <option value="all">All platforms</option>
            {platformOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        ) : null}
        {typeFilter ? (
          <select value={type} onChange={(event) => setType(event.target.value)} aria-label="Type">
            <option value="all">All</option>
            <option value="movie">Movies</option>
            <option value="show">TV shows</option>
          </select>
        ) : null}
        {ratingFilter ? (
          <select value={minRating} onChange={(event) => setMinRating(event.target.value)} aria-label="Minimum rating">
            <option value="0">Any rating</option>
            <option value="60">60+</option>
            <option value="80">80+</option>
            <option value="90">90+</option>
          </select>
        ) : null}
        <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Sort">
          <option value="title">Title</option>
          <option value="rating">Rating</option>
          <option value="recent">Recent</option>
          <option value="progress">Progress</option>
        </select>
        <div className="view-toggle" role="group" aria-label="View">
          <button className="tab" type="button" aria-pressed={view === "grid"} onClick={() => setView("grid")}>
            Grid
          </button>
          <button className="tab" type="button" aria-pressed={view === "index"} onClick={() => setView("index")}>
            Index
          </button>
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="meta">{items.length === 0 ? empty : "No titles match these filters."}</p>
      ) : view === "index" ? (
        <div className="table-scroll">
        <table className="ledger index-table">
          <thead>
            <tr>
              <th>No.</th>
              <th>Title</th>
              <th>Status</th>
              <th>Year</th>
              <th>Rating</th>
              <th>Meta</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item, index) => (
              <tr key={item.id}>
                <td className="mono">{String(index + 1).padStart(2, "0")}</td>
                <td>
                  <a href={`/item/${item.slug}`}>{item.title}</a>
                </td>
                <td>
                  <span className={item.platinum ? "badge badge-accent" : "badge badge-muted"}>{statusLabel(item.status)}</span>
                </td>
                <td className="mono">{item.releaseYear ?? "—"}</td>
                <td className="mono">{item.rating ?? "—"}</td>
                <td className="mono">{metaLine(item)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        <div className="card-grid">
          {visible.map((item, index) => (
            <a key={item.id} href={`/item/${item.slug}`}>
              <div className={coverClass(item.mediaType)}>
                <img
                  src={coverSrc(item.coverImageId)}
                  srcSet={coverSrcSet(item.coverImageId)}
                  sizes={item.coverImageId ? LIBRARY_COVER_SIZES : undefined}
                  alt=""
                  loading={index < 12 ? "eager" : "lazy"}
                  decoding="async"
                />
              </div>
              <strong className="card-title">{item.title}</strong>
              <div className="meta">{metaLine(item)}</div>
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
