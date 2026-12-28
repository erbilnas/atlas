import * as cheerio from "cheerio";
import { config } from "../config";
import { compactDetails, emptyDetails, serializeDetails } from "../details";
import { retryWaitMs, sleep } from "../http";
import { clampRating, parseDate } from "../normalize";
import { upsertMediaFromSource } from "../store";
import type { MediaStatus } from "../../db/schema";

export type ParsedBggGame = {
  externalId: string;
  title: string;
  releaseYear: number | null;
  status: MediaStatus;
  rating: number | null;
  ratingRaw: string | null;
  playCount: number;
  coverUrl: string | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  minPlaytime: number | null;
  maxPlaytime: number | null;
  playingTime: number | null;
  communityAverage: number | null;
  rank: number | null;
};

export type ParsedBggPlay = {
  playId: string;
  objectId: string;
  name: string;
  date: string | null;
  quantity: number;
};

export type ParsedBggPlaysPage = {
  plays: ParsedBggPlay[];
  total: number | null;
  page: number | null;
};

export type BggCollectionFlags = {
  playCount: number;
  own: boolean;
  wishlist: boolean;
  wantToBuy: boolean;
  want: boolean;
  wantToPlay: boolean;
  preordered: boolean;
  prevOwned: boolean;
};

const BGG_PLAYS_PAGE_SIZE = 100;
const BGG_PLAYS_PAGE_CAP = 50;
export const BGG_PLAYS_PAGE_DELAY_MS = 1500;
const BGG_RETRY_STATUSES = new Set([202, 429, 503]);

async function fetchBggXml(url: string, token: string): Promise<string> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/xml,text/xml",
      },
    });
    if (BGG_RETRY_STATUSES.has(response.status)) {
      if (attempt === 5) break;
      const fallbackMs = 1000 * (attempt + 1);
      const waitMs =
        response.status === 202 ? fallbackMs : retryWaitMs(response.headers.get("retry-after"), fallbackMs);
      await sleep(waitMs);
      continue;
    }
    if (!response.ok) {
      throw new Error(`BGG request failed (${response.status}) for ${url}`);
    }
    return response.text();
  }
  throw new Error(`BGG request stayed queued or rate-limited for ${url}`);
}

function statusFlag(value: string | undefined): boolean {
  return value === "1";
}

export function bggCollectionStatus(flags: BggCollectionFlags): MediaStatus {
  if (flags.playCount > 0) return "completed";
  if (flags.own) return "backlog";
  if (flags.wishlist || flags.wantToBuy || flags.want || flags.wantToPlay || flags.preordered) {
    return "watchlist";
  }
  return "retired";
}

export function latestBggPlayDate(plays: ParsedBggPlay[]): string | null {
  let latest: string | null = null;
  for (const play of plays) {
    const date = parseDate(play.date);
    if (!date) continue;
    if (!latest || date > latest) latest = date;
  }
  return latest;
}

export function parseBggCollection(xml: string): ParsedBggGame[] {
  const $ = cheerio.load(xml, { xml: true });
  const games: ParsedBggGame[] = [];
  $("item").each((_, element) => {
    const item = $(element);
    const title = item.find("name").first().text().trim();
    const externalId = item.attr("objectid");
    if (!title || !externalId) return;
    const ratingRaw = item.find("stats > rating").attr("value") ?? item.find("rating").attr("value") ?? "";
    const ratingNumber = Number(ratingRaw);
    const statusNode = item.find("status");
    const playCount = Number(item.find("numplays").text() || "0");
    const status = bggCollectionStatus({
      playCount,
      own: statusFlag(statusNode.attr("own")),
      wishlist: statusFlag(statusNode.attr("wishlist")),
      wantToBuy: statusFlag(statusNode.attr("wanttobuy")),
      want: statusFlag(statusNode.attr("want")),
      wantToPlay: statusFlag(statusNode.attr("wanttoplay")),
      preordered: statusFlag(statusNode.attr("preordered")),
      prevOwned: statusFlag(statusNode.attr("prevowned")),
    });
    const stats = item.find("stats").first();
    const average = Number(stats.find("rating > average").attr("value") ?? "");
    const rankValue = Number(stats.find("rating ranks rank[name='boardgame']").attr("value") ?? "");
    games.push({
      externalId,
      title,
      releaseYear: Number(item.find("yearpublished").first().text()) || null,
      status,
      rating: Number.isFinite(ratingNumber) && ratingNumber > 0 ? clampRating(ratingNumber * 10) : null,
      ratingRaw: ratingRaw && ratingRaw !== "N/A" ? ratingRaw : null,
      playCount,
      coverUrl: item.find("image").first().text().trim() || item.find("thumbnail").first().text().trim() || null,
      minPlayers: Number(stats.attr("minplayers") || "") || null,
      maxPlayers: Number(stats.attr("maxplayers") || "") || null,
      minPlaytime: Number(stats.attr("minplaytime") || "") || null,
      maxPlaytime: Number(stats.attr("maxplaytime") || "") || null,
      playingTime: Number(stats.attr("playingtime") || "") || null,
      communityAverage: Number.isFinite(average) && average > 0 ? average : null,
      rank: Number.isFinite(rankValue) && rankValue > 0 ? rankValue : null,
    });
  });
  return games;
}

export function parseBggPlays(xml: string): ParsedBggPlay[] {
  return parseBggPlaysPage(xml).plays;
}

export function parseBggPlaysPage(xml: string): ParsedBggPlaysPage {
  const $ = cheerio.load(xml, { xml: true });
  const root = $("plays").first();
  const totalValue = Number(root.attr("total") ?? "");
  const pageValue = Number(root.attr("page") ?? "");
  const plays: ParsedBggPlay[] = [];
  $("play").each((_, element) => {
    const play = $(element);
    const item = play.find("item").first();
    plays.push({
      playId: play.attr("id") ?? "",
      objectId: item.attr("objectid") ?? "",
      name: item.attr("name") ?? "",
      date: play.attr("date") ?? null,
      quantity: Number(play.attr("quantity") || "1"),
    });
  });
  return {
    plays: plays.filter((play) => play.playId && play.objectId),
    total: Number.isFinite(totalValue) && totalValue >= 0 ? totalValue : null,
    page: Number.isFinite(pageValue) && pageValue > 0 ? pageValue : null,
  };
}

export async function fetchBggPlays(
  username: string,
  token: string,
  pageDelayMs = BGG_PLAYS_PAGE_DELAY_MS,
): Promise<ParsedBggPlay[]> {
  const plays: ParsedBggPlay[] = [];
  for (let page = 1; page <= BGG_PLAYS_PAGE_CAP; page += 1) {
    const xml = await fetchBggXml(
      `https://boardgamegeek.com/xmlapi2/plays?username=${encodeURIComponent(username)}&page=${page}`,
      token,
    );
    const parsed = parseBggPlaysPage(xml);
    plays.push(...parsed.plays);
    if (parsed.plays.length === 0) break;
    if (parsed.total != null && plays.length >= parsed.total) break;
    if (parsed.total == null && parsed.plays.length < BGG_PLAYS_PAGE_SIZE) break;
    if (page === BGG_PLAYS_PAGE_CAP) {
      console.warn(`BGG plays pagination capped at ${BGG_PLAYS_PAGE_CAP} pages for ${username}`);
      break;
    }
    if (pageDelayMs > 0) await sleep(pageDelayMs);
  }
  return plays;
}

function playCountFromLog(gamePlays: ParsedBggPlay[]): number {
  return gamePlays.reduce((sum, play) => sum + (play.quantity > 0 ? play.quantity : 1), 0);
}

async function upsertBggGame(game: ParsedBggGame, gamePlays: ParsedBggPlay[]): Promise<void> {
  const played = game.playCount > 0 || gamePlays.length > 0;
  await upsertMediaFromSource({
    mediaType: "boardgame",
    title: game.title,
    releaseYear: game.releaseYear,
    status: played ? "completed" : game.status,
    rating: game.rating,
    playtimeMinutes: null,
    completedAt: latestBggPlayDate(gamePlays),
    primarySource: "bgg",
    source: "bgg",
    externalId: game.externalId,
    externalUrl: `https://boardgamegeek.com/boardgame/${game.externalId}`,
    ratingRaw: game.ratingRaw,
    rawJson: { game, plays: gamePlays },
    detailsJson: serializeDetails(
      compactDetails({
        ...emptyDetails(),
        playCount: game.playCount || playCountFromLog(gamePlays) || null,
        minPlayers: game.minPlayers,
        maxPlayers: game.maxPlayers,
        minPlaytime: game.minPlaytime,
        maxPlaytime: game.maxPlaytime,
        playingTime: game.playingTime,
        communityAverage: game.communityAverage,
        communityRating: game.communityAverage,
        rank: game.rank,
        playLog: gamePlays.map((play) => ({ date: play.date, quantity: play.quantity })),
      }),
    ),
    coverUrl: game.coverUrl,
  });
}

function gameFromPlays(objectId: string, gamePlays: ParsedBggPlay[]): ParsedBggGame {
  const title = gamePlays.find((play) => play.name.trim())?.name.trim() || `Board game ${objectId}`;
  return {
    externalId: objectId,
    title,
    releaseYear: null,
    status: "completed",
    rating: null,
    ratingRaw: null,
    playCount: playCountFromLog(gamePlays),
    coverUrl: null,
    minPlayers: null,
    maxPlayers: null,
    minPlaytime: null,
    maxPlaytime: null,
    playingTime: null,
    communityAverage: null,
    rank: null,
  };
}

export async function syncBgg(): Promise<{ processed: number; upserted: number; skipped?: boolean; message?: string }> {
  const token = config.bggApiToken();
  if (!token) {
    return {
      processed: 0,
      upserted: 0,
      skipped: true,
      message: "BGG_API_TOKEN is not set. BoardGameGeek sync skipped until a token is approved.",
    };
  }

  const username = config.bggUsername();
  const collectionXml = await fetchBggXml(
    `https://boardgamegeek.com/xmlapi2/collection?username=${encodeURIComponent(username)}&stats=1`,
    token,
  );
  const games = parseBggCollection(collectionXml);
  const plays = await fetchBggPlays(username, token);
  const playsByGame = new Map<string, ParsedBggPlay[]>();
  for (const play of plays) {
    const list = playsByGame.get(play.objectId) ?? [];
    list.push(play);
    playsByGame.set(play.objectId, list);
  }

  let upserted = 0;
  const seen = new Set<string>();
  for (const game of games) {
    seen.add(game.externalId);
    await upsertBggGame(game, playsByGame.get(game.externalId) ?? []);
    upserted += 1;
  }

  let playedOnlyCount = 0;
  for (const [objectId, gamePlays] of playsByGame) {
    if (seen.has(objectId) || gamePlays.length === 0) continue;
    await upsertBggGame(gameFromPlays(objectId, gamePlays), gamePlays);
    playedOnlyCount += 1;
    upserted += 1;
  }

  return { processed: games.length + playedOnlyCount, upserted };
}
