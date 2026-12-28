import { describe, expect, it } from "vitest";
import { getDb, schema } from "../src/db";
import { compactDetails, emptyDetails, serializeDetails } from "../src/lib/details";
import {
  boardGamePlaySources,
  bulkDayLabel,
  collectionsWithFinished,
  defaultHistoryYear,
  finishedHistoryItems,
  parseHistoryCollection,
  parseHistoryStamp,
  parseHistoryYear,
  reviewYear,
  timelineForYear,
  toHistoryItem,
  undatedFinished,
  yearsWithFinished,
  type HistorySourceItem,
} from "../src/lib/history";
import { listFinishedHistory, listVisibleHistorySources } from "../src/lib/queries";

function source(partial: Partial<HistorySourceItem> & Pick<HistorySourceItem, "id" | "title" | "mediaType">): HistorySourceItem {
  return {
    slug: `${partial.mediaType}-${partial.id}`,
    status: "completed",
    rating: null,
    playtimeMinutes: null,
    completedAt: null,
    coverImageId: null,
    detailsJson: null,
    ...partial,
  };
}

describe("history aggregation", () => {
  const items = finishedHistoryItems([
    source({
      id: 1,
      mediaType: "game",
      title: "Hades",
      rating: 95,
      playtimeMinutes: 1800,
      completedAt: "2026-03-12",
    }),
    source({
      id: 2,
      mediaType: "book",
      title: "Piranesi",
      rating: 90,
      completedAt: "2026-03-20",
      detailsJson: serializeDetails(
        compactDetails({ ...emptyDetails(), pages: 272, review: "private shelf note must stay off history" }),
      ),
    }),
    source({
      id: 3,
      mediaType: "movie",
      title: "Heat",
      rating: 88,
      completedAt: "2026-11-02",
      detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), runtimeMinutes: 170, plays: 3 })),
    }),
    source({
      id: 4,
      mediaType: "show",
      title: "The Bear",
      rating: 80,
      completedAt: "2025-12-30T21:00:00.000Z",
      detailsJson: serializeDetails(
        compactDetails({ ...emptyDetails(), runtimeMinutes: 30, watchedEpisodes: 28 }),
      ),
    }),
    source({
      id: 5,
      mediaType: "boardgame",
      title: "Azul",
      rating: 70,
      completedAt: "2026-01-04",
      detailsJson: serializeDetails(
        compactDetails({
          ...emptyDetails(),
          playCount: 5,
          playLog: [
            { date: "2024-06-01", quantity: 2 },
            { date: "2026-01-04", quantity: 1 },
            { date: "2026-08-19", quantity: 2 },
          ],
        }),
      ),
    }),
    source({
      id: 6,
      mediaType: "theater",
      title: "Hamlet",
      rating: 85,
      completedAt: null,
    }),
    source({
      id: 7,
      mediaType: "game",
      title: "Still playing",
      status: "playing",
      rating: 99,
      playtimeMinutes: 40,
      completedAt: "2026-04-01",
    }),
    source({
      id: 8,
      mediaType: "book",
      title: "No date book",
      rating: 60,
      completedAt: "not-a-date",
      detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), pages: 100 })),
    }),
    source({
      id: 9,
      mediaType: "movie",
      title: "Older film",
      rating: 77,
      completedAt: "2024-07-08",
      detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), runtimeMinutes: 90, plays: 1 })),
    }),
  ]);

  it("treats completed status as finished and ignores other statuses", () => {
    expect(items.map((item) => item.title)).not.toContain("Still playing");
    expect(items).toHaveLength(8);
    expect(toHistoryItem(source({ id: 99, mediaType: "game", title: "Backlog", status: "backlog" }))).toBeNull();
  });

  it("lists years from stored completion dates and defaults to the current year when it has data", () => {
    const years = yearsWithFinished(items);
    expect(years).toEqual([2026, 2025, 2024]);
    expect(defaultHistoryYear(years, new Date("2026-12-28T00:00:00.000Z"))).toBe(2026);
    expect(defaultHistoryYear(years, new Date("2027-01-02T00:00:00.000Z"))).toBe(2026);
    expect(parseHistoryYear("2024", years, new Date("2026-12-28T00:00:00.000Z"))).toBe(2024);
    expect(parseHistoryYear("1999", years, new Date("2026-12-28T00:00:00.000Z"))).toBe(2026);
  });

  it("builds a year review from dated finishes without inventing yearly durations", () => {
    const review = reviewYear(items, 2026);
    expect(review.finished).toBe(4);
    expect(review.byCollection.find((row) => row.mediaType === "game")?.count).toBe(1);
    expect(review.byCollection.find((row) => row.mediaType === "show")?.label).toBe("TV shows");
    expect(review.byCollection.find((row) => row.mediaType === "boardgame")?.label).toBe("Board games");
    expect(review.months.find((row) => row.month === "2026-03")?.count).toBe(2);
    expect(review.highestRated.map((item) => item.title)).toEqual(["Hades", "Piranesi", "Heat", "Azul"]);
    expect(review.bookPages).toBe(272);
    expect(review.movieRuntimeMinutes).toBe(170);
    expect(review.gameLifetimePlaytimeMinutes).toBe(1800);
    expect(review.boardGamePlays).toBe(3);
    expect(JSON.stringify(review)).not.toContain("private shelf note");
  });

  it("keeps undated finished titles out of year buckets and handles invalid dates", () => {
    const undated = undatedFinished(items);
    expect(undated.map((item) => item.title)).toEqual(["Hamlet", "No date book"]);
    expect(reviewYear(items, 2026).finished).toBe(4);
    expect(yearsWithFinished(items)).not.toContain(0);
  });

  it("builds a month-by-month timeline in chronological order and filters by collection", () => {
    const timeline = timelineForYear(items, 2026);
    expect(timeline.map((month) => month.month)).toEqual(["2026-01", "2026-03", "2026-11"]);
    expect(timeline[1]?.items.map((item) => item.title)).toEqual(["Hades", "Piranesi"]);
    expect(timelineForYear(items, 2026, "book").flatMap((month) => month.items.map((item) => item.title))).toEqual([
      "Piranesi",
    ]);
    expect(parseHistoryCollection("show")).toBe("show");
    expect(parseHistoryCollection("tv")).toBeNull();
    expect(undatedFinished(items, "theater").map((item) => item.title)).toEqual(["Hamlet"]);
  });

  it("loads finished history from SQLite without private notes and honors custom dates", () => {
    const db = getDb();
    const now = new Date().toISOString();
    const inserted = db
      .insert(schema.mediaItems)
      .values({
        slug: "history-custom-date-game",
        mediaType: "game",
        title: "Custom Date Game",
        normalizedTitle: "custom date game",
        status: "completed",
        rating: 50,
        playtimeMinutes: 90,
        completedAt: "2024-01-01",
        primarySource: "hltb",
        detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), review: "public review" })),
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.userExtensions)
      .values({
        mediaItemId: inserted.id,
        customNotes: "do not publish this note",
        customRating: 91,
        extraPlaytimeMinutes: 15,
        customWatchedDate: "2026-05-05",
        isFavorite: false,
        isHidden: false,
        updatedAt: now,
      })
      .run();

    const hidden = db
      .insert(schema.mediaItems)
      .values({
        slug: "history-hidden-game",
        mediaType: "game",
        title: "Hidden Game",
        normalizedTitle: "hidden game",
        status: "completed",
        completedAt: "2026-05-06",
        primarySource: "hltb",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.userExtensions)
      .values({
        mediaItemId: hidden.id,
        customNotes: "hidden note",
        isHidden: true,
        isFavorite: false,
        updatedAt: now,
      })
      .run();

    const history = listFinishedHistory();
    const custom = history.find((item) => item.slug === "history-custom-date-game");
    expect(custom?.completedAt).toBe("2026-05-05");
    expect(custom?.rating).toBe(91);
    expect(custom?.playtimeMinutes).toBe(105);
    expect(history.some((item) => item.slug === "history-hidden-game")).toBe(false);
    expect(JSON.stringify(history)).not.toContain("do not publish this note");
    expect(JSON.stringify(history)).not.toContain("hidden note");
    expect(JSON.stringify(history)).not.toContain("customNotes");
  });

  it("counts year-only and out-of-range dates in the year without inventing a month", () => {
    expect(parseHistoryStamp("2014-00-00")).toEqual({ year: 2014, day: null });
    expect(parseHistoryStamp("2019-13-01")).toEqual({ year: 2019, day: null });
    expect(parseHistoryStamp("2019-02-31")).toEqual({ year: 2019, day: null });
    const dated = finishedHistoryItems([
      source({ id: 20, mediaType: "game", title: "Year only", completedAt: "2014-00-00", rating: 80 }),
      source({ id: 21, mediaType: "game", title: "Bad month", completedAt: "2014-13-04", rating: 70 }),
      source({ id: 22, mediaType: "movie", title: "March film", completedAt: "2014-03-02", rating: 60 }),
    ]);
    expect(yearsWithFinished(dated)).toEqual([2014]);
    const review = reviewYear(dated, 2014);
    expect(review.finished).toBe(3);
    expect(review.months.find((row) => row.month === "2014-03")?.count).toBe(1);
    expect(review.months.reduce((sum, row) => sum + row.count, 0)).toBe(1);
    const timeline = timelineForYear(dated, 2014);
    expect(timeline.map((month) => month.label)).toEqual(["March 2014", "Month unknown"]);
    expect(timeline.some((month) => month.month === "2014-00" || month.label.includes("2014-00"))).toBe(false);
    expect(timeline[1]?.items.map((item) => item.title)).toEqual(["Bad month", "Year only"]);
    expect(undatedFinished(dated)).toEqual([]);
  });

  it("groups bulk days and keeps those titles in the year totals", () => {
    const bulk = finishedHistoryItems(
      Array.from({ length: 20 }, (_, index) =>
        source({
          id: 100 + index,
          mediaType: "movie",
          title: `Bulk ${String(index + 1).padStart(2, "0")}`,
          completedAt: "2019-03-21",
          rating: 70,
        }),
      ).concat([
        source({ id: 200, mediaType: "movie", title: "Solo film", completedAt: "2019-03-02", rating: 80 }),
        source({ id: 201, mediaType: "book", title: "March book", completedAt: "2019-03-08", rating: 75 }),
      ]),
    );
    const review = reviewYear(bulk, 2019);
    expect(review.finished).toBe(22);
    expect(review.months.find((row) => row.month === "2019-03")?.count).toBe(22);
    expect(review.bulkDays).toEqual([
      { date: "2019-03-21", count: 20, label: bulkDayLabel(20, "2019-03-21") },
    ]);
    expect(review.bulkDays[0]?.label).toBe("20 titles logged on 21 Mar 2019");
    const march = timelineForYear(bulk, 2019)[0];
    expect(march?.entries.map((entry) => entry.kind)).toEqual(["item", "item", "bulk"]);
    expect(march?.entries[2]).toMatchObject({ kind: "bulk", date: "2019-03-21" });
    expect(march?.items).toHaveLength(22);
  });

  it("counts board game plays from visible board games that are not finished", () => {
    const finished = finishedHistoryItems([
      source({
        id: 30,
        mediaType: "boardgame",
        title: "Azul",
        completedAt: "2026-01-04",
        detailsJson: serializeDetails(
          compactDetails({ ...emptyDetails(), playLog: [{ date: "2026-01-04", quantity: 1 }] }),
        ),
      }),
    ]);
    const sources = [
      source({
        id: 30,
        mediaType: "boardgame",
        title: "Azul",
        completedAt: "2026-01-04",
        detailsJson: serializeDetails(
          compactDetails({ ...emptyDetails(), playLog: [{ date: "2026-01-04", quantity: 1 }] }),
        ),
      }),
      source({
        id: 31,
        mediaType: "boardgame",
        title: "Unfinished plays",
        status: "backlog",
        detailsJson: serializeDetails(
          compactDetails({
            ...emptyDetails(),
            playLog: [
              { date: "2026-04-02", quantity: 2 },
              { date: "2025-11-01", quantity: 1 },
            ],
          }),
        ),
      }),
    ];
    expect(reviewYear(finished, 2026).boardGamePlays).toBe(1);
    expect(reviewYear(finished, 2026, boardGamePlaySources(sources)).boardGamePlays).toBe(3);
    expect(collectionsWithFinished(finished)).toEqual(["boardgame"]);
  });

  it("loads unfinished board game plays from SQLite without exposing notes", () => {
    const db = getDb();
    const now = new Date().toISOString();
    db.insert(schema.mediaItems)
      .values({
        slug: "history-backlog-boardgame",
        mediaType: "boardgame",
        title: "Backlog Plays",
        normalizedTitle: "backlog plays",
        status: "backlog",
        primarySource: "bgg",
        detailsJson: serializeDetails(
          compactDetails({ ...emptyDetails(), playLog: [{ date: "2026-09-09", quantity: 4 }] }),
        ),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const sources = listVisibleHistorySources();
    const plays = reviewYear(listFinishedHistory(), 2026, boardGamePlaySources(sources)).boardGamePlays;
    expect(plays).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(sources)).not.toContain("customNotes");
  });
});
