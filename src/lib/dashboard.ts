import type { MediaType } from "../db/schema";
import { parseDetailsJson } from "./details";
import { collectionLabel } from "./labels";
import { titleCaseLabel } from "./text";

export type DashboardItem = {
  mediaType: MediaType;
  status: string;
  rating: number | null;
  playtimeMinutes: number | null;
  completedAt: string | null;
  addedAt: string | null;
  detailsJson: string | null;
};

export type StatusSlice = { status: string; count: number };
export type CategorySlice = { mediaType: MediaType; label: string; count: number };
export type MonthBucket = { month: string; count: number };
export type RatingBucket = { label: string; min: number; count: number };
export type GenreSlice = { genre: string; count: number };

export type DashboardStats = {
  total: number;
  completed: number;
  inProgress: number;
  categories: CategorySlice[];
  statuses: StatusSlice[];
  months: MonthBucket[];
  ratings: RatingBucket[];
  genres: GenreSlice[];
  playtimeMinutes: number;
  watchMinutes: number;
  pages: number;
  rated: number;
};

const CATEGORY_ORDER: MediaType[] = ["game", "movie", "show", "book", "boardgame", "theater"];
const STATUS_ORDER = ["playing", "watching", "reading", "completed", "backlog", "watchlist", "retired"];
export const ACTIVE_PREVIEW_LIMIT = 16;
export const IN_PROGRESS_STATUSES = ["playing", "watching", "reading"] as const;
export const FINISHED_STATUS = "completed";

export function isInProgressStatus(status: string): boolean {
  return (IN_PROGRESS_STATUSES as readonly string[]).includes(status);
}

export function isFinishedStatus(status: string): boolean {
  return status === FINISHED_STATUS;
}

export function previewActiveItems<T>(items: T[], limit = ACTIVE_PREVIEW_LIMIT): T[] {
  return items.slice(0, limit);
}

const RATING_BUCKETS = [
  { label: "90–100", min: 90 },
  { label: "80–89", min: 80 },
  { label: "70–79", min: 70 },
  { label: "60–69", min: 60 },
  { label: "1–59", min: 1 },
];

function monthKey(value: string | null): string | null {
  if (!value || value.length < 7) return null;
  const month = value.slice(0, 7);
  return /^\d{4}-\d{2}$/.test(month) ? month : null;
}

function recentMonths(count: number, now = new Date()): string[] {
  const months: string[] = [];
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(cursor);
    date.setUTCMonth(cursor.getUTCMonth() - index);
    months.push(date.toISOString().slice(0, 7));
  }
  return months;
}

export function aggregateDashboard(items: DashboardItem[], now = new Date()): DashboardStats {
  const categories = CATEGORY_ORDER.map((mediaType) => ({
    mediaType,
    label: collectionLabel(mediaType),
    count: items.filter((item) => item.mediaType === mediaType).length,
  }));

  const statusCounts = new Map<string, number>();
  for (const item of items) {
    statusCounts.set(item.status, (statusCounts.get(item.status) ?? 0) + 1);
  }
  const statuses = [...statusCounts.entries()]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => {
      const left = STATUS_ORDER.indexOf(a.status);
      const right = STATUS_ORDER.indexOf(b.status);
      return (left === -1 ? 99 : left) - (right === -1 ? 99 : right);
    });

  const monthCounts = new Map<string, number>();
  for (const item of items) {
    const month = monthKey(item.completedAt);
    if (!month) continue;
    monthCounts.set(month, (monthCounts.get(month) ?? 0) + 1);
  }
  const months = recentMonths(12, now).map((month) => ({ month, count: monthCounts.get(month) ?? 0 }));

  const ratings = RATING_BUCKETS.map((bucket, index) => {
    const ceiling = index === 0 ? 101 : (RATING_BUCKETS[index - 1]?.min ?? 101);
    return {
      label: bucket.label,
      min: bucket.min,
      count: items.filter((item) => item.rating != null && item.rating >= bucket.min && item.rating < ceiling).length,
    };
  });

  const genreCounts = new Map<string, number>();
  let watchMinutes = 0;
  let pages = 0;
  for (const item of items) {
    const details = parseDetailsJson(item.detailsJson);
    if (!details) continue;
    if (isFinishedStatus(item.status)) {
      for (const genre of details.genres) {
        const key = titleCaseLabel(genre);
        if (!key) continue;
        genreCounts.set(key, (genreCounts.get(key) ?? 0) + 1);
      }
    }
    if (details.pages && details.pages > 0 && item.mediaType === "book" && isFinishedStatus(item.status)) {
      pages += details.pages;
    }
    if (item.mediaType === "movie" && isFinishedStatus(item.status) && details.runtimeMinutes) {
      watchMinutes += details.runtimeMinutes * Math.max(details.plays ?? 1, 1);
    }
    if (item.mediaType === "show" && details.runtimeMinutes && details.watchedEpisodes) {
      watchMinutes += details.runtimeMinutes * details.watchedEpisodes;
    }
  }

  const genres = [...genreCounts.entries()]
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre))
    .slice(0, 8);

  const playtimeMinutes = items.reduce((sum, item) => sum + (item.playtimeMinutes ?? 0), 0);
  const completed = items.filter((item) => isFinishedStatus(item.status)).length;
  const inProgress = items.filter((item) => ["playing", "watching", "reading"].includes(item.status)).length;

  return {
    total: items.length,
    completed,
    inProgress,
    categories,
    statuses,
    months,
    ratings,
    genres,
    playtimeMinutes,
    watchMinutes,
    pages,
    rated: items.filter((item) => item.rating != null && item.rating > 0).length,
  };
}
