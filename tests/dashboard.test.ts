import { describe, expect, it } from "vitest";
import { aggregateDashboard } from "../src/lib/dashboard";
import { serializeDetails, emptyDetails, compactDetails } from "../src/lib/details";

describe("dashboard aggregation", () => {
  it("counts collections, statuses, ratings, months, pages, and genres from stored rows", () => {
    const stats = aggregateDashboard(
      [
        {
          mediaType: "game",
          status: "playing",
          rating: 90,
          playtimeMinutes: 120,
          completedAt: null,
          addedAt: "2026-01-02",
          detailsJson: null,
        },
        {
          mediaType: "book",
          status: "completed",
          rating: 80,
          playtimeMinutes: null,
          completedAt: "2026-12-04",
          addedAt: "2026-11-01",
          detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), pages: 304, genres: ["fiction"] })),
        },
        {
          mediaType: "movie",
          status: "completed",
          rating: 70,
          playtimeMinutes: null,
          completedAt: "2026-12-20",
          addedAt: "2026-12-20",
          detailsJson: serializeDetails(
            compactDetails({ ...emptyDetails(), runtimeMinutes: 120, genres: ["drama"], plays: 1 }),
          ),
        },
        {
          mediaType: "show",
          status: "watching",
          rating: null,
          playtimeMinutes: null,
          completedAt: null,
          addedAt: "2026-10-01",
          detailsJson: serializeDetails(
            compactDetails({
              ...emptyDetails(),
              runtimeMinutes: 50,
              watchedEpisodes: 4,
              genres: ["drama"],
            }),
          ),
        },
      ],
      new Date("2026-12-28T00:00:00.000Z"),
    );

    expect(stats.total).toBe(4);
    expect(stats.completed).toBe(2);
    expect(stats.inProgress).toBe(2);
    expect(stats.categories.find((row) => row.mediaType === "show")?.label).toBe("TV shows");
    expect(stats.categories.find((row) => row.mediaType === "boardgame")?.label).toBe("Board games");
    expect(stats.statuses.find((row) => row.status === "watching")?.count).toBe(1);
    expect(stats.months.find((row) => row.month === "2026-12")?.count).toBe(2);
    expect(stats.ratings.find((row) => row.label === "90–100")?.count).toBe(1);
    expect(stats.pages).toBe(304);
    expect(stats.watchMinutes).toBe(120 + 200);
    expect(stats.playtimeMinutes).toBe(120);
    expect(stats.genres[0]).toEqual({ genre: "Drama", count: 1 });
  });

  it("counts pages only for read books and ignores unread genre rows", () => {
    const stats = aggregateDashboard(
      [
        {
          mediaType: "book",
          status: "reading",
          rating: null,
          playtimeMinutes: null,
          completedAt: null,
          addedAt: "2026-12-01",
          detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), pages: 400, genres: ["science-fiction"] })),
        },
        {
          mediaType: "book",
          status: "completed",
          rating: null,
          playtimeMinutes: null,
          completedAt: "2026-12-04",
          addedAt: "2026-11-01",
          detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), pages: 120, genres: ["science-fiction"] })),
        },
      ],
      new Date("2026-12-28T00:00:00.000Z"),
    );
    expect(stats.pages).toBe(120);
    expect(stats.genres).toEqual([{ genre: "Science fiction", count: 1 }]);
  });
});
