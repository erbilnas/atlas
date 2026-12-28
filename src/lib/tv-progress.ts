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

export type TraktSeasonCatalog = {
  number: number;
  episode_count?: number;
  aired_episodes?: number;
  episodes?: Array<{
    number?: number;
    title?: string;
    first_aired?: string | null;
  }>;
};

function isAiredEpisode(firstAired: string | null | undefined, now = new Date()): boolean {
  if (!firstAired) return true;
  const airedAt = Date.parse(firstAired);
  return Number.isNaN(airedAt) || airedAt <= now.getTime();
}

export function overlaySeasonCatalog(
  watched: SeasonProgress[],
  catalog: TraktSeasonCatalog[],
  now = new Date(),
): ShowProgress {
  const watchedKeys = new Set<string>();
  for (const season of watched) {
    for (const episode of season.episodes) {
      if (episode.watched) watchedKeys.add(`${season.number}:${episode.number}`);
    }
  }

  const seasons: SeasonProgress[] = catalog
    .slice()
    .sort((a, b) => a.number - b.number)
    .flatMap((season) => {
      const airedEpisodes = (season.episodes ?? []).filter(
        (episode) => episode.number != null && isAiredEpisode(episode.first_aired, now),
      );
      const airedCount = season.aired_episodes ?? airedEpisodes.length;
      if ((season.episode_count ?? airedEpisodes.length) <= 0 && airedCount <= 0) return [];
      if (airedCount <= 0 && airedEpisodes.length === 0) return [];
      const episodes = airedEpisodes
        .map((episode) => ({
          number: episode.number as number,
          watched: watchedKeys.has(`${season.number}:${episode.number}`),
          title: episode.title ?? null,
        }))
        .sort((a, b) => a.number - b.number);
      return [
        {
          number: season.number,
          watched: episodes.filter((episode) => episode.watched).length,
          aired: airedCount || episodes.length,
          episodes,
        },
      ];
    });

  const regular = seasons.filter((season) => !isSpecialSeason(season.number));
  const watchedEpisodes = regular.reduce((sum, season) => sum + season.watched, 0);
  const airedEpisodes = regular.reduce((sum, season) => sum + (season.aired ?? 0), 0);
  return {
    airedEpisodes: airedEpisodes || null,
    watchedEpisodes,
    remainingEpisodes: airedEpisodes ? Math.max(airedEpisodes - watchedEpisodes, 0) : null,
    seasons,
  };
}

export function overlayWatchedFlags(catalog: SeasonProgress[], watched: SeasonProgress[]): SeasonProgress[] {
  const keys = new Set<string>();
  for (const season of watched) {
    for (const episode of season.episodes) {
      if (episode.watched) keys.add(`${season.number}:${episode.number}`);
    }
  }
  return catalog.map((season) => {
    const episodes = season.episodes.map((episode) => ({
      ...episode,
      watched: keys.has(`${season.number}:${episode.number}`),
    }));
    return {
      ...season,
      episodes,
      watched: episodes.filter((episode) => episode.watched).length,
    };
  });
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
