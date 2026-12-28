import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../../db";
import { config } from "../config";
import { compactDetails, emptyDetails, mergeDetails, parseDetailsJson, serializeDetails, type MediaDetails, type PersonCredit } from "../details";
import { fetchJson, retryWaitMs, sleep } from "../http";
import { forceRefreshTraktAccessToken, getValidTraktAccessToken } from "../oauth-tokens";
import { clampRating, parseDate, yearFromDate } from "../normalize";
import { upsertMediaFromSource } from "../store";
import { plainText } from "../text";
import {
  buildShowProgress,
  mergeWatchedProgress,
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
};
type WatchedMovie = { last_watched_at?: string; movie?: TraktMedia; plays?: number };
type WatchedShow = {
  last_watched_at?: string;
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

const HYDRATE_BUDGET = 40;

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
          airedEpisodes: progress.airedEpisodes,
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
        details: mediaDetails(media, { lastWatchedAt: parseDate(row.rated_at) }),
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
      details: mediaDetails(media, { lastWatchedAt: parseDate(row.listed_at) }),
      raw: row,
    });
  }
  return [...byId.values()];
}

function peopleFromPayload(payload: unknown): { cast: PersonCredit[]; crew: PersonCredit[] } {
  const body = payload && typeof payload === "object" ? (payload as { cast?: unknown; crew?: unknown }) : {};
  const cast = Array.isArray(body.cast)
    ? body.cast
        .map((entry) => {
          const row = entry as { person?: { name?: string }; characters?: string[]; character?: string };
          const name = plainText(row.person?.name);
          if (!name) return null;
          const role = plainText(row.characters?.[0] ?? row.character);
          return { name, role };
        })
        .filter((entry): entry is PersonCredit => Boolean(entry))
        .slice(0, 8)
    : [];
  const crewRoot = body.crew && typeof body.crew === "object" ? (body.crew as Record<string, unknown>) : {};
  const crew: PersonCredit[] = [];
  for (const department of ["directing", "writing", "created by"]) {
    const members = crewRoot[department];
    if (!Array.isArray(members)) continue;
    for (const member of members) {
      const row = member as { person?: { name?: string }; jobs?: string[]; job?: string };
      const name = plainText(row.person?.name);
      if (!name) continue;
      crew.push({ name, role: plainText(row.jobs?.[0] ?? row.job ?? department) });
      if (crew.length >= 6) return { cast, crew };
    }
  }
  return { cast, crew };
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

async function hydrateTraktDetails(items: ParsedTraktItem[], accessToken: string | null): Promise<void> {
  const pending = items.filter((item) => {
    const stored = storedDetails(item.externalId);
    const merged = mergeDetails(stored, item.details);
    item.details = merged;
    return !merged?.peopleFetchedAt || (item.mediaType === "show" && item.status === "watching" && !merged.progressFetchedAt);
  });

  let used = 0;
  for (const item of pending) {
    if (used >= HYDRATE_BUDGET) break;
    const id = item.slug ?? item.externalId.split(":")[1];
    if (!id) continue;
    const kind = item.mediaType === "show" ? "shows" : "movies";
    try {
      if (!item.details?.peopleFetchedAt) {
        const people = await traktFetch(`https://api.trakt.tv/${kind}/${id}/people`, accessToken);
        const credits = peopleFromPayload(await people.json());
        item.details = mergeDetails(item.details, compactDetails({
          ...emptyDetails(),
          cast: credits.cast,
          crew: credits.crew,
          peopleFetchedAt: new Date().toISOString(),
        }));
        used += 1;
        await sleep(TRAKT_PAGE_DELAY_MS);
      }
      if (
        used < HYDRATE_BUDGET &&
        item.mediaType === "show" &&
        item.status === "watching" &&
        !item.details?.progressFetchedAt
      ) {
        const progressResponse = await traktFetch(`https://api.trakt.tv/shows/${id}/progress/watched`, accessToken);
        const body = (await progressResponse.json()) as Parameters<typeof mergeWatchedProgress>[1];
        const current = item.details ?? emptyDetails();
        const mergedProgress = mergeWatchedProgress(
          {
            airedEpisodes: current.airedEpisodes,
            watchedEpisodes: current.watchedEpisodes ?? 0,
            remainingEpisodes: current.remainingEpisodes,
            seasons: current.seasons,
          },
          body,
        );
        const nextStatus = tvShowWatchStatus({
          airedEpisodes: mergedProgress.airedEpisodes,
          watchedRegular: mergedProgress.watchedEpisodes,
          hasProgress: true,
        });
        item.status = nextStatus;
        item.completedAt = nextStatus === "completed" ? item.details?.lastWatchedAt ?? item.completedAt : null;
        item.episodeCount = mergedProgress.watchedEpisodes || item.episodeCount;
        item.details = mergeDetails(
          item.details,
          compactDetails({
            ...emptyDetails(),
            airedEpisodes: mergedProgress.airedEpisodes,
            watchedEpisodes: mergedProgress.watchedEpisodes,
            remainingEpisodes: mergedProgress.remainingEpisodes,
            seasons: mergedProgress.seasons,
            progressFetchedAt: new Date().toISOString(),
          }),
        );
        used += 1;
        await sleep(TRAKT_PAGE_DELAY_MS);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("(401)") || message.includes("(403)") || message.includes("(404)")) continue;
      console.warn(`Trakt detail fetch skipped for ${item.externalId}: ${message}`);
    }
  }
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

  await hydrateTraktDetails(items, accessToken);

  let upserted = 0;
  for (const item of items) {
    const poster = hasReadyCachedCover(item.externalId) ? null : await tmdbPoster(item.mediaType, item.tmdbId);
    const details = mergeDetails(storedDetails(item.externalId), item.details);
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

  return { processed: items.length, upserted };
}
