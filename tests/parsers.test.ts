import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import * as cheerio from "cheerio";
import { describe, expect, it } from "vitest";
import { parseBggCollection, parseBggPlays } from "../src/lib/connectors/bgg";
import { parseExophasePayload } from "../src/lib/connectors/exophase";
import { parseGoodreadsCsv } from "../src/lib/connectors/goodreads";
import { parseHltbPayload } from "../src/lib/connectors/hltb";
import { parseTiyatrolarHtml } from "../src/lib/connectors/tiyatrolar";
import { findGameMatch } from "../src/lib/matching";
import { parseWatchedMovies, parseWatchedShows } from "../src/lib/connectors/trakt";
import { omitPrivateNotes } from "../src/lib/text";

const fixtures = path.resolve("tests/fixtures");

describe("source parsers", () => {
  it("parses HLTB games and converts seconds to minutes", () => {
    const payload = JSON.parse(readFileSync(path.join(fixtures, "hltb-completed.json"), "utf8"));
    const games = parseHltbPayload(payload, "completed");
    expect(games.length).toBeGreaterThan(0);
    expect(games[0]?.title).toBe("Grand Theft Auto VI");
    expect(games[0]?.status).toBe("completed");
    expect(games[0]?.playtimeMinutes).toBe(Math.round(440820 / 60));
    expect(games[0]?.coverUrl).toContain("howlongtobeat.com/games/");
  });

  it("parses Exophase achievement summaries", () => {
    const payload = JSON.parse(readFileSync(path.join(fixtures, "exophase-page1.json"), "utf8"));
    const games = parseExophasePayload(payload);
    const gta = games.find((game) => game.title === "Grand Theft Auto VI");
    expect(gta?.percent).toBe(48);
    expect(gta?.playtimeMinutes).toBe(122 * 60 + 27);
    expect(gta?.platform).toBe("PS5");
  });

  it("parses Goodreads CSV shelves and decimal ratings", () => {
    const books = parseGoodreadsCsv(readFileSync(path.join(fixtures, "goodreads.csv"), "utf8"));
    expect(books).toHaveLength(4);
    expect(books[0]?.rating).toBe(95);
    expect(books[0]?.isbn13).toBe("9780441478125");
    expect(books[0]?.publisher).toBe("Ace");
    expect(books[0]?.pages).toBe(304);
    expect(books[0]?.status).toBe("completed");
    expect(books[0]?.raw["Private Notes"]).toBeUndefined();
    expect(books[1]?.status).toBe("reading");
    expect(books[2]?.status).toBe("backlog");
    expect(books[3]?.status).toBe("retired");
  });

  it("parses Tiyatrolar watched cards", () => {
    const html = readFileSync(path.join(fixtures, "tiyatrolar-watched.html"), "utf8");
    const plays = parseTiyatrolarHtml(html, "completed");
    expect(plays).toHaveLength(3);
    expect(plays[0]?.title).toBe("Dogu Ekspresinde Cinayet");
    expect(plays[0]?.rating).toBe(60);
    expect(plays[0]?.communityRating).toBe(8.1);
    expect(plays[0]?.userRating).toBe(6);
    expect(plays[0]?.posterUrl).toContain("dogu-ekspresinde-cinayet.jpg");
    expect(plays[1]?.rating).toBeNull();
    expect(plays[2]?.rating).toBe(91);
  });

  it("parses BGG collection and plays XML", () => {
    const games = parseBggCollection(readFileSync(path.join(fixtures, "bgg-collection.xml"), "utf8"));
    const plays = parseBggPlays(readFileSync(path.join(fixtures, "bgg-plays.xml"), "utf8"));
    expect(games[0]?.title).toBe("Gloomhaven");
    expect(games[0]?.rating).toBe(92);
    expect(games[0]?.status).toBe("completed");
    expect(games[0]?.minPlayers).toBe(1);
    expect(games[0]?.maxPlayers).toBe(4);
    expect(games[0]?.playingTime).toBe(120);
    expect(games[0]?.communityAverage).toBe(8.6);
    expect(games[1]?.rating).toBeNull();
    expect(games[1]?.status).toBe("backlog");
    expect(plays[0]?.objectId).toBe("174430");
  });

  it("matches Exophase titles to HLTB games", () => {
    const match = findGameMatch("Grand Theft Auto VI", [
      { id: 7, title: "Grand Theft Auto VI", normalizedTitle: "grand theft auto vi" },
    ]);
    expect(match).toEqual({ mediaItemId: 7, confidence: 100 });
  });

  it("does not match Vice City achievements onto Grand Theft Auto VI", () => {
    const games = [
      { id: 1, title: "Grand Theft Auto", normalizedTitle: "grand theft auto" },
      { id: 6, title: "Grand Theft Auto VI", normalizedTitle: "grand theft auto vi" },
      { id: 5, title: "Grand Theft Auto V", normalizedTitle: "grand theft auto v" },
      { id: 9, title: "Grand Theft Auto: Vice City", normalizedTitle: "grand theft auto vice city" },
    ];
    expect(findGameMatch("Grand Theft Auto: Vice City – The Definitive Edition", games)).toEqual({
      mediaItemId: 9,
      confidence: 90,
    });
    expect(findGameMatch("Grand Theft Auto VI", games)).toEqual({ mediaItemId: 6, confidence: 100 });
  });

  it("keeps cheerio selectors working through the domutils compat shim", () => {
    const require = createRequire(import.meta.url);
    const { isTag } = require("domutils") as { isTag: (node: { type?: string }) => boolean };
    const html = readFileSync(path.join(fixtures, "tiyatrolar-watched.html"), "utf8");
    const $ = cheerio.load(html);
    const first = $("li.follow-item").first();
    const firstNode = first.get(0);
    if (!firstNode) throw new Error("expected a cheerio element node");
    expect(isTag(firstNode)).toBe(true);
    expect(first.find('a[href*="/tiyatro/"]').attr("href")).toContain("/tiyatro/dogu-ekspresinde-cinayet");
    expect(first.find("h6").text()).toBe("Dogu Ekspresinde Cinayet");
    expect($("figure.rating").filter((_, node) => !$(node).hasClass("hidden")).length).toBeGreaterThan(0);

    const xml = cheerio.load(readFileSync(path.join(fixtures, "bgg-collection.xml"), "utf8"), { xml: true });
    const item = xml("item").first();
    expect(item.attr("objectid")).toBe("174430");
    expect(item.find("name").first().text()).toBe("Gloomhaven");
    expect(item.find("stats > rating").attr("value")).toBe("9.2");
  });

  it("parses Trakt watched movies", () => {
    const items = parseWatchedMovies([
      {
        last_watched_at: "2024-05-01T00:00:00.000Z",
        movie: { title: "Heat", year: 1995, ids: { trakt: 1, tmdb: 949, slug: "heat-1995" } },
      },
    ]);
    expect(items[0]?.externalId).toBe("movie:1");
    expect(items[0]?.status).toBe("completed");
  });

  it("marks incomplete TV shows as in progress and ignores specials", () => {
    const items = parseWatchedShows([
      {
        last_watched_at: "2026-05-01T00:00:00.000Z",
        show: {
          title: "Severance",
          year: 2022,
          ids: { trakt: 9, tmdb: 95396, slug: "severance" },
          aired_episodes: 19,
          overview: "Mark leads a team.",
          network: "Apple TV+",
          genres: ["drama"],
          runtime: 50,
        },
        seasons: [
          { number: 0, episodes: [{ number: 1 }] },
          { number: 1, episodes: [{ number: 1 }, { number: 2 }] },
        ],
      },
    ]);
    expect(items[0]?.status).toBe("watching");
    expect(items[0]?.details?.watchedEpisodes).toBe(2);
    expect(items[0]?.details?.remainingEpisodes).toBe(17);
    expect(items[0]?.details?.network).toBe("Apple TV+");
  });

  it("strips Goodreads private notes from stored rows", () => {
    const safe = omitPrivateNotes({ Title: "Dune", "Private Notes": "secret" });
    expect(safe).toEqual({ Title: "Dune" });
  });
});

