import type { MediaType } from "../db/schema";
import { isFinishedStatus } from "./dashboard";
import { parseDetailsJson, type PlayLog } from "./details";
import { collectionLabel } from "./labels";
import { parseDate } from "./normalize";

export const HISTORY_COLLECTION_ORDER: MediaType[] = ["game", "movie", "show", "book", "boardgame", "theater"];
export const HIGHEST_RATED_LIMIT = 8;
export const BULK_DAY_MIN = 20;
export const MONTH_PREVIEW_LIMIT = 12;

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
  completedYear: number | null;
  coverImageId: number | null;
  pages: number | null;
  runtimeMinutes: number | null;
  playLog: PlayLog[];
};

export type BoardGamePlaySource = {
  playLog: PlayLog[];
};

export type CollectionCount = { mediaType: MediaType; label: string; count: number };
export type MonthCount = { month: string; count: number };
export type BulkDay = { date: string; count: number; label: string };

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
  bulkDays: BulkDay[];
};

export type TimelineEntry =
  | { kind: "item"; item: HistoryItem }
  | { kind: "bulk"; date: string; label: string; items: HistoryItem[] };

export type TimelineMonth = {
  month: string;
  label: string;
  items: HistoryItem[];
  entries: TimelineEntry[];
};

export type HistoryStamp = {
  year: number | null;
  day: string | null;
};

function yearNumber(value: string): number | null {
  const year = Number(value);
  return Number.isInteger(year) && year > 0 ? year : null;
}

function isValidDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const stamp = new Date(Date.UTC(year, month - 1, day));
  return stamp.getUTCFullYear() === year && stamp.getUTCMonth() === month - 1 && stamp.getUTCDate() === day;
}

export function parseHistoryStamp(value: string | null | undefined): HistoryStamp {
  const raw = parseDate(value);
  if (!raw) return { year: null, day: null };
  const full = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (full) {
    const year = yearNumber(full[1] ?? "");
    const month = Number(full[2]);
    const day = Number(full[3]);
    if (!year) return { year: null, day: null };
    if (!isValidDay(year, month, day)) return { year, day: null };
    return { year, day: raw };
  }
  const yearOnly = raw.match(/^(\d{4})$/);
  if (yearOnly) return { year: yearNumber(yearOnly[1] ?? ""), day: null };
  const year = yearNumber(raw.slice(0, 4));
  return year && /^\d{4}/.test(raw) ? { year, day: null } : { year: null, day: null };
}

export function historyDate(value: string | null | undefined): string | null {
  return parseHistoryStamp(value).day;
}

export function formatHistoryDay(day: string): string {
  const stamp = parseHistoryStamp(day);
  if (!stamp.day) return stamp.year ? String(stamp.year) : day;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${stamp.day}T00:00:00.000Z`));
}

export function bulkDayLabel(count: number, day: string): string {
  return `${count} titles logged on ${formatHistoryDay(day)}`;
}

function playLogFromDetails(mediaType: MediaType, detailsJson: string | null): PlayLog[] {
  if (mediaType !== "boardgame") return [];
  return parseDetailsJson(detailsJson)?.playLog ?? [];
}

export function toHistoryItem(item: HistorySourceItem): HistoryItem | null {
  if (!isFinishedStatus(item.status)) return null;
  const details = parseDetailsJson(item.detailsJson);
  const stamp = parseHistoryStamp(item.completedAt);
  return {
    id: item.id,
    slug: item.slug,
    mediaType: item.mediaType,
    title: item.title,
    rating: item.rating,
    playtimeMinutes: item.playtimeMinutes,
    completedAt: stamp.day,
    completedYear: stamp.year,
    coverImageId: item.coverImageId,
    pages: item.mediaType === "book" && details?.pages && details.pages > 0 ? details.pages : null,
    runtimeMinutes:
      item.mediaType === "movie" && details?.runtimeMinutes && details.runtimeMinutes > 0
        ? details.runtimeMinutes
        : null,
    playLog: playLogFromDetails(item.mediaType, item.detailsJson),
  };
}

export function finishedHistoryItems(items: HistorySourceItem[]): HistoryItem[] {
  return items.map(toHistoryItem).filter((item): item is HistoryItem => item != null);
}

export function boardGamePlaySources(items: HistorySourceItem[]): BoardGamePlaySource[] {
  return items
    .filter((item) => item.mediaType === "boardgame")
    .map((item) => ({ playLog: playLogFromDetails(item.mediaType, item.detailsJson) }));
}

export function yearsWithFinished(items: HistoryItem[]): number[] {
  const years = new Set<number>();
  for (const item of items) {
    if (item.completedYear) years.add(item.completedYear);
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

export function collectionsWithFinished(items: HistoryItem[]): MediaType[] {
  return HISTORY_COLLECTION_ORDER.filter((mediaType) => items.some((item) => item.mediaType === mediaType));
}

export function monthLabel(month: string): string {
  const index = Number(month.slice(5, 7)) - 1;
  const name = MONTH_NAMES[index];
  const year = month.slice(0, 4);
  return name ? `${name} ${year}` : "Month unknown";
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

function boardGamePlaysInYear(playLog: PlayLog[], year: number): number {
  let total = 0;
  for (const play of playLog) {
    if (parseHistoryStamp(play.date).year !== year) continue;
    total += play.quantity > 0 ? play.quantity : 1;
  }
  return total;
}

export function bulkDaysForYear(items: HistoryItem[], year: number): BulkDay[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.completedYear !== year || !item.completedAt) continue;
    counts.set(item.completedAt, (counts.get(item.completedAt) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= BULK_DAY_MIN)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, count]) => ({ date, count, label: bulkDayLabel(count, date) }));
}

export function groupTimelineEntries(items: HistoryItem[]): TimelineEntry[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (!item.completedAt) continue;
    counts.set(item.completedAt, (counts.get(item.completedAt) ?? 0) + 1);
  }
  const entries: TimelineEntry[] = [];
  const seenBulk = new Set<string>();
  for (const item of items) {
    const day = item.completedAt;
    if (day && (counts.get(day) ?? 0) >= BULK_DAY_MIN) {
      if (seenBulk.has(day)) continue;
      seenBulk.add(day);
      const bulkItems = items.filter((entry) => entry.completedAt === day);
      entries.push({ kind: "bulk", date: day, label: bulkDayLabel(bulkItems.length, day), items: bulkItems });
      continue;
    }
    entries.push({ kind: "item", item });
  }
  return entries;
}

export function reviewYear(
  items: HistoryItem[],
  year: number,
  boardGames: BoardGamePlaySource[] = items.filter((item) => item.mediaType === "boardgame"),
): YearReview {
  const inYear = items.filter((item) => item.completedYear === year);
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
    if (month && /-(0[1-9]|1[0-2])$/.test(month)) {
      monthCounts.set(month, (monthCounts.get(month) ?? 0) + 1);
    }
    if (item.mediaType === "book" && item.pages) bookPages += item.pages;
    if (item.mediaType === "movie" && item.runtimeMinutes) movieRuntimeMinutes += item.runtimeMinutes;
    if (item.mediaType === "game" && item.playtimeMinutes && item.playtimeMinutes > 0) {
      gameLifetimePlaytimeMinutes += item.playtimeMinutes;
    }
  }

  for (const game of boardGames) {
    boardGamePlays += boardGamePlaysInYear(game.playLog, year);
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
    bulkDays: bulkDaysForYear(inYear, year),
  };
}

export function timelineForYear(
  items: HistoryItem[],
  year: number,
  mediaType: MediaType | null = null,
): TimelineMonth[] {
  const months = new Map<string, HistoryItem[]>();
  const unknown: HistoryItem[] = [];
  for (const item of items) {
    if (mediaType && item.mediaType !== mediaType) continue;
    if (item.completedYear !== year) continue;
    if (!item.completedAt) {
      unknown.push(item);
      continue;
    }
    const month = item.completedAt.slice(0, 7);
    const list = months.get(month) ?? [];
    list.push(item);
    months.set(month, list);
  }
  const timeline = [...months.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([month, monthItems]) => {
      const sorted = monthItems.sort(compareTimeline);
      return {
        month,
        label: monthLabel(month),
        items: sorted,
        entries: groupTimelineEntries(sorted),
      };
    });
  if (unknown.length > 0) {
    const sorted = unknown.sort((left, right) => left.title.localeCompare(right.title));
    timeline.push({
      month: "unknown",
      label: "Month unknown",
      items: sorted,
      entries: sorted.map((item) => ({ kind: "item" as const, item })),
    });
  }
  return timeline;
}

export function undatedFinished(items: HistoryItem[], mediaType: MediaType | null = null): HistoryItem[] {
  return items
    .filter((item) => item.completedYear == null && (!mediaType || item.mediaType === mediaType))
    .sort((left, right) => left.title.localeCompare(right.title) || left.mediaType.localeCompare(right.mediaType));
}

export function historyHref(year: number | null, collection: MediaType | null): string {
  const params = new URLSearchParams();
  if (year != null) params.set("year", String(year));
  if (collection) params.set("collection", collection);
  const query = params.toString();
  return query ? `/history?${query}` : "/history";
}
