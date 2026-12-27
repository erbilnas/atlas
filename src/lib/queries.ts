import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { MediaType } from "../db/schema";

export type LibraryCard = {
  id: number;
  slug: string;
  mediaType: MediaType;
  title: string;
  subtitle: string | null;
  releaseYear: number | null;
  status: string;
  rating: number | null;
  playtimeMinutes: number | null;
  completedAt: string | null;
  addedAt: string | null;
  coverImageId: number | null;
  platform: string | null;
  achievementPercent: number | null;
  platinum: boolean;
  earnedAwards: number | null;
  totalAwards: number | null;
  favorite: boolean;
};

export function coverUrl(coverImageId: number | null, width = 400): string {
  return coverImageId ? `/api/images/${coverImageId}?w=${width}` : "/api/images/placeholder";
}

export function listLibrary(types: MediaType[]): LibraryCard[] {
  const db = getDb();
  const items = db
    .select()
    .from(schema.mediaItems)
    .where(inArray(schema.mediaItems.mediaType, types))
    .orderBy(desc(schema.mediaItems.updatedAt))
    .all();

  const ids = items.map((item) => item.id);
  const sources = ids.length
    ? db.select().from(schema.sourceRecords).where(inArray(schema.sourceRecords.mediaItemId, ids)).all()
    : [];
  const achievements = ids.length
    ? db
        .select()
        .from(schema.achievementSummaries)
        .where(inArray(schema.achievementSummaries.mediaItemId, ids))
        .all()
    : [];
  const extensions = ids.length
    ? db.select().from(schema.userExtensions).where(inArray(schema.userExtensions.mediaItemId, ids)).all()
    : [];

  return items
    .filter((item) => !extensions.find((ext) => ext.mediaItemId === item.id)?.isHidden)
    .map((item) => {
      const source = sources.find((row) => row.mediaItemId === item.id);
      const achievement = achievements
        .filter((row) => row.mediaItemId === item.id)
        .sort((a, b) => b.percent - a.percent)[0];
      const extension = extensions.find((row) => row.mediaItemId === item.id);
      return {
        id: item.id,
        slug: item.slug,
        mediaType: item.mediaType,
        title: item.title,
        subtitle: item.subtitle,
        releaseYear: item.releaseYear,
        status: item.status,
        rating: extension?.customRating ?? item.rating,
        playtimeMinutes: (item.playtimeMinutes ?? 0) + (extension?.extraPlaytimeMinutes ?? 0) || item.playtimeMinutes,
        completedAt: extension?.customWatchedDate ?? item.completedAt,
        addedAt: item.addedAt,
        coverImageId: item.coverImageId,
        platform: source?.platform ?? item.subtitle,
        achievementPercent: achievement?.percent ?? null,
        platinum: Boolean(achievement && (achievement.earnedPlatinum > 0 || achievement.percent >= 100)),
        earnedAwards: achievement?.earnedAwards ?? null,
        totalAwards: achievement?.totalAwards ?? null,
        favorite: Boolean(extension?.isFavorite),
      };
    });
}

export function getDashboard() {
  const db = getDb();
  const items = db.select().from(schema.mediaItems).all();
  const counts = {
    game: items.filter((item) => item.mediaType === "game").length,
    book: items.filter((item) => item.mediaType === "book").length,
    movie: items.filter((item) => item.mediaType === "movie").length,
    show: items.filter((item) => item.mediaType === "show").length,
    screen: items.filter((item) => item.mediaType === "movie" || item.mediaType === "show").length,
    boardgame: items.filter((item) => item.mediaType === "boardgame").length,
    theater: items.filter((item) => item.mediaType === "theater").length,
  };
  const active = listLibrary(["game", "book", "movie", "show", "boardgame", "theater"]).filter((item) =>
    ["playing", "watching", "reading"].includes(item.status),
  );
  const recent = listLibrary(["game", "book", "movie", "show", "boardgame", "theater"])
    .filter((item) => item.status === "completed")
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .slice(0, 8);
  const hours = items.reduce((sum, item) => sum + (item.playtimeMinutes ?? 0), 0);
  const completed = items.filter((item) => item.status === "completed").length;
  const syncs = db.select().from(schema.syncRuns).orderBy(desc(schema.syncRuns.id)).limit(8).all();
  return { counts, active, recent, hours, completed, total: items.length, syncs };
}

export function latestSyncAt(sources: string[]): string | null {
  const db = getDb();
  const run = db
    .select()
    .from(schema.syncRuns)
    .where(and(inArray(schema.syncRuns.source, sources), eq(schema.syncRuns.status, "success")))
    .orderBy(desc(schema.syncRuns.id))
    .limit(1)
    .get();
  return run?.finishedAt ?? null;
}

export function getItemBySlug(slug: string) {
  const db = getDb();
  const item = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.slug, slug)).get();
  if (!item) return null;
  const sources = db.select().from(schema.sourceRecords).where(eq(schema.sourceRecords.mediaItemId, item.id)).all();
  const achievements = db
    .select()
    .from(schema.achievementSummaries)
    .where(eq(schema.achievementSummaries.mediaItemId, item.id))
    .all();
  const extension = db
    .select()
    .from(schema.userExtensions)
    .where(eq(schema.userExtensions.mediaItemId, item.id))
    .get();
  return { item, sources, achievements, extension };
}

export function healthSnapshot() {
  const db = getDb();
  db.select().from(schema.mediaItems).limit(1).all();
  const items = db.select().from(schema.mediaItems).all();
  const counts: Record<string, number> = {};
  for (const item of items) {
    counts[item.mediaType] = (counts[item.mediaType] ?? 0) + 1;
  }
  const latest: Record<string, string | null> = {};
  for (const source of ["hltb", "exophase", "trakt", "goodreads", "bgg", "tiyatrolar"]) {
    const run = db
      .select()
      .from(schema.syncRuns)
      .where(and(eq(schema.syncRuns.source, source)))
      .orderBy(desc(schema.syncRuns.id))
      .limit(1)
      .get();
    latest[source] = run?.finishedAt ?? run?.startedAt ?? null;
  }
  return { ok: true, counts, latestSync: latest, total: items.length };
}
