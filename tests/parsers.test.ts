import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseBggCollection, parseBggPlays } from "../src/lib/connectors/bgg";
import { parseExophasePayload } from "../src/lib/connectors/exophase";
import { parseGoodreadsCsv } from "../src/lib/connectors/goodreads";
import { parseHltbPayload } from "../src/lib/connectors/hltb";
import { parseTiyatrolarHtml } from "../src/lib/connectors/tiyatrolar";
import { findGameMatch } from "../src/lib/matching";
import { parseWatchedMovies } from "../src/lib/connectors/trakt";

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
    expect(books[0]?.status).toBe("completed");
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
    expect(games[1]?.rating).toBeNull();
    expect(plays[0]?.objectId).toBe("174430");
  });

  it("matches Exophase titles to HLTB games", () => {
    const match = findGameMatch("Grand Theft Auto VI", [
      { id: 7, title: "Grand Theft Auto VI", normalizedTitle: "grand theft auto vi" },
    ]);
    expect(match).toEqual({ mediaItemId: 7, confidence: 100 });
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
});
