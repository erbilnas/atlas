import { describe, expect, it } from "vitest";
import {
  buildShowProgress,
  overlaySeasonCatalog,
  tvShowWatchStatus,
  watchedRegularEpisodeCount,
} from "../src/lib/tv-progress";

describe("TV show progress", () => {
  it("ignores specials when counting watched episodes", () => {
    const seasons = [
      { number: 0, episodes: [{ number: 1 }, { number: 2 }] },
      { number: 1, episodes: [{ number: 1 }, { number: 2 }, { number: 3 }] },
    ];
    expect(watchedRegularEpisodeCount(seasons)).toBe(3);
  });

  it("marks a TV show completed only when every aired episode is watched", () => {
    expect(
      tvShowWatchStatus({ airedEpisodes: 10, watchedRegular: 10, hasProgress: true }),
    ).toBe("completed");
    expect(
      tvShowWatchStatus({ airedEpisodes: 10, watchedRegular: 7, hasProgress: true }),
    ).toBe("watching");
  });

  it("uses in progress when aired totals are missing but episodes were watched", () => {
    expect(
      tvShowWatchStatus({ airedEpisodes: null, watchedRegular: 4, hasProgress: true }),
    ).toBe("watching");
  });

  it("keeps watched shows completed when season progress is absent", () => {
    expect(
      tvShowWatchStatus({ airedEpisodes: 19, watchedRegular: 0, hasProgress: false }),
    ).toBe("completed");
  });

  it("builds a season breakdown and remaining count", () => {
    const progress = buildShowProgress(
      [
        { number: 1, episodes: [{ number: 1 }, { number: 2 }] },
        { number: 2, episodes: [{ number: 1 }] },
      ],
      8,
    );
    expect(progress.watchedEpisodes).toBe(3);
    expect(progress.remainingEpisodes).toBe(5);
    expect(progress.seasons).toHaveLength(2);
  });

  it("overlays watched numbers onto season catalogs and skips empty or unaired seasons", () => {
    const watched = buildShowProgress([{ number: 1, episodes: [{ number: 1 }] }], 2).seasons;
    const progress = overlaySeasonCatalog(
      watched,
      [
        {
          number: 1,
          episode_count: 2,
          aired_episodes: 2,
          episodes: [
            { number: 1, title: "Pilot", first_aired: "2022-01-01T00:00:00.000Z" },
            { number: 2, title: "Next", first_aired: "2022-01-08T00:00:00.000Z" },
            { number: 3, title: "Later", first_aired: "2099-01-01T00:00:00.000Z" },
            { number: 4, title: "TBA", first_aired: null },
          ],
        },
        { number: 3, episode_count: 0, aired_episodes: 0, episodes: [] },
      ],
      new Date("2026-12-28T00:00:00.000Z"),
    );
    expect(progress.seasons).toHaveLength(1);
    expect(progress.watchedEpisodes).toBe(1);
    expect(progress.remainingEpisodes).toBe(1);
    expect(progress.seasons[0]?.episodes.map((episode) => episode.title)).toEqual(["Pilot", "Next"]);
    expect(progress.seasons[0]?.episodes[1]?.watched).toBe(false);
  });

  it("keeps a watched episode even when first_aired is null", () => {
    const watched = buildShowProgress([{ number: 1, episodes: [{ number: 2 }] }], 1).seasons;
    const progress = overlaySeasonCatalog(
      watched,
      [
        {
          number: 1,
          episode_count: 2,
          aired_episodes: 1,
          episodes: [
            { number: 1, title: "Pilot", first_aired: "2022-01-01T00:00:00.000Z" },
            { number: 2, title: "TBA", first_aired: null },
          ],
        },
      ],
      new Date("2026-12-28T00:00:00.000Z"),
    );
    expect(progress.seasons[0]?.episodes.map((episode) => episode.number)).toEqual([1, 2]);
    expect(progress.seasons[0]?.episodes[1]?.watched).toBe(true);
  });
});
