import * as cheerio from "cheerio";
import { config } from "../config";
import { compactDetails, emptyDetails, serializeDetails } from "../details";
import { sleep } from "../http";
import { clampRating } from "../normalize";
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

async function fetchBggXml(url: string, token: string): Promise<string> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/xml,text/xml",
      },
    });
    if (response.status === 202) {
      await sleep(1000 * (attempt + 1));
      continue;
    }
    if (!response.ok) {
      throw new Error(`BGG request failed (${response.status}) for ${url}`);
    }
    return response.text();
  }
  throw new Error(`BGG request stayed queued for ${url}`);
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
    const wishlist = item.find("status").attr("wishlist") === "1";
    const wantToPlay = item.find("status").attr("wanttoplay") === "1";
    const playCount = Number(item.find("numplays").text() || "0");
    let status: MediaStatus = "backlog";
    if (playCount > 0) status = "completed";
    else if (wishlist || wantToPlay) status = "backlog";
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
  const $ = cheerio.load(xml, { xml: true });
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
  return plays.filter((play) => play.playId && play.objectId);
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
  const playsXml = await fetchBggXml(
    `https://boardgamegeek.com/xmlapi2/plays?username=${encodeURIComponent(username)}`,
    token,
  );
  const games = parseBggCollection(collectionXml);
  const plays = parseBggPlays(playsXml);
  const playsByGame = new Map<string, ParsedBggPlay[]>();
  for (const play of plays) {
    const list = playsByGame.get(play.objectId) ?? [];
    list.push(play);
    playsByGame.set(play.objectId, list);
  }

  let upserted = 0;
  for (const game of games) {
    const gamePlays = playsByGame.get(game.externalId) ?? [];
    await upsertMediaFromSource({
      mediaType: "boardgame",
      title: game.title,
      releaseYear: game.releaseYear,
      status: game.playCount > 0 || gamePlays.length > 0 ? "completed" : game.status,
      rating: game.rating,
      playtimeMinutes: null,
      completedAt: gamePlays[0]?.date ?? null,
      primarySource: "bgg",
      source: "bgg",
      externalId: game.externalId,
      externalUrl: `https://boardgamegeek.com/boardgame/${game.externalId}`,
      ratingRaw: game.ratingRaw,
      rawJson: { game, plays: gamePlays },
      detailsJson: serializeDetails(
        compactDetails({
          ...emptyDetails(),
          playCount: game.playCount || gamePlays.length || null,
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
    upserted += 1;
  }

  return { processed: games.length, upserted };
}
