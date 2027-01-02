import { config } from "../config";
import { compactDetails, emptyDetails, serializeDetails } from "../details";
import { chromeFetch, DEFAULT_FETCH_TIMEOUT_MS, fetchWithRetry } from "../http";
import { linkAchievementsToGames, linkSteamLibraryToGames } from "../matching";
import { clampRating, parseDate, secondsToMinutes, yearFromDate } from "../normalize";
import { upsertMediaFromSource } from "../store";
import { plainText } from "../text";
import type { MediaStatus } from "../../db/schema";

const LISTS = ["playing", "completed", "backlog", "retired", "custom"] as const;

export type HltbGame = {
  id: number;
  game_id: number;
  custom_title: string;
  platform?: string | null;
  play_storefront?: string | null;
  list_playing?: number;
  list_comp?: number;
  list_backlog?: number;
  list_retired?: number;
  list_custom?: number;
  invested_pro?: number;
  invested_sp?: number;
  invested_co?: number;
  invested_mp?: number;
  play_count?: number;
  comp_main?: number;
  comp_plus?: number;
  comp_100?: number;
  comp_all?: number;
  review_score?: number;
  review_score_g?: number;
  review_notes?: string;
  play_notes?: string;
  date_start?: string | null;
  date_complete?: string | null;
  date_added?: string | null;
  release_world?: string | null;
  game_image?: string | null;
  game_type?: string | null;
  comp_plus_g?: number;
  comp_main_notes?: string;
  comp_plus_notes?: string;
  comp_100_notes?: string;
  comp_speed_notes?: string;
  comp_speed100_notes?: string;
  retired_notes?: string;
};

const HLTB_PRIVATE_NOTE_KEYS = [
  "play_notes",
  "comp_main_notes",
  "comp_plus_notes",
  "comp_100_notes",
  "comp_speed_notes",
  "comp_speed100_notes",
  "retired_notes",
] as const;

export function publicHltbRaw(game: HltbGame): Omit<HltbGame, (typeof HLTB_PRIVATE_NOTE_KEYS)[number]> {
  const safe = { ...game };
  for (const key of HLTB_PRIVATE_NOTE_KEYS) {
    delete safe[key];
  }
  return safe;
}

export type ParsedHltbGame = {
  externalId: string;
  title: string;
  platform: string | null;
  storefront: string | null;
  status: MediaStatus;
  rating: number | null;
  ratingRaw: string | null;
  playtimeMinutes: number | null;
  startedAt: string | null;
  completedAt: string | null;
  addedAt: string | null;
  releaseYear: number | null;
  coverUrl: string | null;
  raw: HltbGame;
};

export function mapHltbStatus(game: HltbGame, listHint?: string): MediaStatus {
  if (game.list_playing) return "playing";
  if (game.list_comp) return "completed";
  if (game.list_retired) return "retired";
  if (game.list_backlog) return "backlog";
  if (game.list_custom) return parseDate(game.date_start) ? "playing" : "backlog";
  if (listHint === "playing") return "playing";
  if (listHint === "completed") return "completed";
  if (listHint === "retired") return "retired";
  return "backlog";
}

export function parseHltbPayload(payload: unknown, listHint?: string): ParsedHltbGame[] {
  const games = (payload as { data?: { gamesList?: HltbGame[] } })?.data?.gamesList ?? [];
  return games
    .filter((game) => game.custom_title && (game.id || game.game_id))
    .map((game) => {
      const invested = game.invested_pro || game.invested_sp || 0;
      return {
        externalId: String(game.id || game.game_id),
        title: game.custom_title,
        platform: game.platform ?? null,
        storefront: game.play_storefront ?? null,
        status: mapHltbStatus(game, listHint),
        rating: clampRating(game.review_score),
        ratingRaw: game.review_score ? String(game.review_score) : null,
        playtimeMinutes: secondsToMinutes(invested),
        startedAt: parseDate(game.date_start),
        completedAt: parseDate(game.date_complete),
        addedAt: parseDate(game.date_added),
        releaseYear: yearFromDate(game.release_world),
        coverUrl: game.game_image ? `https://howlongtobeat.com/games/${game.game_image}` : null,
        raw: game,
      };
    });
}

async function fetchHltbList(userId: string, list: string): Promise<unknown> {
  const response = await fetchWithRetry(() =>
    chromeFetch(`https://howlongtobeat.com/api/user/${userId}/games/list`, {
      method: "POST",
      timeout: DEFAULT_FETCH_TIMEOUT_MS,
      headers: {
        "Content-Type": "application/json",
        Accept: "*/*",
        Origin: "https://howlongtobeat.com",
        Referer: "https://howlongtobeat.com/",
      },
      body: JSON.stringify({
        user_id: Number(userId),
        toggleType: "Single List",
        lists: [list],
        set_playstyle: "comp_plus",
        name: "",
        platform: { mode: "include", values: [] },
        storefront: { mode: "include", values: [] },
        sortBy: "name",
        sortFlip: 0,
        view: "",
        random: 0,
        limit: 5000,
        currentUserHome: false,
      }),
    }),
  );
  if (!response.ok) {
    throw new Error(`HLTB list ${list} failed with ${response.status}`);
  }
  return response.json();
}

export async function syncHltb(): Promise<{
  processed: number;
  upserted: number;
  partial?: boolean;
  message?: string;
}> {
  const userId = config.hltbUserId();
  const seen = new Set<string>();
  const failedLists: string[] = [];
  let processed = 0;
  let upserted = 0;
  let succeededLists = 0;

  for (const list of LISTS) {
    let payload: unknown;
    try {
      payload = await fetchHltbList(userId, list);
      succeededLists += 1;
    } catch (error) {
      failedLists.push(`${list}: ${error instanceof Error ? error.message : "request failed"}`);
      continue;
    }
    const games = parseHltbPayload(payload, list);
    for (const game of games) {
      processed += 1;
      if (seen.has(game.externalId)) continue;
      seen.add(game.externalId);
      await upsertMediaFromSource({
        mediaType: "game",
        title: game.title,
        subtitle: game.platform,
        releaseYear: game.releaseYear,
        status: game.status,
        rating: game.rating,
        playtimeMinutes: game.playtimeMinutes,
        startedAt: game.startedAt,
        completedAt: game.completedAt,
        addedAt: game.addedAt,
        primarySource: "hltb",
        source: "hltb",
        externalId: game.externalId,
        externalUrl: `https://howlongtobeat.com/game/${game.raw.game_id}`,
        ratingRaw: game.ratingRaw,
        platform: game.platform,
        storefront: game.storefront,
        rawJson: publicHltbRaw(game.raw),
        detailsJson: serializeDetails(
          compactDetails({
            ...emptyDetails(),
            platform: game.platform,
            storefront: game.storefront,
            playCount: game.raw.play_count ?? null,
            playtimeMainMinutes: secondsToMinutes(game.raw.comp_main),
            playtimeExtrasMinutes: secondsToMinutes(game.raw.comp_plus),
            playtimeCompletionistMinutes: secondsToMinutes(game.raw.comp_100),
            playtimeCoopMinutes: secondsToMinutes(game.raw.invested_co),
            playtimeMultiplayerMinutes: secondsToMinutes(game.raw.invested_mp),
            communityPlaytimeMinutes: secondsToMinutes(game.raw.comp_all),
            communityPlusMinutes: secondsToMinutes(game.raw.comp_plus_g),
            communityScore: game.raw.review_score_g ?? null,
            gameType: game.raw.game_type ?? null,
            review: plainText(game.raw.review_notes),
            releaseDate: parseDate(game.raw.release_world),
            userRating: game.raw.review_score ?? null,
            dateAdded: game.addedAt,
          }),
        ),
        coverUrl: game.coverUrl,
      });
      upserted += 1;
    }
  }

  if (succeededLists === 0) {
    throw new Error(`HLTB sync failed. ${failedLists.join("; ")}`);
  }

  linkAchievementsToGames();
  linkSteamLibraryToGames();
  if (failedLists.length === 0) return { processed, upserted };
  return {
    processed,
    upserted,
    partial: true,
    message: `Partial HLTB sync. Failed lists: ${failedLists.join("; ")}`,
  };
}
