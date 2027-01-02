import type { MediaType } from "../db/schema";
import { listLibrary, type LibraryCard } from "./queries";
import { SEARCH_QUERY_MAX_LENGTH } from "./search";

export const LIBRARY_PAGE_SIZE = 60;

export const LIBRARY_SORTS = ["title", "rating", "recent", "progress"] as const;
export const LIBRARY_VIEWS = ["grid", "index"] as const;
export const LIBRARY_RATINGS = [0, 60, 80, 90] as const;

export type LibrarySort = (typeof LIBRARY_SORTS)[number];
export type LibraryView = (typeof LIBRARY_VIEWS)[number];

export type LibraryFilters = {
  platforms?: boolean;
  rating?: boolean;
};

export type LibraryTab = {
  id: string;
  label: string;
  status?: string;
  platinum?: boolean;
};

export type LibraryQuery = {
  status: string;
  q: string;
  sort: LibrarySort;
  view: LibraryView;
  page: number;
  platform: string;
  rating: number;
};

export type LibraryPage = {
  items: LibraryCard[];
  collectionCount: number;
  filteredCount: number;
  tabCounts: Record<string, number>;
  platforms: string[];
  page: number;
  pageCount: number;
  pageSize: number;
  from: number;
  to: number;
  query: LibraryQuery;
};

export function matchesLibraryTab(item: LibraryCard, tab: LibraryTab | undefined): boolean {
  if (!tab || tab.id === "all") return true;
  if (tab.platinum) return Boolean(item.platinum || (item.achievementPercent ?? 0) >= 100);
  if (tab.status) return item.status === tab.status;
  return true;
}

export function titleMatchesLibraryQuery(title: string, query: string): boolean {
  const needle = query.trim();
  if (!needle) return true;
  return title.toLowerCase().includes(needle.toLowerCase());
}

function parseLibrarySearch(raw: string | null): string {
  return (raw ?? "").slice(0, SEARCH_QUERY_MAX_LENGTH);
}

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function parseSort(raw: string | null): LibrarySort {
  return LIBRARY_SORTS.includes(raw as LibrarySort) ? (raw as LibrarySort) : "title";
}

function parseView(raw: string | null): LibraryView {
  return LIBRARY_VIEWS.includes(raw as LibraryView) ? (raw as LibraryView) : "grid";
}

function parseRating(raw: string | null): number {
  const value = Number.parseInt(raw ?? "0", 10);
  return (LIBRARY_RATINGS as readonly number[]).includes(value) ? value : 0;
}

export function resolveLibraryTab(tabs: LibraryTab[], requested: string | null): LibraryTab {
  const fallback = tabs[0] ?? { id: "all", label: "All" };
  if (!requested) return fallback;
  return tabs.find((tab) => tab.id === requested || tab.status === requested) ?? fallback;
}

export function parseLibraryQuery(
  params: URLSearchParams,
  tabs: LibraryTab[],
  filters: LibraryFilters = {},
): LibraryQuery {
  const tab = resolveLibraryTab(tabs, params.get("status"));
  return {
    status: tab.id,
    q: parseLibrarySearch(params.get("q")),
    sort: parseSort(params.get("sort")),
    view: parseView(params.get("view")),
    page: parsePositiveInt(params.get("page"), 1),
    platform: filters.platforms ? (params.get("platform") ?? "all").trim() || "all" : "all",
    rating: filters.rating ? parseRating(params.get("rating")) : 0,
  };
}

export function libraryHref(
  pathname: string,
  query: LibraryQuery,
  patch: Partial<LibraryQuery> = {},
): string {
  const next = { ...query, ...patch };
  const params = new URLSearchParams();
  if (next.status && next.status !== "all") params.set("status", next.status);
  if (next.q) params.set("q", next.q);
  if (next.sort !== "title") params.set("sort", next.sort);
  if (next.view !== "grid") params.set("view", next.view);
  if (next.platform && next.platform !== "all") params.set("platform", next.platform);
  if (next.rating > 0) params.set("rating", String(next.rating));
  if (next.page > 1) params.set("page", String(next.page));
  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}

export function compareLibraryCards(sort: LibrarySort): (left: LibraryCard, right: LibraryCard) => number {
  switch (sort) {
    case "rating":
      return (left, right) => (right.rating ?? 0) - (left.rating ?? 0) || left.title.localeCompare(right.title);
    case "recent":
      return (left, right) =>
        (right.completedAt ?? right.addedAt ?? "").localeCompare(left.completedAt ?? left.addedAt ?? "") ||
        left.title.localeCompare(right.title);
    case "progress":
      return (left, right) =>
        (right.achievementPercent ?? 0) - (left.achievementPercent ?? 0) || left.title.localeCompare(right.title);
    case "title":
      return (left, right) => left.title.localeCompare(right.title);
    default: {
      const exhaustive: never = sort;
      return exhaustive;
    }
  }
}

export function filterLibraryItems(items: LibraryCard[], tabs: LibraryTab[], query: LibraryQuery): LibraryCard[] {
  const tab = resolveLibraryTab(tabs, query.status);
  return items
    .filter((item) => matchesLibraryTab(item, tab))
    .filter((item) => titleMatchesLibraryQuery(item.title, query.q))
    .filter((item) => (query.platform === "all" ? true : item.platform === query.platform))
    .filter((item) => (item.rating ?? 0) >= query.rating)
    .sort(compareLibraryCards(query.sort));
}

export function tabCountsFor(items: LibraryCard[], tabs: LibraryTab[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const tab of tabs) {
    counts[tab.id] = items.filter((item) => matchesLibraryTab(item, tab)).length;
  }
  return counts;
}

export function paginateLibrary(
  items: LibraryCard[],
  tabs: LibraryTab[],
  query: LibraryQuery,
  pageSize = LIBRARY_PAGE_SIZE,
): LibraryPage {
  const platforms = [...new Set(items.map((item) => item.platform).filter((value): value is string => Boolean(value)))].sort(
    (left, right) => left.localeCompare(right),
  );
  const platform = query.platform !== "all" && platforms.includes(query.platform) ? query.platform : "all";
  const normalized = { ...query, platform };
  const filtered = filterLibraryItems(items, tabs, normalized);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(normalized.page, pageCount);
  const start = (page - 1) * pageSize;
  const slice = filtered.slice(start, start + pageSize);
  return {
    items: slice,
    collectionCount: items.length,
    filteredCount: filtered.length,
    tabCounts: tabCountsFor(items, tabs),
    platforms,
    page,
    pageCount,
    pageSize,
    from: filtered.length === 0 ? 0 : start + 1,
    to: start + slice.length,
    query: { ...normalized, page },
  };
}

export function pageWindow(page: number, pageCount: number, radius = 2): Array<number | "gap"> {
  if (pageCount <= 1) return [1];
  const pages = new Set<number>([1, pageCount]);
  for (let index = page - radius; index <= page + radius; index += 1) {
    if (index >= 1 && index <= pageCount) pages.add(index);
  }
  const ordered = [...pages].sort((left, right) => left - right);
  const window: Array<number | "gap"> = [];
  for (const value of ordered) {
    const previous = window[window.length - 1];
    if (typeof previous === "number" && value - previous > 1) window.push("gap");
    window.push(value);
  }
  return window;
}

export function libraryCanonicalPath(pathname: string, query: LibraryQuery): string {
  return libraryHref(pathname, query);
}

export function loadLibraryPage(
  types: MediaType[],
  tabs: LibraryTab[],
  url: URL,
  filters: LibraryFilters = {},
): LibraryPage {
  return paginateLibrary(listLibrary(types), tabs, parseLibraryQuery(url.searchParams, tabs, filters));
}
