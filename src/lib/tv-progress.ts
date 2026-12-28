import type { MediaStatus } from "../db/schema";

export type TraktWatchedEpisode = {
  number?: number;
  plays?: number;
  last_watched_at?: string;
  title?: string;
};

export type TraktWatchedSeason = {
  number: number;
  episodes?: TraktWatchedEpisode[];
};

export type SeasonProgress = {
  number: number;
  watched: number;
  aired: number | null;
  episodes: Array<{ number: number; watched: boolean; title: string | null }>;
};

export type ShowProgress = {
  airedEpisodes: number | null;
  watchedEpisodes: number;
  remainingEpisodes: number | null;
  seasons: SeasonProgress[];
};

export function isSpecialSeason(seasonNumber: number): boolean {
  return seasonNumber === 0;
}

export function watchedRegularEpisodeCount(seasons: TraktWatchedSeason[] | undefined): number {
  if (!seasons) return 0;
  return seasons
    .filter((season) => !isSpecialSeason(season.number))
    .reduce((sum, season) => sum + (season.episodes?.filter((episode) => episode.number != null).length ?? 0), 0);
}

export function buildShowProgress(
  seasons: TraktWatchedSeason[] | undefined,
  airedEpisodes: number | null,
): ShowProgress {
  const normalized: SeasonProgress[] = (seasons ?? [])
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((season) => {
      const episodes = (season.episodes ?? [])
        .filter((episode) => episode.number != null)
        .map((episode) => ({
          number: episode.number as number,
          watched: true,
          title: episode.title ?? null,
        }))
        .sort((a, b) => a.number - b.number);
      return {
        number: season.number,
        watched: episodes.length,
        aired: null,
        episodes,
      };
    });

  const watchedEpisodes = watchedRegularEpisodeCount(seasons);
  const remainingEpisodes =
    airedEpisodes != null && airedEpisodes >= 0 ? Math.max(airedEpisodes - watchedEpisodes, 0) : null;

  return {
    airedEpisodes,
    watchedEpisodes,
    remainingEpisodes,
    seasons: normalized,
  };
}

export function mergeWatchedProgress(
  bulk: ShowProgress,
  remote: {
    aired?: number;
    completed?: number;
    seasons?: Array<{
      number: number;
      aired?: number;
      completed?: number;
      episodes?: Array<{ number: number; completed?: boolean; title?: string }>;
    }>;
  },
): ShowProgress {
  const seasons: SeasonProgress[] = (remote.seasons ?? [])
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((season) => {
      const episodes = (season.episodes ?? [])
        .map((episode) => ({
          number: episode.number,
          watched: Boolean(episode.completed),
          title: episode.title ?? null,
        }))
        .sort((a, b) => a.number - b.number);
      return {
        number: season.number,
        watched: season.completed ?? episodes.filter((episode) => episode.watched).length,
        aired: season.aired ?? (episodes.length || null),
        episodes,
      };
    });

  const airedEpisodes = remote.aired ?? bulk.airedEpisodes;
  const watchedEpisodes =
    remote.completed ??
    seasons
      .filter((season) => !isSpecialSeason(season.number))
      .reduce((sum, season) => sum + season.watched, 0);
  const remainingEpisodes =
    airedEpisodes != null && airedEpisodes >= 0 ? Math.max(airedEpisodes - watchedEpisodes, 0) : bulk.remainingEpisodes;

  return {
    airedEpisodes,
    watchedEpisodes,
    remainingEpisodes,
    seasons: seasons.length > 0 ? seasons : bulk.seasons,
  };
}

export function tvShowWatchStatus(input: {
  airedEpisodes: number | null;
  watchedRegular: number;
  hasProgress: boolean;
}): MediaStatus {
  if (!input.hasProgress) {
    return "completed";
  }
  if (input.airedEpisodes != null && input.airedEpisodes > 0) {
    return input.watchedRegular >= input.airedEpisodes ? "completed" : "watching";
  }
  return input.watchedRegular > 0 ? "watching" : "watchlist";
}
