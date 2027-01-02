import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { getDb, getSqlite, schema } from "../db";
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

  return libraryCardsFromItems(items);
}

function libraryCardsFromItems(
  items: Array<{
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
  }>,
): LibraryCard[] {
  const db = getDb();
  const ids = items.map((item) => item.id);
  const sources = ids.length
    ? db
        .select({
          id: schema.sourceRecords.id,
          mediaItemId: schema.sourceRecords.mediaItemId,
          platform: schema.sourceRecords.platform,
        })
        .from(schema.sourceRecords)
        .where(inArray(schema.sourceRecords.mediaItemId, ids))
        .orderBy(asc(schema.sourceRecords.id))
        .all()
    : [];
  const achievements = ids.length
    ? db
        .select({
          mediaItemId: schema.achievementSummaries.mediaItemId,
          percent: schema.achievementSummaries.percent,
          earnedPlatinum: schema.achievementSummaries.earnedPlatinum,
          earnedAwards: schema.achievementSummaries.earnedAwards,
          totalAwards: schema.achievementSummaries.totalAwards,
        })
        .from(schema.achievementSummaries)
        .where(inArray(schema.achievementSummaries.mediaItemId, ids))
        .all()
    : [];
  const extensions = ids.length
    ? db
        .select({
          mediaItemId: schema.userExtensions.mediaItemId,
          customRating: schema.userExtensions.customRating,
          extraPlaytimeMinutes: schema.userExtensions.extraPlaytimeMinutes,
          customWatchedDate: schema.userExtensions.customWatchedDate,
          isFavorite: schema.userExtensions.isFavorite,
          isHidden: schema.userExtensions.isHidden,
        })
        .from(schema.userExtensions)
        .where(inArray(schema.userExtensions.mediaItemId, ids))
        .all()
    : [];
  const sourceByItem = new Map<number, string>();
  for (const row of sources) {
    // First source record with a non-empty platform wins; otherwise the card falls back to the subtitle.
    if (row.platform && !sourceByItem.has(row.mediaItemId)) sourceByItem.set(row.mediaItemId, row.platform);
  }
  const achievementByItem = new Map<number, (typeof achievements)[number]>();
  for (const row of achievements) {
    if (row.mediaItemId == null) continue;
    const current = achievementByItem.get(row.mediaItemId);
    if (!current || row.percent > current.percent) achievementByItem.set(row.mediaItemId, row);
  }
  const extensionByItem = new Map(extensions.map((row) => [row.mediaItemId, row]));

  return items
    .filter((item) => !extensionByItem.get(item.id)?.isHidden)
    .map((item) => {
      const achievement = achievementByItem.get(item.id);
      const extension = extensionByItem.get(item.id);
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
        platform: sourceByItem.get(item.id) ?? item.subtitle,
        achievementPercent: achievement?.percent ?? null,
        platinum: Boolean(achievement && (achievement.earnedPlatinum > 0 || achievement.percent >= 100)),
        earnedAwards: achievement?.earnedAwards ?? null,
        totalAwards: achievement?.totalAwards ?? null,
        favorite: Boolean(extension?.isFavorite),
      };
    });
}

function libraryCardsByIds(ids: number[]): LibraryCard[] {
  if (ids.length === 0) return [];
  const db = getDb();
  const items = db
    .select({
      id: schema.mediaItems.id,
      slug: schema.mediaItems.slug,
      mediaType: schema.mediaItems.mediaType,
      title: schema.mediaItems.title,
      subtitle: schema.mediaItems.subtitle,
      releaseYear: schema.mediaItems.releaseYear,
      status: schema.mediaItems.status,
      rating: schema.mediaItems.rating,
      playtimeMinutes: schema.mediaItems.playtimeMinutes,
      completedAt: schema.mediaItems.completedAt,
      addedAt: schema.mediaItems.addedAt,
      coverImageId: schema.mediaItems.coverImageId,
    })
    .from(schema.mediaItems)
    .where(inArray(schema.mediaItems.id, ids))
    .all();
  const byId = new Map(libraryCardsFromItems(items).map((item) => [item.id, item]));
  return ids.map((id) => byId.get(id)).filter((item): item is LibraryCard => Boolean(item));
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

export type DashboardPayload = {
  counts: Record<MediaType, number>;
  active: LibraryCard[];
  activeTotal: number;
  recent: LibraryCard[];
  hours: number;
  completed: number;
  total: number;
  lastSynced: string | null;
  stats: DashboardStats;
};

const DASHBOARD_CACHE_TTL_MS = 15_000;
let dashboardCache: { key: string; expires: number; value: DashboardPayload } | null = null;
let dashboardCacheDb: ReturnType<typeof getSqlite> | null = null;

export function invalidateDashboardCache(): void {
  dashboardCache = null;
}

function dashboardCacheKey(): string {
  const sqlite = getSqlite();
  const media = sqlite.prepare("select count(*) as n, ifnull(max(updated_at), '') as u from media_items").get() as {
    n: number;
    u: string;
  };
  const ext = sqlite.prepare("select count(*) as n, ifnull(max(updated_at), '') as u from user_extensions").get() as {
    n: number;
    u: string;
  };
  const sync = sqlite
    .prepare(
      "select ifnull(max(id), 0) as id, ifnull((select status || '|' || ifnull(finished_at, '') from sync_runs order by id desc limit 1), '') as latest from sync_runs",
    )
    .get() as { id: number; latest: string };
  // last_played_at on achievement_summaries drives in-progress ordering.
  const achievements = sqlite
    .prepare("select count(*) as n, ifnull(max(synced_at), '') as s, ifnull(max(last_played_at), '') as p from achievement_summaries")
    .get() as { n: number; s: string; p: string };
  return `${media.n}|${media.u}|${ext.n}|${ext.u}|${sync.id}|${sync.latest}|${achievements.n}|${achievements.s}|${achievements.p}`;
}

function computeDashboard(): DashboardPayload {
  const db = getDb();
  const items = db
    .select({
      id: schema.mediaItems.id,
      slug: schema.mediaItems.slug,
      mediaType: schema.mediaItems.mediaType,
      title: schema.mediaItems.title,
      subtitle: schema.mediaItems.subtitle,
      releaseYear: schema.mediaItems.releaseYear,
      status: schema.mediaItems.status,
      rating: schema.mediaItems.rating,
      playtimeMinutes: schema.mediaItems.playtimeMinutes,
      startedAt: schema.mediaItems.startedAt,
      completedAt: schema.mediaItems.completedAt,
      addedAt: schema.mediaItems.addedAt,
      updatedAt: schema.mediaItems.updatedAt,
      coverImageId: schema.mediaItems.coverImageId,
      detailsJson: schema.mediaItems.detailsJson,
    })
    .from(schema.mediaItems)
    .orderBy(desc(schema.mediaItems.updatedAt), desc(schema.mediaItems.id))
    .all();
  const hidden = new Set(
    db
      .select({ mediaItemId: schema.userExtensions.mediaItemId })
      .from(schema.userExtensions)
      .where(eq(schema.userExtensions.isHidden, true))
      .all()
      .map((row) => row.mediaItemId),
  );
  const visible = items.filter((item) => !hidden.has(item.id));
  const counts = {
    game: 0,
    book: 0,
    movie: 0,
    show: 0,
    boardgame: 0,
    theater: 0,
  };
  let hours = 0;
  let completed = 0;
  const inProgress: typeof visible = [];
  const finished: typeof visible = [];
  for (const item of visible) {
    counts[item.mediaType] += 1;
    hours += item.playtimeMinutes ?? 0;
    if (isFinishedStatus(item.status)) {
      completed += 1;
      finished.push(item);
    } else if (isInProgressStatus(item.status)) {
      inProgress.push(item);
    }
  }

  const lastPlayedByItem = new Map<number, string>();
  const progressIds = inProgress.map((item) => item.id);
  if (progressIds.length > 0) {
    for (const row of db
      .select({
        mediaItemId: schema.achievementSummaries.mediaItemId,
        lastPlayedAt: schema.achievementSummaries.lastPlayedAt,
      })
      .from(schema.achievementSummaries)
      .where(inArray(schema.achievementSummaries.mediaItemId, progressIds))
      .all()) {
      if (row.mediaItemId == null || !row.lastPlayedAt) continue;
      const current = lastPlayedByItem.get(row.mediaItemId);
      if (!current || row.lastPlayedAt > current) lastPlayedByItem.set(row.mediaItemId, row.lastPlayedAt);
    }
  }

  inProgress.sort((left, right) => {
    const leftStamp = activityStamp(left, lastPlayedByItem.get(left.id) ?? null);
    const rightStamp = activityStamp(right, lastPlayedByItem.get(right.id) ?? null);
    return rightStamp.localeCompare(leftStamp) || right.updatedAt.localeCompare(left.updatedAt) || right.id - left.id;
  });
  const activeTotal = inProgress.length;
  const active = libraryCardsByIds(previewActiveItems(inProgress).map((item) => item.id));

  const finishedIds = finished.map((item) => item.id);
  const customDates = new Map<number, string | null>();
  if (finishedIds.length > 0) {
    for (const row of db
      .select({
        mediaItemId: schema.userExtensions.mediaItemId,
        customWatchedDate: schema.userExtensions.customWatchedDate,
      })
      .from(schema.userExtensions)
      .where(inArray(schema.userExtensions.mediaItemId, finishedIds))
      .all()) {
      customDates.set(row.mediaItemId, row.customWatchedDate);
    }
  }
  finished.sort((left, right) => {
    const leftDate = customDates.get(left.id) ?? left.completedAt ?? "";
    const rightDate = customDates.get(right.id) ?? right.completedAt ?? "";
    return rightDate.localeCompare(leftDate) || right.updatedAt.localeCompare(left.updatedAt) || right.id - left.id;
  });
  const recent = libraryCardsByIds(finished.slice(0, 8).map((item) => item.id));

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

export function getDashboard(): DashboardPayload {
  const sqlite = getSqlite();
  if (dashboardCacheDb !== sqlite) {
    dashboardCache = null;
    dashboardCacheDb = sqlite;
  }
  const key = dashboardCacheKey();
  const now = Date.now();
  if (dashboardCache && dashboardCache.key === key && dashboardCache.expires > now) {
    return dashboardCache.value;
  }
  const value = computeDashboard();
  dashboardCache = { key, expires: now + DASHBOARD_CACHE_TTL_MS, value };
  return value;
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
      nextRunAt: schedule.nextRunAt,
      sources: schedule.sources,
    },
  };
}
