import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../../db";
import { config } from "../config";
import { fetchJson, retryWaitMs, sleep } from "../http";
import { forceRefreshTraktAccessToken, getValidTraktAccessToken } from "../oauth-tokens";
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

const TRAKT_PAGE_LIMIT = 100;
const TRAKT_PAGE_DELAY_MS = 150;
const TRAKT_MAX_RETRIES = 5;
const MAX_PAGES = 100;

function traktHeaders(accessToken?: string | null): HeadersInit {
  return {
    "Content-Type": "application/json",
    "trakt-api-version": "2",
    "trakt-api-key": config.traktClientId(),
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
}

function traktPageUrl(path: string, page: number, limit: number): string {
  const url = new URL(path, "https://api.trakt.tv");
  url.searchParams.set("page", String(page));
  url.searchParams.set("limit", String(limit));
  return url.toString();
}

async function traktFetch(url: string, accessToken?: string | null): Promise<Response> {
  for (let attempt = 0; attempt < TRAKT_MAX_RETRIES; attempt += 1) {
    const response = await fetch(url, { headers: traktHeaders(accessToken) });
    if (response.status !== 429) {
      if (!response.ok) {
        throw new Error(`Request failed (${response.status}) for ${url}`);
      }
      return response;
    }
    if (attempt === TRAKT_MAX_RETRIES - 1) {
      throw new Error(`Request failed (429) for ${url}`);
    }
    await sleep(retryWaitMs(response.headers.get("retry-after"), 500 * 2 ** attempt));
  }
  throw new Error(`Request failed (429) for ${url}`);
}

export async function traktGetAllPages<T>(path: string, accessToken?: string | null): Promise<T[]> {
  const items: T[] = [];
  let page = 1;
  let pageCount = 1;

  while (page <= pageCount) {
    if (page > MAX_PAGES) {
      console.warn(`Trakt pagination capped at ${MAX_PAGES} pages for ${path}`);
      break;
    }
    const response = await traktFetch(traktPageUrl(path, page, TRAKT_PAGE_LIMIT), accessToken);
    const rows = (await response.json()) as T[];
    if (!Array.isArray(rows) || rows.length === 0) break;
    items.push(...rows);

    const headerCount = Number(response.headers.get("x-pagination-page-count") ?? "");
    if (Number.isFinite(headerCount) && headerCount > 0) {
      pageCount = headerCount;
    } else {
      pageCount = rows.length < TRAKT_PAGE_LIMIT ? page : page + 1;
    }

    if (pageCount > MAX_PAGES) {
      console.warn(`Trakt pagination capped at ${MAX_PAGES} pages for ${path}`);
      pageCount = MAX_PAGES;
    }

    if (page >= pageCount) break;
    page += 1;
    await sleep(TRAKT_PAGE_DELAY_MS);
  }

  return items;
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

function hasReadyCachedCover(externalId: string): boolean {
  const db = getDb();
  const source = db
    .select()
    .from(schema.sourceRecords)
    .where(and(eq(schema.sourceRecords.source, "trakt"), eq(schema.sourceRecords.externalId, externalId)))
    .get();
  if (!source) return false;
  const item = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.id, source.mediaItemId)).get();
  if (!item?.coverImageId) return false;
  const image = db.select().from(schema.cachedImages).where(eq(schema.cachedImages.id, item.coverImageId)).get();
  // Successful cache rows are stored as "ready" after the WebP variants are written.
  return image?.status === "ready";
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
  const fetchLibrary = async (accessToken: string | null) => {
    const paths = accessToken
      ? {
          watchedMovies: "/sync/watched/movies",
          watchedShows: "/sync/watched/shows",
          ratedMovies: "/sync/ratings/movies",
          ratedShows: "/sync/ratings/shows",
          watchMovies: "/sync/watchlist/movies",
          watchShows: "/sync/watchlist/shows",
        }
      : {
          watchedMovies: `/users/${username}/watched/movies`,
          watchedShows: `/users/${username}/watched/shows`,
          ratedMovies: `/users/${username}/ratings/movies`,
          ratedShows: `/users/${username}/ratings/shows`,
          watchMovies: `/users/${username}/watchlist/movies`,
          watchShows: `/users/${username}/watchlist/shows`,
        };
    return Promise.all([
      traktGetAllPages<WatchedMovie>(paths.watchedMovies, accessToken),
      traktGetAllPages<WatchedShow>(paths.watchedShows, accessToken),
      traktGetAllPages<RatedItem>(paths.ratedMovies, accessToken),
      traktGetAllPages<RatedItem>(paths.ratedShows, accessToken),
      traktGetAllPages<WatchlistItem>(paths.watchMovies, accessToken),
      traktGetAllPages<WatchlistItem>(paths.watchShows, accessToken),
    ]);
  };

  let accessToken = await getValidTraktAccessToken();
  let watchedMovies: WatchedMovie[];
  let watchedShows: WatchedShow[];
  let ratedMovies: RatedItem[];
  let ratedShows: RatedItem[];
  let watchMovies: WatchlistItem[];
  let watchShows: WatchlistItem[];
  try {
    [watchedMovies, watchedShows, ratedMovies, ratedShows, watchMovies, watchShows] = await fetchLibrary(accessToken);
  } catch (error) {
    const unauthorized = error instanceof Error && error.message.includes("(401)");
    if (!accessToken || !unauthorized) throw error;
    accessToken = await forceRefreshTraktAccessToken();
    try {
      [watchedMovies, watchedShows, ratedMovies, ratedShows, watchMovies, watchShows] = await fetchLibrary(accessToken);
    } catch (retryError) {
      const retryUnauthorized = retryError instanceof Error && retryError.message.includes("(401)");
      if (!retryUnauthorized) throw retryError;
      [watchedMovies, watchedShows, ratedMovies, ratedShows, watchMovies, watchShows] = await fetchLibrary(null);
    }
  }

  const items = mergeWatchlist(
    mergeRatings([...parseWatchedMovies(watchedMovies), ...parseWatchedShows(watchedShows)], [
      ...ratedMovies,
      ...ratedShows,
    ]),
    [...watchMovies, ...watchShows],
  );

  let upserted = 0;
  for (const item of items) {
    const poster = hasReadyCachedCover(item.externalId) ? null : await tmdbPoster(item.mediaType, item.tmdbId);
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
