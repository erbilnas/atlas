import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { MediaType } from "../db/schema";
import {
  aggregateAchievements,
  completionDateFromRaw,
  type AchievementOverview,
} from "./achievements";
import {
  aggregateDashboard,
  isFinishedStatus,
  isInProgressStatus,
  previewActiveItems,
  type DashboardStats,
} from "./dashboard";
import { detailsFromSourceRaw, emptyDetails, mergeDetails, parseDetailsJson } from "./details";
import { finishedHistoryItems, type HistoryItem, type HistorySourceItem } from "./history";
import { coverSrc, publicSearchPayload, searchCatalog, type SearchHit } from "./search";
import { getSchedulerStatus, type SchedulerStatus } from "./scheduler";
import { isUpNextStatus, toUpNextCandidate, upNextPlatform, type UpNextCandidate } from "./up-next";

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
  return coverSrc(coverImageId, width);
}

function hiddenItemIds(): Set<number> {
  return new Set(
    getDb()
      .select()
      .from(schema.userExtensions)
      .all()
      .filter((row) => row.isHidden)
      .map((row) => row.mediaItemId),
  );
}

export function searchPublicItems(query: string): { results: SearchHit[] } {
  const candidates = getDb()
    .select({
      slug: schema.mediaItems.slug,
      title: schema.mediaItems.title,
      mediaType: schema.mediaItems.mediaType,
      releaseYear: schema.mediaItems.releaseYear,
      coverImageId: schema.mediaItems.coverImageId,
    })
    .from(schema.mediaItems)
    .leftJoin(schema.userExtensions, eq(schema.userExtensions.mediaItemId, schema.mediaItems.id))
    .where(or(isNull(schema.userExtensions.mediaItemId), eq(schema.userExtensions.isHidden, false)))
    .all()
    .map((item) => ({
      slug: item.slug,
      title: item.title,
      mediaType: item.mediaType,
      releaseYear: item.releaseYear,
      coverImageId: item.coverImageId,
    }));
  return publicSearchPayload(searchCatalog(candidates, query));
}

export function listUpNextCandidates(): UpNextCandidate[] {
  const db = getDb();
  const hidden = hiddenItemIds();
  const items = db
    .select()
    .from(schema.mediaItems)
    .all()
    .filter((item) => !hidden.has(item.id) && isUpNextStatus(item.status));
  const ids = items.map((item) => item.id);
  const sources = ids.length
    ? db.select().from(schema.sourceRecords).where(inArray(schema.sourceRecords.mediaItemId, ids)).all()
    : [];

  return items.map((item) => {
    const source = sources.find((row) => row.mediaItemId === item.id);
    let details = parseDetailsJson(item.detailsJson);
    for (const row of sources.filter((entry) => entry.mediaItemId === item.id)) {
      details = mergeDetails(detailsFromSourceRaw(row.source, row.rawJson), details);
    }
    return toUpNextCandidate({
      id: item.id,
      slug: item.slug,
      title: item.title,
      mediaType: item.mediaType,
      status: item.status,
      releaseYear: item.releaseYear,
      coverUrl: coverUrl(item.coverImageId),
      subtitle: item.subtitle,
      platform: upNextPlatform(item.mediaType, details?.platform, source?.platform, item.subtitle),
      details,
    });
  });
}

export function getAchievementsOverview(): AchievementOverview {
  const db = getDb();
  const hidden = hiddenItemIds();
  const items = db
    .select({
      id: schema.mediaItems.id,
      slug: schema.mediaItems.slug,
    })
    .from(schema.mediaItems)
    .all();
  const slugById = new Map(items.filter((item) => !hidden.has(item.id)).map((item) => [item.id, item.slug]));

  const rows = db
    .select()
    .from(schema.achievementSummaries)
    .all()
    .filter((row) => row.mediaItemId == null || !hidden.has(row.mediaItemId))
    .map((row) => ({
      title: row.title,
      platform: row.platform,
      earnedAwards: row.earnedAwards,
      totalAwards: row.totalAwards,
      percent: row.percent,
      earnedBronze: row.earnedBronze,
      earnedSilver: row.earnedSilver,
      earnedGold: row.earnedGold,
      earnedPlatinum: row.earnedPlatinum,
      lastPlayedAt: row.lastPlayedAt,
      completionDate: completionDateFromRaw(row.rawJson),
      slug: row.mediaItemId != null ? (slugById.get(row.mediaItemId) ?? null) : null,
    }));

  return aggregateAchievements(rows);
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

export function lastSyncedAt(): string | null {
  const db = getDb();
  const run = db
    .select()
    .from(schema.syncRuns)
    .where(eq(schema.syncRuns.status, "success"))
    .orderBy(desc(schema.syncRuns.id))
    .limit(1)
    .get();
  return run?.finishedAt ?? null;
}

function activityStamp(
  item: { id: number; startedAt: string | null; addedAt: string | null; updatedAt: string; detailsJson: string | null },
  lastPlayedAt: string | null,
): string {
  const details = parseDetailsJson(item.detailsJson);
  return details?.lastWatchedAt ?? lastPlayedAt ?? item.startedAt ?? item.addedAt ?? item.updatedAt;
}

export function getDashboard(): {
  counts: Record<MediaType, number>;
  active: LibraryCard[];
  activeTotal: number;
  recent: LibraryCard[];
  hours: number;
  completed: number;
  total: number;
  lastSynced: string | null;
  stats: DashboardStats;
} {
  const db = getDb();
  const items = db.select().from(schema.mediaItems).all();
  const hidden = new Set(
    db
      .select()
      .from(schema.userExtensions)
      .all()
      .filter((row) => row.isHidden)
      .map((row) => row.mediaItemId),
  );
  const visible = items.filter((item) => !hidden.has(item.id));
  const counts = {
    game: visible.filter((item) => item.mediaType === "game").length,
    book: visible.filter((item) => item.mediaType === "book").length,
    movie: visible.filter((item) => item.mediaType === "movie").length,
    show: visible.filter((item) => item.mediaType === "show").length,
    boardgame: visible.filter((item) => item.mediaType === "boardgame").length,
    theater: visible.filter((item) => item.mediaType === "theater").length,
  };
  const lastPlayedByItem = new Map<number, string>();
  for (const row of db.select().from(schema.achievementSummaries).all()) {
    if (row.mediaItemId == null || !row.lastPlayedAt) continue;
    const current = lastPlayedByItem.get(row.mediaItemId);
    if (!current || row.lastPlayedAt > current) lastPlayedByItem.set(row.mediaItemId, row.lastPlayedAt);
  }
  const visibleById = new Map(visible.map((item) => [item.id, item]));
  const activeAll = listLibrary(["game", "book", "movie", "show", "boardgame", "theater"])
    .filter((item) => isInProgressStatus(item.status))
    .sort((left, right) => {
      const leftItem = visibleById.get(left.id);
      const rightItem = visibleById.get(right.id);
      const leftStamp = leftItem ? activityStamp(leftItem, lastPlayedByItem.get(left.id) ?? null) : "";
      const rightStamp = rightItem ? activityStamp(rightItem, lastPlayedByItem.get(right.id) ?? null) : "";
      return rightStamp.localeCompare(leftStamp);
    });
  const active = previewActiveItems(activeAll);
  const activeTotal = activeAll.length;
  const recent = listLibrary(["game", "book", "movie", "show", "boardgame", "theater"])
    .filter((item) => isFinishedStatus(item.status))
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .slice(0, 8);
  const hours = visible.reduce((sum, item) => sum + (item.playtimeMinutes ?? 0), 0);
  const completed = visible.filter((item) => isFinishedStatus(item.status)).length;
  const stats = aggregateDashboard(
    visible.map((item) => ({
      mediaType: item.mediaType,
      status: item.status,
      rating: item.rating,
      playtimeMinutes: item.playtimeMinutes,
      completedAt: item.completedAt,
      addedAt: item.addedAt,
      detailsJson: item.detailsJson,
    })),
  );
  return {
    counts,
    active,
    activeTotal,
    recent,
    hours,
    completed,
    total: visible.length,
    lastSynced: lastSyncedAt(),
    stats,
  };
}

export function listVisibleHistorySources(): HistorySourceItem[] {
  const db = getDb();
  const items = db
    .select({
      id: schema.mediaItems.id,
      slug: schema.mediaItems.slug,
      mediaType: schema.mediaItems.mediaType,
      title: schema.mediaItems.title,
      status: schema.mediaItems.status,
      rating: schema.mediaItems.rating,
      playtimeMinutes: schema.mediaItems.playtimeMinutes,
      completedAt: schema.mediaItems.completedAt,
      coverImageId: schema.mediaItems.coverImageId,
      detailsJson: schema.mediaItems.detailsJson,
    })
    .from(schema.mediaItems)
    .all();
  const extensions = db
    .select({
      mediaItemId: schema.userExtensions.mediaItemId,
      customRating: schema.userExtensions.customRating,
      extraPlaytimeMinutes: schema.userExtensions.extraPlaytimeMinutes,
      customWatchedDate: schema.userExtensions.customWatchedDate,
      isHidden: schema.userExtensions.isHidden,
    })
    .from(schema.userExtensions)
    .all();
  const extensionById = new Map(extensions.map((row) => [row.mediaItemId, row]));

  return items
    .filter((item) => !extensionById.get(item.id)?.isHidden)
    .map((item) => {
      const extension = extensionById.get(item.id);
      const playtimeMinutes =
        (item.playtimeMinutes ?? 0) + (extension?.extraPlaytimeMinutes ?? 0) || item.playtimeMinutes;
      return {
        id: item.id,
        slug: item.slug,
        mediaType: item.mediaType,
        title: item.title,
        status: item.status,
        rating: extension?.customRating ?? item.rating,
        playtimeMinutes,
        completedAt: extension?.customWatchedDate ?? item.completedAt,
        coverImageId: item.coverImageId,
        detailsJson: item.detailsJson,
      };
    });
}

export function listFinishedHistory(): HistoryItem[] {
  return finishedHistoryItems(listVisibleHistorySources());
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
  let details = parseDetailsJson(item.detailsJson);
  for (const source of sources) {
    details = mergeDetails(detailsFromSourceRaw(source.source, source.rawJson), details);
  }
  const achievement = achievements.sort((a, b) => b.percent - a.percent)[0];
  if (achievement) {
    details = mergeDetails(details ?? emptyDetails(), {
      ...emptyDetails(),
      earnedAwards: achievement.earnedAwards,
      totalAwards: achievement.totalAwards,
      achievementPercent: achievement.percent,
      earnedBronze: achievement.earnedBronze,
      earnedSilver: achievement.earnedSilver,
      earnedGold: achievement.earnedGold,
      earnedPlatinum: achievement.earnedPlatinum,
      lastPlayedAt: achievement.lastPlayedAt,
      platform: details?.platform ?? achievement.platform,
    });
  }
  return { item, sources, achievements, extension, details };
}

export type HealthSnapshot = {
  ok: true;
  counts: Record<string, number>;
  latestSync: Record<string, string | null>;
  total: number;
  schedule: Pick<
    SchedulerStatus,
    | "enabled"
    | "intervalHours"
    | "running"
    | "lastStartedAt"
    | "lastFinishedAt"
    | "lastStatus"
    | "lastMessage"
    | "nextRunAt"
    | "sources"
  >;
};

export function healthSnapshot(): HealthSnapshot {
  const db = getDb();
  db.select().from(schema.mediaItems).limit(1).all();
  const items = db.select().from(schema.mediaItems).all();
  const counts: Record<string, number> = {};
  for (const item of items) {
    counts[item.mediaType] = (counts[item.mediaType] ?? 0) + 1;
  }
  const latest: Record<string, string | null> = {};
  for (const source of ["hltb", "exophase", "trakt", "goodreads", "bgg", "tiyatrolar", "steam"]) {
    const run = db
      .select()
      .from(schema.syncRuns)
      .where(and(eq(schema.syncRuns.source, source)))
      .orderBy(desc(schema.syncRuns.id))
      .limit(1)
      .get();
    latest[source] = run?.finishedAt ?? run?.startedAt ?? null;
  }
  const schedule = getSchedulerStatus();
  return {
    ok: true,
    counts,
    latestSync: latest,
    total: items.length,
    schedule: {
      enabled: schedule.enabled,
      intervalHours: schedule.intervalHours,
      running: schedule.running,
      lastStartedAt: schedule.lastStartedAt,
      lastFinishedAt: schedule.lastFinishedAt,
      lastStatus: schedule.lastStatus,
      lastMessage: schedule.lastMessage,
      nextRunAt: schedule.nextRunAt,
      sources: schedule.sources,
    },
  };
}
