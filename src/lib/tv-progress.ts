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
  if (!firstAired) return false;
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
      const airedEpisodes = (season.episodes ?? []).filter((episode) => {
        if (episode.number == null) return false;
        const watched = watchedKeys.has(`${season.number}:${episode.number}`);
        return watched || isAiredEpisode(episode.first_aired, now);
      });
      const airedCount = season.aired_episodes ?? airedEpisodes.filter((episode) => isAiredEpisode(episode.first_aired, now)).length;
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

export function overlayBulkWatchedFlags(catalog: SeasonProgress[], bulk: SeasonProgress[]): SeasonProgress[] {
  const watched = new Set<string>();
  const bulkBySeason = new Map<number, SeasonProgress>();
  for (const season of bulk) {
    bulkBySeason.set(season.number, season);
    for (const episode of season.episodes) {
      if (episode.watched) watched.add(`${season.number}:${episode.number}`);
    }
  }

  const seenSeasons = new Set<number>();
  const seasons = catalog.map((season) => {
    seenSeasons.add(season.number);
    const episodes = season.episodes.map((episode) => ({
      ...episode,
      watched: watched.has(`${season.number}:${episode.number}`),
    }));
    const known = new Set(episodes.map((episode) => episode.number));
    for (const episode of bulkBySeason.get(season.number)?.episodes ?? []) {
      if (!episode.watched || known.has(episode.number)) continue;
      episodes.push({ number: episode.number, watched: true, title: episode.title });
    }
    episodes.sort((left, right) => left.number - right.number);
    return {
      ...season,
      episodes,
      watched: episodes.filter((episode) => episode.watched).length,
    };
  });

  for (const season of bulk) {
    if (seenSeasons.has(season.number)) continue;
    const episodes = season.episodes
      .filter((episode) => episode.watched)
      .map((episode) => ({ number: episode.number, watched: true, title: episode.title }))
      .sort((left, right) => left.number - right.number);
    if (episodes.length === 0) continue;
    seasons.push({
      number: season.number,
      watched: episodes.length,
      aired: season.aired,
      episodes,
    });
  }

  return seasons.sort((left, right) => left.number - right.number);
}

export function catalogMissingBulkEpisodes(catalog: SeasonProgress[], bulk: SeasonProgress[]): boolean {
  const seasons = new Set(catalog.map((season) => season.number));
  const keys = new Set<string>();
  for (const season of catalog) {
    for (const episode of season.episodes) {
      keys.add(`${season.number}:${episode.number}`);
    }
  }
  for (const season of bulk) {
    const watched = season.episodes.filter((episode) => episode.watched);
    if (watched.length > 0 && !seasons.has(season.number)) return true;
    for (const episode of watched) {
      if (!keys.has(`${season.number}:${episode.number}`)) return true;
    }
  }
  return false;
}

export function hasWatchedEpisodeData(seasons: SeasonProgress[] | undefined): boolean {
  return Boolean(seasons?.some((season) => season.episodes.some((episode) => episode.watched)));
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
