import { eq } from "drizzle-orm";
import { getDb, schema } from "../../db";
import { config } from "../config";
import { chromeFetch, retryOnBlocked, sleep } from "../http";
import { linkAchievementsToGames } from "../matching";
import { normalizeTitle, nowIso } from "../normalize";

export type ExophaseGame = {
  master_id: number;
  earned_awards?: number | null;
  total_awards?: number | null;
  percent?: number | null;
  earned_bronze?: number | null;
  earned_silver?: number | null;
  earned_gold?: number | null;
  earned_platinum?: number | null;
  playtimeUnits?: { hours?: number; minutes?: number } | null;
  lastplayed_utc?: number | null;
  resource_standard?: string | null;
  meta?: {
    title?: string;
    environment_slug?: string;
    platforms?: Array<{ name?: string; slug?: string }>;
    endpoint_awards?: string | null;
    total_awards?: number | null;
  };
};

export type ParsedExophaseGame = {
  masterId: string;
  title: string;
  normalizedTitle: string;
  platform: string | null;
  environmentSlug: string | null;
  earnedAwards: number;
  totalAwards: number;
  percent: number;
  earnedBronze: number;
  earnedSilver: number;
  earnedGold: number;
  earnedPlatinum: number;
  playtimeMinutes: number | null;
  lastPlayedAt: string | null;
  awardsUrl: string | null;
  raw: ExophaseGame;
};

function asInt(value: number | null | undefined): number {
  return Number.isFinite(value) ? Number(value) : 0;
}

export function isExophasePayload(payload: unknown): boolean {
  if (Array.isArray(payload)) return true;
  return Boolean(payload && typeof payload === "object" && Array.isArray((payload as { games?: unknown }).games));
}

function gamesFromPayload(payload: unknown): ExophaseGame[] {
  if (Array.isArray(payload)) return payload as ExophaseGame[];
  return (payload as { games?: ExophaseGame[] })?.games ?? [];
}

function lastPlayedIso(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isValidLastPlayedUtc(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  return !Number.isNaN(new Date(value * 1000).getTime());
}

function isExophaseGame(game: unknown): game is ExophaseGame {
  if (!game || typeof game !== "object") return false;
  const row = game as ExophaseGame;
  return (
    Number.isFinite(row.master_id) &&
    typeof row.meta?.title === "string" &&
    row.meta.title.trim().length > 0 &&
    isValidLastPlayedUtc(row.lastplayed_utc)
  );
}

export function validateExophaseImportPayload(payload: unknown): string | null {
  if (!isExophasePayload(payload)) {
    return "Expected { games: ExophaseGame[] } or ExophaseGame[]";
  }
  const games = gamesFromPayload(payload);
  for (const [index, game] of games.entries()) {
    if (!game || typeof game !== "object") {
      return `games[${index}] must be an object`;
    }
    const title = (game as ExophaseGame).meta?.title;
    if (typeof title !== "string" || title.trim().length === 0) {
      return `games[${index}].meta.title must be a non-empty string`;
    }
    if (!isValidLastPlayedUtc((game as ExophaseGame).lastplayed_utc)) {
      return `games[${index}].lastplayed_utc must be a finite epoch timestamp`;
    }
  }
  return null;
}

export function parseExophasePayload(payload: unknown): ParsedExophaseGame[] {
  const games = gamesFromPayload(payload);
  return games
    .filter(isExophaseGame)
    .map((game) => {
      const hours = game.playtimeUnits?.hours ?? 0;
      const minutes = game.playtimeUnits?.minutes ?? 0;
      const playtime = hours * 60 + minutes;
      const lastPlayed = lastPlayedIso(game.lastplayed_utc);
      return {
        masterId: String(game.master_id),
        title: game.meta?.title ?? "Unknown",
        normalizedTitle: normalizeTitle(game.meta?.title ?? ""),
        platform: game.meta?.platforms?.[0]?.name ?? null,
        environmentSlug: game.meta?.environment_slug ?? null,
        earnedAwards: asInt(game.earned_awards),
        totalAwards: asInt(game.total_awards ?? game.meta?.total_awards),
        percent: Math.round(game.percent ?? 0),
        earnedBronze: asInt(game.earned_bronze),
        earnedSilver: asInt(game.earned_silver),
        earnedGold: asInt(game.earned_gold),
        earnedPlatinum: asInt(game.earned_platinum),
        playtimeMinutes: playtime > 0 ? playtime : null,
        lastPlayedAt: lastPlayed,
        awardsUrl: game.meta?.endpoint_awards ?? null,
        raw: game,
      };
    });
}

async function fetchExophasePage(playerId: string, page: number): Promise<unknown> {
  const url = `https://api.exophase.com/public/player/${playerId}/games?page=${page}&environment=&sort=1&showHidden=0`;
  const headers = {
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: "https://www.exophase.com/",
  };
  const impersonated = await retryOnBlocked(() => chromeFetch(url, { headers }));
  if (impersonated.ok) return impersonated.json();
  const fallback = await retryOnBlocked(() => fetch(url, { headers }));
  if (!fallback.ok) {
    throw new Error(`Exophase page ${page} failed with ${fallback.status}`);
  }
  return fallback.json();
}

export function upsertExophaseGames(games: ParsedExophaseGame[]): { processed: number; upserted: number } {
  const db = getDb();
  let processed = 0;
  let upserted = 0;

  for (const game of games) {
    processed += 1;
    const existing = db
      .select()
      .from(schema.achievementSummaries)
      .where(eq(schema.achievementSummaries.exophaseMasterId, game.masterId))
      .get();
    const values = {
      title: game.title,
      normalizedTitle: game.normalizedTitle,
      platform: game.platform,
      environmentSlug: game.environmentSlug,
      earnedAwards: game.earnedAwards,
      totalAwards: game.totalAwards,
      percent: game.percent,
      earnedBronze: game.earnedBronze,
      earnedSilver: game.earnedSilver,
      earnedGold: game.earnedGold,
      earnedPlatinum: game.earnedPlatinum,
      playtimeMinutes: game.playtimeMinutes,
      lastPlayedAt: game.lastPlayedAt,
      awardsUrl: game.awardsUrl,
      rawJson: JSON.stringify(game.raw),
      syncedAt: nowIso(),
    };
    if (existing) {
      db.update(schema.achievementSummaries)
        .set(values)
        .where(eq(schema.achievementSummaries.id, existing.id))
        .run();
    } else {
      db.insert(schema.achievementSummaries)
        .values({
          exophaseMasterId: game.masterId,
          mediaItemId: null,
          ...values,
        })
        .run();
    }
    upserted += 1;
  }

  return { processed, upserted };
}

export async function importExophasePayload(
  payload: unknown,
): Promise<{ processed: number; upserted: number; linked: number }> {
  const games = parseExophasePayload(payload);
  const result = upsertExophaseGames(games);
  const linked = linkAchievementsToGames();
  return { ...result, linked };
}

export async function syncExophase(): Promise<{ processed: number; upserted: number }> {
  const playerId = config.exophasePlayerId();
  let page = 1;
  let processed = 0;
  let upserted = 0;

  while (page < 200) {
    const payload = await fetchExophasePage(playerId, page);
    const games = parseExophasePayload(payload);
    if (games.length === 0) break;
    const result = upsertExophaseGames(games);
    processed += result.processed;
    upserted += result.upserted;
    page += 1;
    await sleep(350);
  }

  linkAchievementsToGames();
  return { processed, upserted };
}
