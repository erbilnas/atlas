import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../../db";
import { config } from "../config";
import { compactDetails, emptyDetails, mergeDetails, parseDetailsJson, serializeDetails, type MediaDetails } from "../details";
import { fetchJson, retryWaitMs, sleep } from "../http";
import { forceRefreshTraktAccessToken, getValidTraktAccessToken } from "../oauth-tokens";
import { clampRating, parseDate, yearFromDate } from "../normalize";
import { upsertMediaFromSource } from "../store";
import { plainText } from "../text";
import { backfillTraktDetails } from "../trakt-hydrate";
import {
  buildShowProgress,
  catalogMissingBulkEpisodes,
  hasWatchedEpisodeData,
  overlayBulkWatchedFlags,
  tvShowWatchStatus,
  type TraktWatchedSeason,
} from "../tv-progress";
import type { MediaStatus, MediaType } from "../../db/schema";

type TraktIds = { trakt?: number; tmdb?: number; slug?: string };
type TraktMedia = {
  title?: string;
  year?: number;
  ids?: TraktIds;
  overview?: string;
  runtime?: number;
  certification?: string;
  network?: string;
  country?: string;
  language?: string;
  trailer?: string;
  homepage?: string;
  status?: string;
  rating?: number;
  votes?: number;
  genres?: string[];
  released?: string;
  first_aired?: string;
  aired_episodes?: number;
  updated_at?: string;
};
type WatchedMovie = { last_watched_at?: string; last_updated_at?: string; movie?: TraktMedia; plays?: number };
type WatchedShow = {
  last_watched_at?: string;
  last_updated_at?: string;
  show?: TraktMedia;
  plays?: number;
  seasons?: TraktWatchedSeason[];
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
  details: MediaDetails | null;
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

function withExtended(path: string, extended: string): string {
  const url = new URL(path, "https://api.trakt.tv");
  if (!url.searchParams.has("extended")) url.searchParams.set("extended", extended);
  return `${url.pathname}${url.search}`;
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

function mediaDetails(media: TraktMedia | undefined, extra: Partial<MediaDetails> = {}): MediaDetails | null {
  if (!media) return null;
  return compactDetails({
    ...emptyDetails(),
    overview: plainText(media.overview),
    genres: (media.genres ?? []).map((genre) => plainText(genre)).filter((genre): genre is string => Boolean(genre)),
    runtimeMinutes: media.runtime && media.runtime > 0 ? media.runtime : null,
    network: plainText(media.network),
    certification: plainText(media.certification),
    country: plainText(media.country),
    language: plainText(media.language),
    trailer: media.trailer && media.trailer.startsWith("http") ? media.trailer : null,
    communityRating: typeof media.rating === "number" ? media.rating : null,
    votes: typeof media.votes === "number" ? media.votes : null,
    releaseDate: parseDate(media.released ?? media.first_aired),
    airStatus: plainText(media.status),
    airedEpisodes: typeof media.aired_episodes === "number" ? media.aired_episodes : null,
    lastUpdatedAt: parseDate(media.updated_at),
    ...extra,
  });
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
      details: mediaDetails(row.movie, {
        plays: row.plays ?? null,
        lastWatchedAt: parseDate(row.last_watched_at),
        lastUpdatedAt: parseDate(row.last_updated_at) ?? parseDate(row.movie?.updated_at),
      }),
      raw: row,
    }));
}

export function parseWatchedShows(rows: WatchedShow[]): ParsedTraktItem[] {
  return rows
    .filter((row) => row.show?.ids?.trakt && row.show.title)
    .map((row) => {
      const aired = typeof row.show?.aired_episodes === "number" ? row.show.aired_episodes : null;
      const progress = buildShowProgress(row.seasons, aired);
      const hasProgress = Boolean(row.seasons && row.seasons.length > 0);
      const status = tvShowWatchStatus({
        airedEpisodes: aired,
        watchedRegular: progress.watchedEpisodes,
        hasProgress,
      });
      return {
        mediaType: "show" as const,
        externalId: `show:${row.show?.ids?.trakt}`,
        title: row.show?.title ?? "",
        year: row.show?.year ?? null,
        status,
        rating: null,
        ratingRaw: null,
        completedAt: status === "completed" ? parseDate(row.last_watched_at) : null,
        addedAt: parseDate(row.last_watched_at),
        tmdbId: row.show?.ids?.tmdb ?? null,
        slug: row.show?.ids?.slug ?? null,
        episodeCount: progress.watchedEpisodes || null,
        details: mediaDetails(row.show, {
          plays: row.plays ?? null,
          lastWatchedAt: parseDate(row.last_watched_at),
          lastUpdatedAt: parseDate(row.last_updated_at) ?? parseDate(row.show?.updated_at),
          airedEpisodes: progress.airedEpisodes,
          bulkAiredEpisodes: progress.airedEpisodes,
          watchedEpisodes: progress.watchedEpisodes,
          remainingEpisodes: progress.remainingEpisodes,
          seasons: progress.seasons,
        }),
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
      existing.details = mergeDetails(existing.details, mediaDetails(media));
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
        details: mediaDetails(media),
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
    const existing = byId.get(key);
    if (existing) {
      existing.details = mergeDetails(existing.details, mediaDetails(media));
      continue;
    }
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
      details: mediaDetails(media),
      raw: row,
    });
  }
  return [...byId.values()];
}

function storedDetails(externalId: string): MediaDetails | null {
  const db = getDb();
  const source = db
    .select()
    .from(schema.sourceRecords)
    .where(and(eq(schema.sourceRecords.source, "trakt"), eq(schema.sourceRecords.externalId, externalId)))
    .get();
  if (!source) return null;
  const item = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.id, source.mediaItemId)).get();
  return parseDetailsJson(item?.detailsJson);
}

function catalogNeedsRefresh(stored: MediaDetails, bulk: MediaDetails): boolean {
  if (
    bulk.airedEpisodes != null &&
    stored.bulkAiredEpisodes != null &&
    bulk.airedEpisodes !== stored.bulkAiredEpisodes
  ) {
    return true;
  }
  return catalogMissingBulkEpisodes(stored.seasons, bulk.seasons);
}

function regularWatchedCount(seasons: MediaDetails["seasons"]): number {
  return seasons.filter((season) => season.number !== 0).reduce((sum, season) => sum + season.watched, 0);
}

export function mergeTraktSyncDetails(stored: MediaDetails | null, bulk: MediaDetails | null): MediaDetails | null {
  if (!stored) return bulk;
  if (!bulk) return stored;
  const merged = mergeDetails(stored, bulk);
  if (!merged) return bulk;
  if (stored.seasonsFetchedAt && stored.seasons.length > 0) {
    const seasons = overlayBulkWatchedFlags(stored.seasons, bulk.seasons);
    const watchedEpisodes = regularWatchedCount(seasons);
    const airedEpisodes = stored.airedEpisodes ?? merged.airedEpisodes;
    const refresh = catalogNeedsRefresh(stored, bulk);
    return compactDetails({
      ...merged,
      seasons,
      airedEpisodes,
      watchedEpisodes,
      remainingEpisodes: airedEpisodes != null ? Math.max(airedEpisodes - watchedEpisodes, 0) : merged.remainingEpisodes,
      seasonsFetchedAt: refresh ? null : stored.seasonsFetchedAt,
      seasonsMissing: refresh ? false : stored.seasonsMissing,
      peopleFetchedAt: stored.peopleFetchedAt ?? merged.peopleFetchedAt,
      peoplePrincipalAt: stored.peoplePrincipalAt ?? merged.peoplePrincipalAt,
      peopleMissing: stored.peopleMissing,
      overviewFetchedAt: stored.overviewFetchedAt ?? merged.overviewFetchedAt,
      overviewMissing: merged.overview ? false : stored.overviewMissing || merged.overviewMissing,
      overview: merged.overview ?? stored.overview,
      bulkAiredEpisodes: bulk.airedEpisodes ?? stored.bulkAiredEpisodes,
      cast: stored.cast.length > 0 ? stored.cast : merged.cast,
      crew: stored.crew.length > 0 ? stored.crew : merged.crew,
    });
  }
  return compactDetails({
    ...merged,
    peopleFetchedAt: stored.peopleFetchedAt ?? merged.peopleFetchedAt,
    peoplePrincipalAt: stored.peoplePrincipalAt ?? merged.peoplePrincipalAt,
    peopleMissing: stored.peopleMissing || merged.peopleMissing,
    seasonsMissing: stored.seasonsMissing || merged.seasonsMissing,
    overviewFetchedAt: stored.overviewFetchedAt ?? merged.overviewFetchedAt,
    overviewMissing: merged.overview ? false : stored.overviewMissing || merged.overviewMissing,
    overview: merged.overview ?? stored.overview,
    bulkAiredEpisodes: bulk.airedEpisodes ?? stored.bulkAiredEpisodes,
  });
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
          watchedMovies: withExtended("/sync/watched/movies", "full"),
          watchedShows: withExtended("/sync/watched/shows", "full,progress"),
          ratedMovies: withExtended("/sync/ratings/movies", "full"),
          ratedShows: withExtended("/sync/ratings/shows", "full"),
          watchMovies: withExtended("/sync/watchlist/movies", "full"),
          watchShows: withExtended("/sync/watchlist/shows", "full"),
        }
      : {
          watchedMovies: withExtended(`/users/${username}/watched/movies`, "full"),
          watchedShows: withExtended(`/users/${username}/watched/shows`, "full,progress"),
          ratedMovies: withExtended(`/users/${username}/ratings/movies`, "full"),
          ratedShows: withExtended(`/users/${username}/ratings/shows`, "full"),
          watchMovies: withExtended(`/users/${username}/watchlist/movies`, "full"),
          watchShows: withExtended(`/users/${username}/watchlist/shows`, "full"),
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
    const stored = storedDetails(item.externalId);
    const details = mergeTraktSyncDetails(stored, item.details);
    if (
      item.mediaType === "show" &&
      details?.seasonsFetchedAt &&
      hasWatchedEpisodeData(item.details?.seasons)
    ) {
      const nextStatus = tvShowWatchStatus({
        airedEpisodes: details.airedEpisodes,
        watchedRegular: details.watchedEpisodes ?? 0,
        hasProgress: true,
      });
      item.status = nextStatus;
      item.completedAt = nextStatus === "completed" ? details.lastWatchedAt ?? item.completedAt : null;
      item.episodeCount = details.watchedEpisodes ?? item.episodeCount;
    }
    await upsertMediaFromSource({
      mediaType: item.mediaType,
      title: item.title,
      subtitle:
        item.mediaType === "show"
          ? item.episodeCount != null
            ? `TV show · ${item.episodeCount} episodes watched`
            : "TV show"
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
      detailsJson: serializeDetails(details),
      coverUrl: poster,
    });
    upserted += 1;
  }

  await backfillTraktDetails();

  return { processed: items.length, upserted };
}
