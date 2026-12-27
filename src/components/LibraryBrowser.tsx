import { useMemo, useState } from "react";
import type { LibraryCard } from "../lib/queries";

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
};

function coverSrc(id: number | null): string {
  return id ? `/api/images/${id}?w=400` : "/api/images/placeholder";
}

function matchesTab(item: LibraryCard, tab: LibraryTab | undefined): boolean {
  if (!tab || tab.id === "all") return true;
  if (tab.platinum) return Boolean(item.platinum || (item.achievementPercent ?? 0) >= 100);
  if (tab.status) return item.status === tab.status;
  return true;
}

export default function LibraryBrowser({
  items,
  tabs,
  platforms = false,
  ratingFilter = false,
  typeFilter = false,
  empty,
}: Props) {
  const [tab, setTab] = useState(tabs[0]?.id ?? "all");
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState("all");
  const [minRating, setMinRating] = useState("0");
  const [type, setType] = useState("all");
  const [sort, setSort] = useState("title");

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
            <option value="show">Shows</option>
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
      </div>
      {visible.length === 0 ? (
        <p className="meta">{empty}</p>
      ) : (
        <div className="card-grid">
          {visible.map((item) => (
            <a key={item.id} href={`/item/${item.slug}`}>
              <div className="cover">
                <img src={coverSrc(item.coverImageId)} alt="" />
              </div>
              <strong style={{ display: "block", marginTop: "0.45rem" }}>{item.title}</strong>
              <div className="meta">
                {item.platform || item.subtitle || item.status}
                {item.rating ? ` · ${item.rating}` : ""}
                {item.earnedAwards != null && item.totalAwards != null
                  ? ` · ${item.earnedAwards}/${item.totalAwards}`
                  : ""}
                {item.achievementPercent != null ? ` · ${item.achievementPercent}%` : ""}
                {item.platinum ? " · Platinum" : ""}
              </div>
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
