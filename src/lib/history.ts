import type { MediaType } from "../db/schema";
import { isFinishedStatus } from "./dashboard";
import { parseDetailsJson, type PlayLog } from "./details";
import { collectionLabel } from "./labels";
import { parseDate, yearFromDate } from "./normalize";

export const HISTORY_COLLECTION_ORDER: MediaType[] = ["game", "movie", "show", "book", "boardgame", "theater"];
export const HIGHEST_RATED_LIMIT = 8;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export type HistorySourceItem = {
  id: number;
  slug: string;
  mediaType: MediaType;
  title: string;
  status: string;
  rating: number | null;
  playtimeMinutes: number | null;
  completedAt: string | null;
  coverImageId: number | null;
  detailsJson: string | null;
};

export type HistoryItem = {
  id: number;
  slug: string;
  mediaType: MediaType;
  title: string;
  rating: number | null;
  playtimeMinutes: number | null;
  completedAt: string | null;
  coverImageId: number | null;
  pages: number | null;
  runtimeMinutes: number | null;
  playLog: PlayLog[];
};

export type CollectionCount = { mediaType: MediaType; label: string; count: number };
export type MonthCount = { month: string; count: number };

export type YearReview = {
  year: number;
  finished: number;
  byCollection: CollectionCount[];
  months: MonthCount[];
  highestRated: HistoryItem[];
  bookPages: number;
  movieRuntimeMinutes: number;
  gameLifetimePlaytimeMinutes: number;
  boardGamePlays: number;
};

export type TimelineMonth = {
  month: string;
  label: string;
  items: HistoryItem[];
};

export function historyDate(value: string | null | undefined): string | null {
  const date = parseDate(value);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || yearFromDate(date) == null) return null;
  return date;
}

export function toHistoryItem(item: HistorySourceItem): HistoryItem | null {
  if (!isFinishedStatus(item.status)) return null;
  const details = parseDetailsJson(item.detailsJson);
  return {
    id: item.id,
    slug: item.slug,
    mediaType: item.mediaType,
    title: item.title,
    rating: item.rating,
    playtimeMinutes: item.playtimeMinutes,
    completedAt: historyDate(item.completedAt),
    coverImageId: item.coverImageId,
    pages: item.mediaType === "book" && details?.pages && details.pages > 0 ? details.pages : null,
    runtimeMinutes:
      item.mediaType === "movie" && details?.runtimeMinutes && details.runtimeMinutes > 0
        ? details.runtimeMinutes
        : null,
    playLog: item.mediaType === "boardgame" ? (details?.playLog ?? []) : [],
  };
}

export function finishedHistoryItems(items: HistorySourceItem[]): HistoryItem[] {
  return items.map(toHistoryItem).filter((item): item is HistoryItem => item != null);
}

export function yearsWithFinished(items: HistoryItem[]): number[] {
  const years = new Set<number>();
  for (const item of items) {
    const year = yearFromDate(item.completedAt);
    if (year) years.add(year);
  }
  return [...years].sort((left, right) => right - left);
}

export function defaultHistoryYear(years: number[], now = new Date()): number | null {
  if (years.length === 0) return null;
  const current = now.getUTCFullYear();
  if (years.includes(current)) return current;
  return years[0] ?? null;
}

export function parseHistoryYear(value: string | null, years: number[], now = new Date()): number | null {
  const fallback = defaultHistoryYear(years, now);
  if (!value) return fallback;
  const year = Number(value);
  if (!Number.isInteger(year) || !years.includes(year)) return fallback;
  return year;
}

export function parseHistoryCollection(value: string | null): MediaType | null {
  if (!value) return null;
  return HISTORY_COLLECTION_ORDER.includes(value as MediaType) ? (value as MediaType) : null;
}

export function monthLabel(month: string): string {
  const index = Number(month.slice(5, 7)) - 1;
  const name = MONTH_NAMES[index];
  const year = month.slice(0, 4);
  return name ? `${name} ${year}` : month;
}

function emptyCollectionCounts(): CollectionCount[] {
  return HISTORY_COLLECTION_ORDER.map((mediaType) => ({
    mediaType,
    label: collectionLabel(mediaType),
    count: 0,
  }));
}

function yearMonths(year: number): string[] {
  return Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`);
}

function compareTimeline(left: HistoryItem, right: HistoryItem): number {
  return (left.completedAt ?? "").localeCompare(right.completedAt ?? "") || left.title.localeCompare(right.title);
}

function boardGamePlaysInYear(item: HistoryItem, year: number): number {
  let total = 0;
  for (const play of item.playLog) {
    if (yearFromDate(play.date) !== year) continue;
    total += play.quantity > 0 ? play.quantity : 1;
  }
  return total;
}

export function reviewYear(items: HistoryItem[], year: number): YearReview {
  const inYear = items.filter((item) => yearFromDate(item.completedAt) === year);
  const byCollection = emptyCollectionCounts();
  const monthCounts = new Map<string, number>();
  let bookPages = 0;
  let movieRuntimeMinutes = 0;
  let gameLifetimePlaytimeMinutes = 0;
  let boardGamePlays = 0;

  for (const item of inYear) {
    const slice = byCollection.find((row) => row.mediaType === item.mediaType);
    if (slice) slice.count += 1;
    const month = item.completedAt?.slice(0, 7);
    if (month) monthCounts.set(month, (monthCounts.get(month) ?? 0) + 1);
    if (item.mediaType === "book" && item.pages) bookPages += item.pages;
    if (item.mediaType === "movie" && item.runtimeMinutes) movieRuntimeMinutes += item.runtimeMinutes;
    if (item.mediaType === "game" && item.playtimeMinutes && item.playtimeMinutes > 0) {
      gameLifetimePlaytimeMinutes += item.playtimeMinutes;
    }
  }

  for (const item of items) {
    if (item.mediaType !== "boardgame") continue;
    boardGamePlays += boardGamePlaysInYear(item, year);
  }

  const highestRated = inYear
    .filter((item) => item.rating != null && item.rating > 0)
    .sort((left, right) => (right.rating ?? 0) - (left.rating ?? 0) || left.title.localeCompare(right.title))
    .slice(0, HIGHEST_RATED_LIMIT);

  return {
    year,
    finished: inYear.length,
    byCollection,
    months: yearMonths(year).map((month) => ({ month, count: monthCounts.get(month) ?? 0 })),
    highestRated,
    bookPages,
    movieRuntimeMinutes,
    gameLifetimePlaytimeMinutes,
    boardGamePlays,
  };
}

export function timelineForYear(
  items: HistoryItem[],
  year: number,
  mediaType: MediaType | null = null,
): TimelineMonth[] {
  const months = new Map<string, HistoryItem[]>();
  for (const item of items) {
    if (mediaType && item.mediaType !== mediaType) continue;
    if (yearFromDate(item.completedAt) !== year) continue;
    const month = item.completedAt?.slice(0, 7);
    if (!month) continue;
    const list = months.get(month) ?? [];
    list.push(item);
    months.set(month, list);
  }
  return [...months.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([month, monthItems]) => ({
      month,
      label: monthLabel(month),
      items: monthItems.sort(compareTimeline),
    }));
}

export function undatedFinished(items: HistoryItem[], mediaType: MediaType | null = null): HistoryItem[] {
  return items
    .filter((item) => !historyDate(item.completedAt) && (!mediaType || item.mediaType === mediaType))
    .sort((left, right) => left.title.localeCompare(right.title) || left.mediaType.localeCompare(right.mediaType));
}

export function historyHref(year: number | null, collection: MediaType | null): string {
  const params = new URLSearchParams();
  if (year != null) params.set("year", String(year));
  if (collection) params.set("collection", collection);
  const query = params.toString();
  return query ? `/history?${query}` : "/history";
}
