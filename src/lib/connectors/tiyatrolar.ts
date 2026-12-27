import * as cheerio from "cheerio";
import { config } from "../config";
import { fetchHtml } from "../http";
import { clampRating } from "../normalize";
import { upsertMediaFromSource } from "../store";
import type { MediaStatus } from "../../db/schema";

export type ParsedPlay = {
  externalId: string;
  title: string;
  url: string;
  posterUrl: string | null;
  rating: number | null;
  ratingRaw: string | null;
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
    plays.push({
      externalId: playIdFromUrl(url),
      title,
      url,
      posterUrl: upgradePoster(item.find("img").attr("src")),
      rating: userOrCommunity ? clampRating(userOrCommunity * 10) : null,
      ratingRaw: userOrCommunity ? String(userOrCommunity) : null,
      status,
    });
  });

  return plays;
}

export async function syncTiyatrolar(): Promise<{ processed: number; upserted: number }> {
  const username = config.tiyatrolarUsername();
  const pages: Array<{ url: string; status: MediaStatus }> = [
    { url: `https://tiyatrolar.com.tr/u/${username}/izledikleri`, status: "completed" },
    { url: `https://tiyatrolar.com.tr/u/${username}/izleme-listesi`, status: "watchlist" },
  ];

  let processed = 0;
  let upserted = 0;
  for (const page of pages) {
    const html = await fetchHtml(page.url);
    const plays = parseTiyatrolarHtml(html, page.status);
    for (const play of plays) {
      processed += 1;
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
        coverUrl: play.posterUrl,
      });
      upserted += 1;
    }
  }
  return { processed, upserted };
}
