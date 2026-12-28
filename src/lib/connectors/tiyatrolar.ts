import * as cheerio from "cheerio";
import { config } from "../config";
import { compactDetails, emptyDetails, serializeDetails } from "../details";
import { fetchHtml } from "../http";
import { clampRating } from "../normalize";
import { upsertMediaFromSource } from "../store";
import { plainText } from "../text";
import type { MediaStatus } from "../../db/schema";

export type ParsedPlay = {
  externalId: string;
  title: string;
  url: string;
  posterUrl: string | null;
  rating: number | null;
  ratingRaw: string | null;
  userRating: number | null;
  communityRating: number | null;
  venue: string | null;
  status: MediaStatus;
};

function upgradePoster(url: string | undefined): string | null {
  if (!url) return null;
  return url.replace(/-\d+x\d+(?=\.(jpg|jpeg|png|webp))/i, "");
}

function playIdFromUrl(url: string): string {
  const slug = url.split("/tiyatro/")[1]?.split(/[?#]/)[0];
  return slug || url;
}

export function parseTiyatrolarHtml(html: string, status: MediaStatus): ParsedPlay[] {
  const $ = cheerio.load(html);
  const plays: ParsedPlay[] = [];

  $("li.follow-item").each((_, element) => {
    const item = $(element);
    const link = item.find('a[href*="/tiyatro/"]').first();
    const url = link.attr("href");
    const title = item.find("h6").first().text().trim() || link.text().trim();
    if (!url || !title) return;

    const ratings = item
      .find("figure.rating")
      .toArray()
      .filter((node) => {
        const figure = $(node);
        return !figure.hasClass("hidden") && figure.css("display") !== "none";
      })
      .map((node) => Number($(node).text().trim()))
      .filter((value) => Number.isFinite(value) && value > 0);

    const userOrCommunity = ratings.length > 1 ? ratings[ratings.length - 1] : ratings[0];
    const community = ratings.length > 1 ? ratings[0] : ratings[0];
    const user = ratings.length > 1 ? ratings[ratings.length - 1] : null;
    const venue = plainText(item.find(".venue, .place, .theater-name").first().text());
    plays.push({
      externalId: playIdFromUrl(url),
      title,
      url,
      posterUrl: upgradePoster(item.find("img").attr("src")),
      rating: userOrCommunity ? clampRating(userOrCommunity * 10) : null,
      ratingRaw: userOrCommunity ? String(userOrCommunity) : null,
      userRating: user ?? null,
      communityRating: community ?? null,
      venue,
      status,
    });
  });

  return plays;
}

async function upsertPlay(play: ParsedPlay): Promise<void> {
  await upsertMediaFromSource({
    mediaType: "theater",
    title: play.title,
    status: play.status,
    rating: play.rating,
    completedAt: play.status === "completed" ? null : null,
    primarySource: "tiyatrolar",
    source: "tiyatrolar",
    externalId: `${play.status}:${play.externalId}`,
    externalUrl: play.url,
    ratingRaw: play.ratingRaw,
    rawJson: play,
    detailsJson: serializeDetails(
      compactDetails({
        ...emptyDetails(),
        userRating: play.userRating,
        communityRating: play.communityRating,
        venue: play.venue,
      }),
    ),
    coverUrl: play.posterUrl,
  });
}

export async function importTiyatrolarHtml(input: {
  watchedHtml?: string;
  watchlistHtml?: string;
}): Promise<{ processed: number; upserted: number }> {
  const pages: Array<{ html: string; status: MediaStatus }> = [];
  if (input.watchedHtml?.trim()) pages.push({ html: input.watchedHtml, status: "completed" });
  if (input.watchlistHtml?.trim()) pages.push({ html: input.watchlistHtml, status: "watchlist" });

  let processed = 0;
  let upserted = 0;
  for (const page of pages) {
    const plays = parseTiyatrolarHtml(page.html, page.status);
    for (const play of plays) {
      processed += 1;
      await upsertPlay(play);
      upserted += 1;
    }
  }
  return { processed, upserted };
}

export async function syncTiyatrolar(): Promise<{ processed: number; upserted: number }> {
  const username = config.tiyatrolarUsername();
  const watchedHtml = await fetchHtml(
    `https://tiyatrolar.com.tr/u/${username}/izledikleri`,
    "https://tiyatrolar.com.tr/",
  );
  const watchlistHtml = await fetchHtml(
    `https://tiyatrolar.com.tr/u/${username}/izleme-listesi`,
    "https://tiyatrolar.com.tr/",
  );
  return importTiyatrolarHtml({ watchedHtml, watchlistHtml });
}
