import { config } from "../config";
import { fetchJson } from "../http";
import { clampRating, parseDate, yearFromDate } from "../normalize";
import { upsertMediaFromSource } from "../store";
import type { MediaStatus, MediaType } from "../../db/schema";

type TraktIds = { trakt?: number; tmdb?: number; slug?: string };
type TraktMedia = {
  title?: string;
  year?: number;
  ids?: TraktIds;
  overview?: string;
};
type WatchedMovie = { last_watched_at?: string; movie?: TraktMedia; plays?: number };
type WatchedShow = {
  last_watched_at?: string;
  show?: TraktMedia;
  plays?: number;
  seasons?: Array<{ number: number; episodes?: Array<{ number: number }> }>;
};
type RatedItem = { rating?: number; rated_at?: string; movie?: TraktMedia; show?: TraktMedia };
type WatchlistItem = { listed_at?: string; movie?: TraktMedia; show?: TraktMedia };

export type ParsedTraktItem = {
  mediaType: MediaType;
  externalId: string;
  title: string;
  year: number | null;
  status: MediaStatus;
  rating: number | null;
  ratingRaw: string | null;
  completedAt: string | null;
  addedAt: string | null;
  tmdbId: number | null;
  slug: string | null;
  episodeCount: number | null;
  raw: unknown;
};

function traktHeaders(): HeadersInit {
  return {
    "Content-Type": "application/json",
    "trakt-api-version": "2",
    "trakt-api-key": config.traktClientId(),
  };
}

async function traktGet<T>(path: string): Promise<T> {
  return fetchJson<T>(`https://api.trakt.tv${path}`, { headers: traktHeaders() });
}

async function tmdbPoster(mediaType: MediaType, tmdbId: number | null): Promise<string | null> {
  const apiKey = config.tmdbApiKey();
  if (!apiKey || !tmdbId) return null;
  const kind = mediaType === "show" ? "tv" : "movie";
  try {
    const data = await fetchJson<{ poster_path?: string | null }>(
      `https://api.themoviedb.org/3/${kind}/${tmdbId}?api_key=${encodeURIComponent(apiKey)}`,
    );
    return data.poster_path ? `https://image.tmdb.org/t/p/w500${data.poster_path}` : null;
  } catch {
    return null;
  }
}

export function parseWatchedMovies(rows: WatchedMovie[]): ParsedTraktItem[] {
  return rows
    .filter((row) => row.movie?.ids?.trakt && row.movie.title)
    .map((row) => ({
      mediaType: "movie" as const,
      externalId: `movie:${row.movie?.ids?.trakt}`,
      title: row.movie?.title ?? "",
      year: row.movie?.year ?? null,
      status: "completed" as const,
      rating: null,
      ratingRaw: null,
      completedAt: parseDate(row.last_watched_at),
      addedAt: parseDate(row.last_watched_at),
      tmdbId: row.movie?.ids?.tmdb ?? null,
      slug: row.movie?.ids?.slug ?? null,
      episodeCount: null,
      raw: row,
    }));
}

export function parseWatchedShows(rows: WatchedShow[]): ParsedTraktItem[] {
  return rows
    .filter((row) => row.show?.ids?.trakt && row.show.title)
    .map((row) => {
      const episodeCount =
        row.seasons?.reduce((sum, season) => sum + (season.episodes?.length ?? 0), 0) ?? row.plays ?? null;
      return {
        mediaType: "show" as const,
        externalId: `show:${row.show?.ids?.trakt}`,
        title: row.show?.title ?? "",
        year: row.show?.year ?? null,
        status: "completed" as const,
        rating: null,
        ratingRaw: null,
        completedAt: parseDate(row.last_watched_at),
        addedAt: parseDate(row.last_watched_at),
        tmdbId: row.show?.ids?.tmdb ?? null,
        slug: row.show?.ids?.slug ?? null,
        episodeCount,
        raw: row,
      };
    });
}

export function mergeRatings(items: ParsedTraktItem[], ratings: RatedItem[]): ParsedTraktItem[] {
  const byId = new Map(items.map((item) => [item.externalId, item]));
  for (const row of ratings) {
    const media = row.movie ?? row.show;
    const type = row.movie ? "movie" : "show";
    if (!media?.ids?.trakt) continue;
    const key = `${type}:${media.ids.trakt}`;
    const existing = byId.get(key);
    const rating = row.rating ? clampRating(row.rating * 10) : null;
    if (existing) {
      existing.rating = rating;
      existing.ratingRaw = row.rating ? String(row.rating) : null;
    } else if (media.title) {
      byId.set(key, {
        mediaType: type,
        externalId: key,
        title: media.title,
        year: media.year ?? yearFromDate(row.rated_at),
        status: "completed",
        rating,
        ratingRaw: row.rating ? String(row.rating) : null,
        completedAt: parseDate(row.rated_at),
        addedAt: parseDate(row.rated_at),
        tmdbId: media.ids.tmdb ?? null,
        slug: media.ids.slug ?? null,
        episodeCount: null,
        raw: row,
      });
    }
  }
  return [...byId.values()];
}

export function mergeWatchlist(items: ParsedTraktItem[], watchlist: WatchlistItem[]): ParsedTraktItem[] {
  const byId = new Map(items.map((item) => [item.externalId, item]));
  for (const row of watchlist) {
    const media = row.movie ?? row.show;
    const type = row.movie ? "movie" : "show";
    if (!media?.ids?.trakt || !media.title) continue;
    const key = `${type}:${media.ids.trakt}`;
    if (byId.has(key)) continue;
    byId.set(key, {
      mediaType: type,
      externalId: key,
      title: media.title,
      year: media.year ?? null,
      status: "watchlist",
      rating: null,
      ratingRaw: null,
      completedAt: null,
      addedAt: parseDate(row.listed_at),
      tmdbId: media.ids.tmdb ?? null,
      slug: media.ids.slug ?? null,
      episodeCount: null,
      raw: row,
    });
  }
  return [...byId.values()];
}

export async function syncTrakt(): Promise<{ processed: number; upserted: number; skipped?: boolean; message?: string }> {
  if (!config.traktClientId()) {
    return {
      processed: 0,
      upserted: 0,
      skipped: true,
      message: "TRAKT_CLIENT_ID is not set. Trakt sync skipped.",
    };
  }

  const username = encodeURIComponent(config.traktUsername());
  const [watchedMovies, watchedShows, ratedMovies, ratedShows, watchMovies, watchShows] = await Promise.all([
    traktGet<WatchedMovie[]>(`/users/${username}/watched/movies`),
    traktGet<WatchedShow[]>(`/users/${username}/watched/shows`),
    traktGet<RatedItem[]>(`/users/${username}/ratings/movies`),
    traktGet<RatedItem[]>(`/users/${username}/ratings/shows`),
    traktGet<WatchlistItem[]>(`/users/${username}/watchlist/movies`),
    traktGet<WatchlistItem[]>(`/users/${username}/watchlist/shows`),
  ]);

  const items = mergeWatchlist(
    mergeRatings([...parseWatchedMovies(watchedMovies), ...parseWatchedShows(watchedShows)], [
      ...ratedMovies,
      ...ratedShows,
    ]),
    [...watchMovies, ...watchShows],
  );

  let upserted = 0;
  for (const item of items) {
    const poster = await tmdbPoster(item.mediaType, item.tmdbId);
    await upsertMediaFromSource({
      mediaType: item.mediaType,
      title: item.title,
      subtitle:
        item.mediaType === "show"
          ? item.episodeCount != null
            ? `TV · ${item.episodeCount} episodes`
            : "TV"
          : "Movie",
      releaseYear: item.year,
      status: item.status,
      rating: item.rating,
      completedAt: item.completedAt,
      addedAt: item.addedAt,
      primarySource: "trakt",
      source: "trakt",
      externalId: item.externalId,
      externalUrl: item.slug
        ? `https://trakt.tv/${item.mediaType === "show" ? "shows" : "movies"}/${item.slug}`
        : null,
      ratingRaw: item.ratingRaw,
      rawJson: { item: item.raw, episodeCount: item.episodeCount },
      coverUrl: poster,
    });
    upserted += 1;
  }

  return { processed: items.length, upserted };
}
