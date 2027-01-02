import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb, schema } from "../src/db";
import { ACTIVE_PREVIEW_LIMIT, aggregateDashboard, previewActiveItems } from "../src/lib/dashboard";
import { serializeDetails, emptyDetails, compactDetails } from "../src/lib/details";
import { getDashboard, invalidateDashboardCache } from "../src/lib/queries";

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

  it("keeps only a compact in-progress preview", () => {
    const items = Array.from({ length: 40 }, (_, index) => index);
    expect(previewActiveItems(items)).toHaveLength(ACTIVE_PREVIEW_LIMIT);
    expect(previewActiveItems(items.slice(0, 5))).toHaveLength(5);
  });

  it("bounds the overview in-progress list and keeps the total count", () => {
    const db = getDb();
    const now = new Date().toISOString();
    for (let index = 0; index < 20; index += 1) {
      db.insert(schema.mediaItems)
        .values({
          slug: `show-active-preview-${index}`,
          mediaType: "show",
          title: `Active Show ${index}`,
          normalizedTitle: `active show ${index}`,
          status: "watching",
          primarySource: "trakt",
          addedAt: `2099-12-${String(index + 1).padStart(2, "0")}`,
          detailsJson: serializeDetails(
            compactDetails({ ...emptyDetails(), lastWatchedAt: `2099-12-${String(index + 1).padStart(2, "0")}` }),
          ),
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    const dash = getDashboard();
    expect(dash.activeTotal).toBeGreaterThanOrEqual(20);
    expect(dash.active.length).toBe(ACTIVE_PREVIEW_LIMIT);
    expect(dash.active[0]?.title).toBe("Active Show 19");
    expect(dash.stats.inProgress).toBeGreaterThanOrEqual(20);
  });

  it("reuses a short dashboard cache and refreshes after the catalog changes", () => {
    const first = getDashboard();
    const cached = getDashboard();
    expect(cached.total).toBe(first.total);
    expect(cached.activeTotal).toBe(first.activeTotal);

    const db = getDb();
    const now = new Date().toISOString();
    db.insert(schema.mediaItems)
      .values({
        slug: "dashboard-cache-refresh",
        mediaType: "movie",
        title: "Cache Refresh",
        normalizedTitle: "cache refresh",
        status: "completed",
        completedAt: "2026-12-30",
        primarySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const refreshed = getDashboard();
    expect(refreshed.total).toBe(first.total + 1);
    expect(refreshed.counts.movie).toBe(first.counts.movie + 1);
    invalidateDashboardCache();
    expect(getDashboard().total).toBe(refreshed.total);
  });

  it("refreshes the dashboard cache when achievement last-played times change", () => {
    const db = getDb();
    const now = new Date().toISOString();
    const older = db
      .insert(schema.mediaItems)
      .values({
        slug: "dashboard-cache-older-play",
        mediaType: "game",
        title: "Older Play",
        normalizedTitle: "older play",
        status: "playing",
        primarySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    const newer = db
      .insert(schema.mediaItems)
      .values({
        slug: "dashboard-cache-newer-play",
        mediaType: "game",
        title: "Newer Play",
        normalizedTitle: "newer play",
        status: "playing",
        primarySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.achievementSummaries)
      .values({
        mediaItemId: older.id,
        exophaseMasterId: "dashboard-cache-older-play",
        title: "Older Play",
        normalizedTitle: "older play",
        lastPlayedAt: "2026-01-01T00:00:00.000Z",
        syncedAt: now,
      })
      .run();
    db.insert(schema.achievementSummaries)
      .values({
        mediaItemId: newer.id,
        exophaseMasterId: "dashboard-cache-newer-play",
        title: "Newer Play",
        normalizedTitle: "newer play",
        lastPlayedAt: "2026-06-01T00:00:00.000Z",
        syncedAt: now,
      })
      .run();

    const before = getDashboard();
    expect(getDashboard()).toBe(before);

    db.update(schema.achievementSummaries)
      .set({ lastPlayedAt: "2026-12-01T00:00:00.000Z", syncedAt: "2026-12-01T00:00:00.000Z" })
      .where(eq(schema.achievementSummaries.exophaseMasterId, "dashboard-cache-older-play"))
      .run();

    expect(getDashboard()).not.toBe(before);
  });

  it("orders tied dashboard items by updated time and refreshes last sync when a run finishes", () => {
    const db = getDb();
    db.insert(schema.mediaItems)
      .values({
        slug: "dashboard-tie-older",
        mediaType: "movie",
        title: "Tie Older",
        normalizedTitle: "tie older",
        status: "completed",
        completedAt: "2099-12-31",
        primarySource: "manual",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      })
      .run();
    db.insert(schema.mediaItems)
      .values({
        slug: "dashboard-tie-newer",
        mediaType: "movie",
        title: "Tie Newer",
        normalizedTitle: "tie newer",
        status: "completed",
        completedAt: "2099-12-31",
        primarySource: "manual",
        createdAt: "2026-02-01T00:00:00.000Z",
        updatedAt: "2026-02-01T00:00:00.000Z",
      })
      .run();
    const running = db
      .insert(schema.syncRuns)
      .values({
        source: "manual",
        status: "running",
        startedAt: "2026-03-01T00:00:00.000Z",
        finishedAt: null,
      })
      .returning({ id: schema.syncRuns.id })
      .get();

    const before = getDashboard();
    const olderIndex = before.recent.findIndex((item) => item.slug === "dashboard-tie-older");
    const newerIndex = before.recent.findIndex((item) => item.slug === "dashboard-tie-newer");
    expect(newerIndex).toBeGreaterThanOrEqual(0);
    expect(olderIndex).toBeGreaterThan(newerIndex);
    expect(before.lastSynced).not.toBe("2026-03-02T00:00:00.000Z");

    db.update(schema.syncRuns)
      .set({ status: "success", finishedAt: "2026-03-02T00:00:00.000Z" })
      .where(eq(schema.syncRuns.id, running.id))
      .run();

    const after = getDashboard();
    expect(after).not.toBe(before);
    expect(after.lastSynced).toBe("2026-03-02T00:00:00.000Z");
  });
});
