import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "../../db";
import { config } from "../config";
import { fetchWithRetry, sleep } from "../http";
import { cacheImage } from "../images";
import { linkSteamLibraryToGames } from "../matching";
import { nowIso } from "../normalize";

const STORE_BATCH_SIZE = 80;
const COVER_CONCURRENCY = 6;
const STEAM_ASSET_HOST = "https://shared.steamstatic.com/store_item_assets/";

export type SteamOwnedGame = {
  appId: number;
  name: string;
  playtimeMinutes: number;
  playtime2WeeksMinutes: number | null;
  lastPlayedAt: string | null;
  iconHash: string | null;
};

export type SteamWishlistItem = {
  appId: number;
  priority: number | null;
  addedAt: string | null;
};

export type SteamRelease = {
  comingSoon: boolean;
  releaseAt: string | null;
  releaseLabel: string;
  releaseSort: number | null;
};

export type SteamStoreItem = {
  appId: number;
  name: string;
  storeUrl: string;
  imageUrl: string | null;
  release: SteamRelease;
};

type StoreAssets = {
  asset_url_format?: string;
  library_capsule?: string;
  library_600x900?: string;
  header?: string;
};

type StoreRelease = {
  steam_release_date?: number;
  original_release_date?: number;
  original_steam_release_date?: number;
  is_coming_soon?: boolean;
  coming_soon_display?: string;
  custom_release_date_message?: string;
};

function asPositiveInt(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.trunc(number);
}

function unixToIso(value: unknown): string | null {
  const seconds = asPositiveInt(value);
  if (!seconds) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function unixToDay(value: unknown): string | null {
  const iso = unixToIso(value);
  return iso ? iso.slice(0, 10) : null;
}

export function steamStoreUrl(appId: number): string {
  return `https://store.steampowered.com/app/${appId}`;
}

export function steamHeaderUrl(appId: number): string {
  return `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`;
}

export function steamAssetUrl(appId: number, assets: StoreAssets | null | undefined): string | null {
  const file = assets?.library_capsule || assets?.library_600x900 || assets?.header;
  const format = assets?.asset_url_format;
  if (file && format) {
    return `${STEAM_ASSET_HOST}${format.replace("${FILENAME}", file)}`;
  }
  if (file) {
    return `${STEAM_ASSET_HOST}steam/apps/${appId}/${file}`;
  }
  return steamHeaderUrl(appId);
}

export function parseSteamRelease(release: StoreRelease | null | undefined): SteamRelease {
  const comingSoon = Boolean(release?.is_coming_soon);
  const display = release?.coming_soon_display ?? "";
  const custom = release?.custom_release_date_message?.trim() || "";
  const stamp =
    asPositiveInt(release?.steam_release_date) ??
    asPositiveInt(release?.original_steam_release_date) ??
    asPositiveInt(release?.original_release_date);
  const day = stamp ? unixToDay(stamp) : null;
  const year = day ? day.slice(0, 4) : null;
  const month = day
    ? new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(
        new Date(`${day}T00:00:00Z`),
      )
    : null;

  let releaseLabel = "Release date unknown";
  if (display === "date_year" && year) releaseLabel = year;
  else if (display === "date_month" && month) releaseLabel = month;
  else if (display === "date_quarter" && day) {
    const quarter = Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1;
    releaseLabel = `Q${quarter} ${year}`;
  } else if (day && display !== "text_tba" && display !== "text_comingsoon") {
    releaseLabel = day;
  } else if (custom) {
    releaseLabel = custom;
  } else if (comingSoon) {
    releaseLabel = "Coming soon";
  } else if (day) {
    releaseLabel = day;
  }

  return {
    comingSoon,
    releaseAt: day,
    releaseLabel,
    releaseSort: stamp,
  };
}

export function parseOwnedGames(payload: unknown): SteamOwnedGame[] {
  const games = (payload as { response?: { games?: unknown } })?.response?.games;
  if (!Array.isArray(games)) return [];
  const parsed: SteamOwnedGame[] = [];
  for (const row of games) {
    if (!row || typeof row !== "object") continue;
    const game = row as Record<string, unknown>;
    const appId = asPositiveInt(game.appid);
    if (!appId) continue;
    const name = typeof game.name === "string" && game.name.trim() ? game.name.trim() : `App ${appId}`;
    const forever = Number(game.playtime_forever);
    const recent = Number(game.playtime_2weeks);
    parsed.push({
      appId,
      name,
      playtimeMinutes: Number.isFinite(forever) && forever > 0 ? Math.round(forever) : 0,
      playtime2WeeksMinutes: Number.isFinite(recent) && recent > 0 ? Math.round(recent) : null,
      lastPlayedAt: unixToIso(game.rtime_last_played),
      iconHash: typeof game.img_icon_url === "string" && game.img_icon_url ? game.img_icon_url : null,
    });
  }
  return parsed;
}

export function parseWishlist(payload: unknown): SteamWishlistItem[] {
  const items = (payload as { response?: { items?: unknown } })?.response?.items;
  if (!Array.isArray(items)) return [];
  const parsed: SteamWishlistItem[] = [];
  for (const row of items) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const appId = asPositiveInt(item.appid);
    if (!appId) continue;
    const priority = Number(item.priority);
    parsed.push({
      appId,
      priority: Number.isFinite(priority) ? priority : null,
      addedAt: unixToIso(item.date_added),
    });
  }
  return parsed;
}

export function parseStoreItems(payload: unknown): Map<number, SteamStoreItem> {
  const items = (payload as { response?: { store_items?: unknown } })?.response?.store_items;
  const parsed = new Map<number, SteamStoreItem>();
  if (!Array.isArray(items)) return parsed;
  for (const row of items) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    if (item.success != null && item.success !== 1) continue;
    const appId = asPositiveInt(item.appid) ?? asPositiveInt(item.id);
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!appId || !name) continue;
    parsed.set(appId, {
      appId,
      name,
      storeUrl: steamStoreUrl(appId),
      imageUrl: steamAssetUrl(appId, (item.assets as StoreAssets | undefined) ?? null),
      release: parseSteamRelease((item.release as StoreRelease | undefined) ?? null),
    });
  }
  return parsed;
}

export function canPruneSteamRows(previousCount: number, nextCount: number): boolean {
  if (nextCount <= 0) return false;
  if (previousCount <= 0) return true;
  return nextCount >= Math.ceil(previousCount * 0.5);
}

export function steamIdsFingerprint(ids: number[]): string {
  return [...new Set(ids)].sort((left, right) => left - right).join(",");
}

export function decideSteamPrune(
  previousCount: number,
  nextIds: number[],
  pending?: { pendingCount: number | null; pendingFingerprint: string | null } | null,
): {
  prune: boolean;
  skipped: boolean;
  pendingCount: number | null;
  pendingFingerprint: string | null;
} {
  const nextCount = nextIds.length;
  if (nextCount <= 0) {
    return { prune: false, skipped: false, pendingCount: null, pendingFingerprint: null };
  }
  if (canPruneSteamRows(previousCount, nextCount)) {
    return { prune: true, skipped: false, pendingCount: null, pendingFingerprint: null };
  }
  const fingerprint = steamIdsFingerprint(nextIds);
  if (pending?.pendingCount === nextCount && pending.pendingFingerprint === fingerprint) {
    return { prune: true, skipped: false, pendingCount: null, pendingFingerprint: null };
  }
  return { prune: false, skipped: true, pendingCount: nextCount, pendingFingerprint: fingerprint };
}

export function redactSteamUrl(url: string): string {
  return url.replace(/([?&]key=)[^&]*/gi, "$1REDACTED");
}

export async function mapPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let index = 0;
  async function run(): Promise<void> {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      if (current === undefined) return;
      await worker(current);
    }
  }
  const workers = Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, () => run());
  await Promise.all(workers);
}

const STEAM_TIMEOUT_MS = 30_000;
const STEAM_DEADLINE_MS = 60_000;

async function steamJson(url: string): Promise<unknown> {
  const deadlineAt = Date.now() + STEAM_DEADLINE_MS;
  try {
    const response = await fetchWithRetry(
      () => {
        const remaining = deadlineAt - Date.now();
        return fetch(url, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(Math.max(1, Math.min(STEAM_TIMEOUT_MS, remaining))),
        });
      },
      { deadlineMs: STEAM_DEADLINE_MS },
    );
    if (!response.ok) {
      throw new Error(`Steam request failed (${response.status})`);
    }
    return response.json();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Steam request failed";
    throw new Error(redactSteamUrl(message));
  }
}

async function fetchOwnedGames(): Promise<SteamOwnedGame[]> {
  const key = config.steamApiKey();
  const params = new URLSearchParams({
    steamid: config.steamId(),
    include_appinfo: "1",
    include_played_free_games: "1",
    format: "json",
    key,
  });
  const payload = await steamJson(`https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?${params}`);
  return parseOwnedGames(payload);
}

async function fetchWishlist(): Promise<SteamWishlistItem[]> {
  const params = new URLSearchParams({ steamid: config.steamId() });
  const payload = await steamJson(`https://api.steampowered.com/IWishlistService/GetWishlist/v1/?${params}`);
  return parseWishlist(payload);
}

async function fetchStoreItems(appIds: number[]): Promise<{ store: Map<number, SteamStoreItem>; failedBatches: number }> {
  const store = new Map<number, SteamStoreItem>();
  let failedBatches = 0;
  for (let index = 0; index < appIds.length; index += STORE_BATCH_SIZE) {
    const batch = appIds.slice(index, index + STORE_BATCH_SIZE);
    const input = {
      ids: batch.map((appid) => ({ appid })),
      context: { language: "english", country_code: "US", steam_realm: 1 },
      data_request: { include_assets: true, include_release: true, include_basic_info: true },
    };
    const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(
      JSON.stringify(input),
    )}`;
    try {
      const payload = await steamJson(url);
      for (const [appId, item] of parseStoreItems(payload)) {
        store.set(appId, item);
      }
    } catch {
      failedBatches += 1;
    }
    if (index + STORE_BATCH_SIZE < appIds.length) await sleep(200);
  }
  return { store, failedBatches };
}

function readPruneGuard(scope: "library" | "wishlist") {
  return getDb().select().from(schema.steamPruneGuard).where(eq(schema.steamPruneGuard.scope, scope)).get();
}

function writePruneGuard(
  scope: "library" | "wishlist",
  pendingCount: number | null,
  pendingFingerprint: string | null,
): void {
  const db = getDb();
  const existing = readPruneGuard(scope);
  if (existing) {
    db.update(schema.steamPruneGuard)
      .set({ pendingCount, pendingFingerprint })
      .where(eq(schema.steamPruneGuard.scope, scope))
      .run();
    return;
  }
  db.insert(schema.steamPruneGuard).values({ scope, pendingCount, pendingFingerprint }).run();
}

function applySteamPrune(scope: "library" | "wishlist", previousCount: number, nextIds: number[], notes: string[]): void {
  const decision = decideSteamPrune(previousCount, nextIds, readPruneGuard(scope));
  writePruneGuard(scope, decision.pendingCount, decision.pendingFingerprint);
  if (decision.prune) {
    pruneMissing(scope, nextIds);
    return;
  }
  if (decision.skipped) {
    notes.push(
      `${scope === "library" ? "Library" : "Wishlist"} prune skipped until the smaller result is confirmed.`,
    );
  }
}

type CoverJob = {
  table: "library" | "wishlist";
  appId: number;
  url: string;
};

function reuseLinkedLibraryCovers(): void {
  const db = getDb();
  const rows = db.select().from(schema.steamLibrary).all();
  for (const row of rows) {
    if (row.coverImageId || row.mediaItemId == null) continue;
    const media = db.select({ coverImageId: schema.mediaItems.coverImageId }).from(schema.mediaItems).where(eq(schema.mediaItems.id, row.mediaItemId)).get();
    if (!media?.coverImageId) continue;
    db.update(schema.steamLibrary).set({ coverImageId: media.coverImageId }).where(eq(schema.steamLibrary.appId, row.appId)).run();
  }
}

export function steamCoverFallbackUrl(url: string, appId: number): string | null {
  const header = steamHeaderUrl(appId);
  return url === header ? null : header;
}

async function cacheSteamCover(url: string, appId: number): Promise<number | null> {
  const primary = await cacheImage(url, "steam");
  if (primary) return primary;
  const fallback = steamCoverFallbackUrl(url, appId);
  if (!fallback) return null;
  return cacheImage(fallback, "steam");
}

export async function fillSteamCovers(): Promise<{ filled: number; failed: number }> {
  reuseLinkedLibraryCovers();
  const db = getDb();
  const wishlistJobs: CoverJob[] = [];
  const playedJobs: CoverJob[] = [];
  const unplayedJobs: CoverJob[] = [];

  for (const row of db.select().from(schema.steamWishlist).all()) {
    if (row.coverImageId) continue;
    const url = row.headerImageUrl ?? steamHeaderUrl(row.appId);
    wishlistJobs.push({ table: "wishlist", appId: row.appId, url });
  }
  for (const row of db.select().from(schema.steamLibrary).all()) {
    if (row.coverImageId) continue;
    const url = row.headerImageUrl ?? steamHeaderUrl(row.appId);
    const job: CoverJob = { table: "library", appId: row.appId, url };
    if (row.playtimeMinutes > 0 || row.lastPlayedAt) playedJobs.push(job);
    else unplayedJobs.push(job);
  }

  const jobs = [...wishlistJobs, ...playedJobs, ...unplayedJobs];
  let filled = 0;
  let failed = 0;

  await mapPool(jobs, COVER_CONCURRENCY, async (job) => {
    try {
      const coverImageId = await cacheSteamCover(job.url, job.appId);
      if (!coverImageId) {
        failed += 1;
        return;
      }
      if (job.table === "library") {
        db.update(schema.steamLibrary).set({ coverImageId }).where(eq(schema.steamLibrary.appId, job.appId)).run();
      } else {
        db.update(schema.steamWishlist).set({ coverImageId }).where(eq(schema.steamWishlist.appId, job.appId)).run();
      }
      filled += 1;
    } catch {
      failed += 1;
    }
  });

  return { filled, failed };
}

function pruneMissing(table: "library" | "wishlist", keepIds: number[]): void {
  const db = getDb();
  if (table === "library") {
    const existing = db.select({ appId: schema.steamLibrary.appId }).from(schema.steamLibrary).all();
    const keep = new Set(keepIds);
    const remove = existing.map((row) => row.appId).filter((appId) => !keep.has(appId));
    if (remove.length > 0) {
      db.delete(schema.steamLibrary).where(inArray(schema.steamLibrary.appId, remove)).run();
    }
    return;
  }
  const existing = db.select({ appId: schema.steamWishlist.appId }).from(schema.steamWishlist).all();
  const keep = new Set(keepIds);
  const remove = existing.map((row) => row.appId).filter((appId) => !keep.has(appId));
  if (remove.length > 0) {
    db.delete(schema.steamWishlist).where(inArray(schema.steamWishlist.appId, remove)).run();
  }
}

export async function syncSteam(): Promise<{
  processed: number;
  upserted: number;
  skipped?: boolean;
  message?: string;
}> {
  const steamId = config.steamId();
  if (!steamId) {
    return { processed: 0, upserted: 0, skipped: true, message: "STEAM_ID is not set. Steam sync skipped." };
  }

  const db = getDb();
  const notes: string[] = [];
  let owned: SteamOwnedGame[] | null = null;
  let wishlist: SteamWishlistItem[] | null = null;

  if (config.steamApiKey()) {
    try {
      owned = await fetchOwnedGames();
      if (owned.length === 0) {
        notes.push("Owned library fetch returned no games. Existing Steam library rows were kept.");
        owned = null;
      }
    } catch (error) {
      notes.push(error instanceof Error ? error.message : "Owned library fetch failed");
      owned = null;
    }
  } else {
    notes.push("Owned library skipped because STEAM_API_KEY is not set.");
  }

  try {
    wishlist = await fetchWishlist();
    if (wishlist.length === 0) {
      notes.push("Wishlist fetch returned no items. Existing Steam wishlist rows were kept.");
      wishlist = null;
    }
  } catch (error) {
    notes.push(error instanceof Error ? error.message : "Wishlist fetch failed");
    wishlist = null;
  }

  if (!owned && !wishlist) {
    throw new Error(notes.join(" ") || "Steam sync failed");
  }

  const appIds = [...new Set([...(owned ?? []).map((game) => game.appId), ...(wishlist ?? []).map((item) => item.appId)])];
  let store = new Map<number, SteamStoreItem>();
  if (appIds.length > 0) {
    const fetched = await fetchStoreItems(appIds);
    store = fetched.store;
    if (fetched.failedBatches > 0) {
      notes.push(
        fetched.store.size === 0
          ? "Store metadata fetch failed. Existing Steam names, release dates, and covers were kept."
          : "Some store metadata batches failed. Existing Steam names, release dates, and covers were kept for those rows.",
      );
    }
  }

  const syncedAt = nowIso();
  let upserted = 0;

  if (owned) {
    const previous = db.select({ appId: schema.steamLibrary.appId }).from(schema.steamLibrary).all().length;
    for (const game of owned) {
      const meta = store.get(game.appId);
      const existing = db.select().from(schema.steamLibrary).where(eq(schema.steamLibrary.appId, game.appId)).get();
      const imageUrl = meta?.imageUrl ?? existing?.headerImageUrl ?? steamHeaderUrl(game.appId);
      const coverImageId = meta?.imageUrl
        ? existing?.headerImageUrl === imageUrl
          ? (existing.coverImageId ?? null)
          : null
        : (existing?.coverImageId ?? null);
      const values = {
        name: meta?.name ?? existing?.name ?? game.name,
        playtimeMinutes: game.playtimeMinutes,
        playtime2WeeksMinutes: game.playtime2WeeksMinutes,
        lastPlayedAt: game.lastPlayedAt,
        coverImageId,
        headerImageUrl: imageUrl,
        storeUrl: meta?.storeUrl ?? existing?.storeUrl ?? steamStoreUrl(game.appId),
        rawJson: JSON.stringify({ game, store: meta ?? null }),
        syncedAt,
      };
      if (existing) {
        db.update(schema.steamLibrary).set(values).where(eq(schema.steamLibrary.appId, game.appId)).run();
      } else {
        db.insert(schema.steamLibrary)
          .values({
            appId: game.appId,
            mediaItemId: null,
            matchConfidence: null,
            ...values,
          })
          .run();
      }
      upserted += 1;
    }
    applySteamPrune(
      "library",
      previous,
      owned.map((game) => game.appId),
      notes,
    );
  }

  if (wishlist) {
    const previous = db.select({ appId: schema.steamWishlist.appId }).from(schema.steamWishlist).all().length;
    for (const item of wishlist) {
      const meta = store.get(item.appId);
      const existing = db.select().from(schema.steamWishlist).where(eq(schema.steamWishlist.appId, item.appId)).get();
      const imageUrl = meta?.imageUrl ?? existing?.headerImageUrl ?? steamHeaderUrl(item.appId);
      const coverImageId = meta?.imageUrl
        ? existing?.headerImageUrl === imageUrl
          ? (existing.coverImageId ?? null)
          : null
        : (existing?.coverImageId ?? null);
      const release = meta?.release ??
        (existing
          ? {
              comingSoon: existing.comingSoon,
              releaseAt: existing.releaseAt,
              releaseLabel: existing.releaseLabel ?? "Release date unknown",
              releaseSort: existing.releaseSort,
            }
          : parseSteamRelease(null));
      const values = {
        name: meta?.name ?? existing?.name ?? `App ${item.appId}`,
        priority: item.priority,
        addedAt: item.addedAt,
        comingSoon: release.comingSoon,
        releaseAt: release.releaseAt,
        releaseLabel: release.releaseLabel,
        releaseSort: release.releaseSort,
        coverImageId,
        headerImageUrl: imageUrl,
        storeUrl: meta?.storeUrl ?? existing?.storeUrl ?? steamStoreUrl(item.appId),
        rawJson: JSON.stringify({ item, store: meta ?? null }),
        syncedAt,
      };
      if (existing) {
        db.update(schema.steamWishlist).set(values).where(eq(schema.steamWishlist.appId, item.appId)).run();
      } else {
        db.insert(schema.steamWishlist)
          .values({
            appId: item.appId,
            ...values,
          })
          .run();
      }
      upserted += 1;
    }
    applySteamPrune(
      "wishlist",
      previous,
      wishlist.map((item) => item.appId),
      notes,
    );
  }

  const linked = owned ? linkSteamLibraryToGames() : 0;
  try {
    await fillSteamCovers();
  } catch {
    notes.push("Steam cover cache failed. The rest of the sync was kept.");
  }
  const processed = (owned?.length ?? 0) + (wishlist?.length ?? 0);
  const message = [
    owned ? `${owned.length} owned` : "owned skipped",
    wishlist ? `${wishlist.length} wishlist` : "wishlist skipped",
    owned ? `${linked} linked to HLTB` : null,
    ...notes,
  ]
    .filter(Boolean)
    .join(". ");

  return { processed, upserted, message };
}
