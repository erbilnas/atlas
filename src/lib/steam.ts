import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "../db";

export const STEAM_PAGE_SIZE = 48;

export type SteamLibraryCard = {
  appId: number;
  name: string;
  playtimeMinutes: number;
  playtime2WeeksMinutes: number | null;
  lastPlayedAt: string | null;
  coverImageId: number | null;
  mediaItemId: number | null;
  slug: string | null;
  storeUrl: string | null;
};

export type SteamWishlistCard = {
  appId: number;
  name: string;
  comingSoon: boolean;
  releaseAt: string | null;
  releaseLabel: string | null;
  releaseSort: number | null;
  coverImageId: number | null;
  storeUrl: string | null;
  upcoming: boolean;
};

export type SteamPageData = {
  ownedCount: number;
  wishlistCount: number;
  totalPlaytimeMinutes: number;
  mostPlayed: SteamLibraryCard[];
  recentlyPlayed: SteamLibraryCard[];
  library: SteamLibraryCard[];
  libraryPage: number;
  libraryPages: number;
  wishlist: SteamWishlistCard[];
  wishlistPage: number;
  wishlistPages: number;
};

function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size));
}

function clampPage(value: number, pages: number): number {
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.min(Math.trunc(value), pages);
}

function isUpcoming(comingSoon: boolean, releaseSort: number | null, nowSeconds: number): boolean {
  if (comingSoon) return true;
  return releaseSort != null && releaseSort > nowSeconds;
}

export function steamLibraryForItem(mediaItemId: number): SteamLibraryCard[] {
  const db = getDb();
  return db
    .select()
    .from(schema.steamLibrary)
    .where(eq(schema.steamLibrary.mediaItemId, mediaItemId))
    .all()
    .map((row) => ({
      appId: row.appId,
      name: row.name,
      playtimeMinutes: row.playtimeMinutes,
      playtime2WeeksMinutes: row.playtime2WeeksMinutes,
      lastPlayedAt: row.lastPlayedAt,
      coverImageId: row.coverImageId,
      mediaItemId: row.mediaItemId,
      slug: null,
      storeUrl: row.storeUrl,
    }));
}

export function compareWishlistCards(left: SteamWishlistCard, right: SteamWishlistCard): number {
  const rank = (row: SteamWishlistCard) => {
    if (row.upcoming && row.releaseSort != null) return 0;
    if (row.upcoming) return 1;
    if (row.releaseSort != null) return 2;
    return 3;
  };
  if (rank(left) !== rank(right)) return rank(left) - rank(right);
  if (left.releaseSort == null || right.releaseSort == null) return left.name.localeCompare(right.name);
  if (left.upcoming) return left.releaseSort - right.releaseSort || left.name.localeCompare(right.name);
  return right.releaseSort - left.releaseSort || left.name.localeCompare(right.name);
}

export function steamLastPlayedLabel(playtimeMinutes: number, lastPlayedAt: string | null): string {
  if (lastPlayedAt) return lastPlayedAt.slice(0, 10);
  return playtimeMinutes > 0 ? "Unknown" : "Never";
}

export function getSteamPage(libraryPageRaw = 1, wishlistPageRaw = 1): SteamPageData {
  const db = getDb();
  const hidden = new Set(
    db
      .select()
      .from(schema.userExtensions)
      .all()
      .filter((row) => row.isHidden)
      .map((row) => row.mediaItemId),
  );
  const libraryRows = db
    .select()
    .from(schema.steamLibrary)
    .all()
    .filter((row) => row.mediaItemId == null || !hidden.has(row.mediaItemId));
  const wishlistRows = db.select().from(schema.steamWishlist).all();
  const linkedIds = new Set(libraryRows.map((row) => row.mediaItemId).filter((id): id is number => id != null));
  const slugs = new Map<number, string>();
  if (linkedIds.size > 0) {
    for (const item of db.select({ id: schema.mediaItems.id, slug: schema.mediaItems.slug }).from(schema.mediaItems).all()) {
      if (linkedIds.has(item.id)) slugs.set(item.id, item.slug);
    }
  }

  const library: SteamLibraryCard[] = libraryRows
    .map((row) => ({
      appId: row.appId,
      name: row.name,
      playtimeMinutes: row.playtimeMinutes,
      playtime2WeeksMinutes: row.playtime2WeeksMinutes,
      lastPlayedAt: row.lastPlayedAt,
      coverImageId: row.coverImageId,
      mediaItemId: row.mediaItemId,
      slug: row.mediaItemId ? (slugs.get(row.mediaItemId) ?? null) : null,
      storeUrl: row.storeUrl,
    }))
    .sort((left, right) => right.playtimeMinutes - left.playtimeMinutes || left.name.localeCompare(right.name));

  const nowSeconds = Math.floor(Date.now() / 1000);
  const wishlist: SteamWishlistCard[] = wishlistRows
    .map((row) => ({
      appId: row.appId,
      name: row.name,
      comingSoon: row.comingSoon,
      releaseAt: row.releaseAt,
      releaseLabel: row.releaseLabel,
      releaseSort: row.releaseSort,
      coverImageId: row.coverImageId,
      storeUrl: row.storeUrl,
      upcoming: isUpcoming(row.comingSoon, row.releaseSort, nowSeconds),
    }))
    .sort(compareWishlistCards);

  const libraryPages = pageCount(library.length, STEAM_PAGE_SIZE);
  const wishlistPages = pageCount(wishlist.length, STEAM_PAGE_SIZE);
  const libraryPage = clampPage(libraryPageRaw, libraryPages);
  const wishlistPage = clampPage(wishlistPageRaw, wishlistPages);
  const libraryStart = (libraryPage - 1) * STEAM_PAGE_SIZE;
  const wishlistStart = (wishlistPage - 1) * STEAM_PAGE_SIZE;

  return {
    ownedCount: library.length,
    wishlistCount: wishlist.length,
    totalPlaytimeMinutes: library.reduce((sum, row) => sum + row.playtimeMinutes, 0),
    mostPlayed: library.filter((row) => row.playtimeMinutes > 0).slice(0, 8),
    recentlyPlayed: [...library]
      .filter((row) => row.lastPlayedAt)
      .sort((left, right) => (right.lastPlayedAt ?? "").localeCompare(left.lastPlayedAt ?? ""))
      .slice(0, 8),
    library: library.slice(libraryStart, libraryStart + STEAM_PAGE_SIZE),
    libraryPage,
    libraryPages,
    wishlist: wishlist.slice(wishlistStart, wishlistStart + STEAM_PAGE_SIZE),
    wishlistPage,
    wishlistPages,
  };
}

export function latestSteamSyncAt(): string | null {
  const run = getDb()
    .select()
    .from(schema.syncRuns)
    .where(eq(schema.syncRuns.source, "steam"))
    .orderBy(desc(schema.syncRuns.id))
    .limit(1)
    .get();
  if (!run || (run.status !== "success" && run.status !== "partial")) return null;
  return run.finishedAt ?? null;
}
