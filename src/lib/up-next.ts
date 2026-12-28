import type { MediaType } from "../db/schema";
import type { MediaDetails } from "./details";
import { collectionLabel, formatMinutes } from "./labels";
import { titleCaseLabel } from "./text";

export const UP_NEXT_STATUSES = ["backlog", "watchlist"] as const;
export const UP_NEXT_LIST_LIMIT = 8;

export type DurationSource = "stored" | "community";

export type UpNextCandidate = {
  id: number;
  slug: string;
  title: string;
  mediaType: MediaType;
  collection: string;
  status: string;
  releaseYear: number | null;
  coverUrl: string;
  platform: string | null;
  genres: string[];
  durationMinutes: number | null;
  durationSource: DurationSource | null;
};

export type UpNextFilters = {
  collection: MediaType | "all";
  maxMinutes: number | null;
  genre: string;
  platform: string;
};

export type DurationEstimate = {
  minutes: number | null;
  source: DurationSource | null;
};

function positive(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

export function isUpNextStatus(status: string): boolean {
  return (UP_NEXT_STATUSES as readonly string[]).includes(status);
}

export function estimateDuration(mediaType: MediaType, details: MediaDetails | null): DurationEstimate {
  if (!details) return { minutes: null, source: null };

  switch (mediaType) {
    case "game": {
      const community =
        positive(details.communityPlusMinutes) ??
        positive(details.communityPlaytimeMinutes) ??
        positive(details.playtimeMainMinutes);
      return community ? { minutes: community, source: "community" } : { minutes: null, source: null };
    }
    case "movie": {
      const runtime = positive(details.runtimeMinutes);
      return runtime ? { minutes: runtime, source: "stored" } : { minutes: null, source: null };
    }
    case "show": {
      const runtime = positive(details.runtimeMinutes);
      const episodes = positive(details.remainingEpisodes) ?? positive(details.airedEpisodes);
      if (runtime && episodes) return { minutes: runtime * episodes, source: "stored" };
      return { minutes: null, source: null };
    }
    case "book":
      return { minutes: null, source: null };
    case "boardgame": {
      const session = positive(details.playingTime) ?? positive(details.maxPlaytime) ?? positive(details.minPlaytime);
      return session ? { minutes: session, source: "stored" } : { minutes: null, source: null };
    }
    case "theater":
      return { minutes: null, source: null };
    default: {
      const exhaustive: never = mediaType;
      return exhaustive;
    }
  }
}

export function durationLabel(candidate: Pick<UpNextCandidate, "durationMinutes" | "durationSource">): string {
  const formatted = formatMinutes(candidate.durationMinutes);
  if (!formatted) return "No duration data";
  if (candidate.durationSource === "community") return `${formatted} community estimate`;
  return formatted;
}

export function genreOptions(items: UpNextCandidate[]): string[] {
  const values = new Set<string>();
  for (const item of items) {
    for (const genre of item.genres) {
      const label = titleCaseLabel(genre) ?? genre;
      if (label) values.add(label);
    }
  }
  return [...values].sort((left, right) => left.localeCompare(right));
}

export function platformOptions(items: UpNextCandidate[]): string[] {
  return [...new Set(items.map((item) => item.platform).filter((value): value is string => Boolean(value)))].sort(
    (left, right) => left.localeCompare(right),
  );
}

function matchesGenre(item: UpNextCandidate, genre: string): boolean {
  if (!genre || genre === "all") return true;
  return item.genres.some((entry) => (titleCaseLabel(entry) ?? entry) === genre);
}

export function filterUpNext(
  items: UpNextCandidate[],
  filters: UpNextFilters,
): { matches: UpNextCandidate[]; missingDuration: number } {
  const scoped = items.filter((item) => {
    if (filters.collection !== "all" && item.mediaType !== filters.collection) return false;
    if (filters.platform !== "all" && item.platform !== filters.platform) return false;
    if (!matchesGenre(item, filters.genre)) return false;
    return true;
  });

  if (filters.maxMinutes == null) {
    return {
      matches: [...scoped].sort((left, right) => left.title.localeCompare(right.title)),
      missingDuration: scoped.filter((item) => item.durationMinutes == null).length,
    };
  }

  const missingDuration = scoped.filter((item) => item.durationMinutes == null).length;
  const matches = scoped
    .filter((item) => item.durationMinutes != null && item.durationMinutes <= filters.maxMinutes!)
    .sort(
      (left, right) =>
        (left.durationMinutes ?? 0) - (right.durationMinutes ?? 0) || left.title.localeCompare(right.title),
    );
  return { matches, missingDuration };
}

export function shortList(items: UpNextCandidate[], limit = UP_NEXT_LIST_LIMIT): UpNextCandidate[] {
  return items.slice(0, Math.max(0, limit));
}

export function pickRandom<T>(items: T[], random: () => number = Math.random): T | null {
  if (items.length === 0) return null;
  const index = Math.min(items.length - 1, Math.floor(random() * items.length));
  return items[index] ?? null;
}

export function toUpNextCandidate(input: {
  id: number;
  slug: string;
  title: string;
  mediaType: MediaType;
  status: string;
  releaseYear: number | null;
  coverUrl: string;
  platform: string | null;
  details: MediaDetails | null;
}): UpNextCandidate {
  const duration = estimateDuration(input.mediaType, input.details);
  return {
    id: input.id,
    slug: input.slug,
    title: input.title,
    mediaType: input.mediaType,
    collection: collectionLabel(input.mediaType),
    status: input.status,
    releaseYear: input.releaseYear,
    coverUrl: input.coverUrl,
    platform: input.platform,
    genres: input.details?.genres ?? [],
    durationMinutes: duration.minutes,
    durationSource: duration.source,
  };
}
