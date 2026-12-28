import { describe, expect, it } from "vitest";
import { mergeRatings, mergeTraktSyncDetails, mergeWatchlist, parseWatchedMovies } from "../src/lib/connectors/trakt";
import { compactDetails, detailsFromSourceRaw, emptyDetails, mergeDetails } from "../src/lib/details";

describe("Trakt sync details", () => {
  it("does not treat rated_at or listed_at as last watched", () => {
    const rated = mergeRatings([], [
      {
        rating: 8,
        rated_at: "2026-01-02T00:00:00.000Z",
        movie: { title: "Heat", year: 1995, ids: { trakt: 1, slug: "heat-1995" } },
      },
    ]);
    expect(rated[0]?.details?.lastWatchedAt ?? null).toBeNull();

    const listed = mergeWatchlist([], [
      {
        listed_at: "2026-01-03T00:00:00.000Z",
        movie: { title: "Heat", year: 1995, ids: { trakt: 1, slug: "heat-1995" } },
      },
    ]);
    expect(listed[0]?.details?.lastWatchedAt ?? null).toBeNull();
  });

  it("keeps hydrated season titles when the show has not changed", () => {
    const stored = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-18",
      lastUpdatedAt: "2026-12-18",
      airedEpisodes: 19,
      watchedEpisodes: 12,
      remainingEpisodes: 7,
      seasonsFetchedAt: "2026-12-20T00:00:00.000Z",
      seasons: [
        {
          number: 1,
          watched: 9,
          aired: 9,
          episodes: [{ number: 1, watched: true, title: "Good News About Hell" }],
        },
      ],
    });
    const bulk = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-18",
      lastUpdatedAt: "2026-12-18",
      airedEpisodes: 19,
      watchedEpisodes: 12,
      seasons: [
        {
          number: 1,
          watched: 9,
          aired: null,
          episodes: [{ number: 1, watched: true, title: null }],
        },
      ],
    });
    const merged = mergeTraktSyncDetails(stored, bulk);
    expect(merged?.seasons[0]?.episodes[0]?.title).toBe("Good News About Hell");
    expect(merged?.seasons[0]?.episodes[0]?.watched).toBe(true);
    expect(merged?.seasonsFetchedAt).toBe("2026-12-20T00:00:00.000Z");
  });

  it("updates watched flags from bulk even when last watched stays on the same day", () => {
    const stored = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-18",
      airedEpisodes: 19,
      bulkAiredEpisodes: 19,
      seasonsFetchedAt: "2026-12-20T00:00:00.000Z",
      seasons: [
        {
          number: 1,
          watched: 1,
          aired: 2,
          episodes: [
            { number: 1, watched: true, title: "Pilot" },
            { number: 2, watched: false, title: "Next" },
          ],
        },
      ],
    });
    const bulk = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-18",
      airedEpisodes: 19,
      bulkAiredEpisodes: 19,
      seasons: [{ number: 1, watched: 2, aired: null, episodes: [{ number: 1, watched: true, title: null }, { number: 2, watched: true, title: null }] }],
    });
    const merged = mergeTraktSyncDetails(stored, bulk);
    expect(merged?.seasons[0]?.episodes[1]?.watched).toBe(true);
    expect(merged?.seasons[0]?.episodes[1]?.title).toBe("Next");
    expect(merged?.watchedEpisodes).toBe(2);
    expect(merged?.seasonsFetchedAt).toBe("2026-12-20T00:00:00.000Z");
  });

  it("marks a hydrated watchlist show watched from the next bulk payload", () => {
    const stored = compactDetails({
      ...emptyDetails(),
      airedEpisodes: 2,
      watchedEpisodes: 0,
      remainingEpisodes: 2,
      seasonsFetchedAt: "2026-12-20T00:00:00.000Z",
      seasons: [
        {
          number: 1,
          watched: 0,
          aired: 2,
          episodes: [
            { number: 1, watched: false, title: "Pilot" },
            { number: 2, watched: false, title: "Next" },
          ],
        },
      ],
    });
    const bulk = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-21",
      airedEpisodes: 2,
      bulkAiredEpisodes: 2,
      watchedEpisodes: 1,
      seasons: [{ number: 1, watched: 1, aired: null, episodes: [{ number: 1, watched: true, title: null }] }],
    });
    const merged = mergeTraktSyncDetails(stored, bulk);
    expect(merged?.seasons[0]?.episodes[0]?.watched).toBe(true);
    expect(merged?.seasons[0]?.episodes[0]?.title).toBe("Pilot");
    expect(merged?.watchedEpisodes).toBe(1);
    expect(merged?.remainingEpisodes).toBe(1);
    expect(merged?.seasonsFetchedAt).toBe("2026-12-20T00:00:00.000Z");
  });

  it("does not treat watched episodeCount as aired episodes", () => {
    const details = detailsFromSourceRaw(
      "trakt",
      JSON.stringify({
        item: { show: { title: "Severance", aired_episodes: null } },
        episodeCount: 12,
      }),
    );
    expect(details?.airedEpisodes ?? null).toBeNull();
    expect(details?.watchedEpisodes).toBe(12);
  });

  it("keeps peopleMissing when a later patch carries emptyDetails false flags", () => {
    const stored = compactDetails({ ...emptyDetails(), peopleMissing: true, overview: "Kept." });
    const merged = mergeDetails(stored, compactDetails({ ...emptyDetails(), seasonsFetchedAt: "2026-12-20T00:00:00.000Z" }));
    expect(merged?.peopleMissing).toBe(true);
    expect(merged?.overview).toBe("Kept.");
  });

  it("keeps newly watched episodes that were missing from the old catalog", () => {
    const stored = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-18",
      airedEpisodes: 2,
      bulkAiredEpisodes: 2,
      seasonsFetchedAt: "2026-12-20T00:00:00.000Z",
      seasons: [
        {
          number: 1,
          watched: 1,
          aired: 2,
          episodes: [{ number: 1, watched: true, title: "Pilot" }],
        },
      ],
    });
    const bulk = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-21",
      airedEpisodes: 2,
      bulkAiredEpisodes: 2,
      seasons: [
        {
          number: 1,
          watched: 2,
          aired: null,
          episodes: [
            { number: 1, watched: true, title: null },
            { number: 2, watched: true, title: null },
          ],
        },
      ],
    });
    const merged = mergeTraktSyncDetails(stored, bulk);
    expect(merged?.seasons[0]?.episodes.map((episode) => episode.number)).toEqual([1, 2]);
    expect(merged?.seasons[0]?.episodes[1]?.watched).toBe(true);
    expect(merged?.seasons[0]?.episodes[0]?.title).toBe("Pilot");
    expect(merged?.seasonsFetchedAt ?? null).toBeNull();
  });

  it("does not mark a show changed when catalog aired counts disagree with bulk", () => {
    const stored = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-18",
      lastUpdatedAt: "2026-12-18",
      airedEpisodes: 20,
      bulkAiredEpisodes: 19,
      seasonsFetchedAt: "2026-12-20T00:00:00.000Z",
      seasons: [
        {
          number: 1,
          watched: 9,
          aired: 9,
          episodes: [{ number: 1, watched: true, title: "Good News About Hell" }],
        },
      ],
    });
    const bulk = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-18",
      lastUpdatedAt: "2026-12-18",
      airedEpisodes: 19,
      bulkAiredEpisodes: 19,
      seasons: [
        {
          number: 1,
          watched: 9,
          aired: null,
          episodes: [{ number: 1, watched: true, title: null }],
        },
      ],
    });
    const merged = mergeTraktSyncDetails(stored, bulk);
    expect(merged?.seasonsFetchedAt).toBe("2026-12-20T00:00:00.000Z");
    expect(merged?.airedEpisodes).toBe(20);
    expect(merged?.seasons[0]?.episodes[0]?.title).toBe("Good News About Hell");
  });

  it("still parses watched movies", () => {
    const items = parseWatchedMovies([
      { last_watched_at: "2024-05-01T00:00:00.000Z", movie: { title: "Heat", year: 1995, ids: { trakt: 1 } } },
    ]);
    expect(items[0]?.details?.lastWatchedAt).toBe("2024-05-01");
  });
});
