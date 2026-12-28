import { describe, expect, it } from "vitest";
import { mergeRatings, mergeTraktSyncDetails, mergeWatchlist, parseWatchedMovies } from "../src/lib/connectors/trakt";
import { compactDetails, emptyDetails } from "../src/lib/details";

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
    expect(merged?.seasonsFetchedAt).toBe("2026-12-20T00:00:00.000Z");
  });

  it("refreshes hydrated seasons when last watched changes", () => {
    const stored = compactDetails({
      ...emptyDetails(),
      lastWatchedAt: "2026-12-18",
      airedEpisodes: 19,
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
      lastWatchedAt: "2026-12-21",
      airedEpisodes: 19,
      seasons: [{ number: 1, watched: 2, aired: null, episodes: [{ number: 1, watched: true, title: null }, { number: 2, watched: true, title: null }] }],
    });
    const merged = mergeTraktSyncDetails(stored, bulk);
    expect(merged?.seasons[0]?.episodes[1]?.watched).toBe(true);
    expect(merged?.seasons[0]?.episodes[1]?.title).toBe("Next");
    expect(merged?.seasonsFetchedAt ?? null).toBeNull();
  });

  it("still parses watched movies", () => {
    const items = parseWatchedMovies([
      { last_watched_at: "2024-05-01T00:00:00.000Z", movie: { title: "Heat", year: 1995, ids: { trakt: 1 } } },
    ]);
    expect(items[0]?.details?.lastWatchedAt).toBe("2024-05-01");
  });
});
