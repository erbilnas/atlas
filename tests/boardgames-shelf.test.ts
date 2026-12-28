import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BOARDGAMES_EMPTY_META,
  BOARDGAMES_OVERVIEW_SOON,
  isBoardGamesShelfPending,
  overviewCollectionValue,
} from "../src/lib/boardgames-shelf";

const FORBIDDEN = [
  "BGG_API_TOKEN",
  "Waiting on a BGG token",
  "approved application token",
  "XML API2",
  "sync from Admin",
];

describe("board games empty shelf", () => {
  it("treats a zero count as pending and keeps other collection counts numeric", () => {
    expect(isBoardGamesShelfPending(0)).toBe(true);
    expect(isBoardGamesShelfPending(3)).toBe(false);
    expect(overviewCollectionValue("/boardgames", 0)).toBe(BOARDGAMES_OVERVIEW_SOON);
    expect(overviewCollectionValue("/boardgames", 4)).toBe("04");
    expect(overviewCollectionValue("/games", 0)).toBe("00");
  });

  it("keeps public empty-state copy free of setup details and dash punctuation", () => {
    const page = readFileSync(new URL("../src/pages/boardgames.astro", import.meta.url), "utf8");
    expect(page).toContain("BOARDGAMES_EMPTY_META");
    expect(BOARDGAMES_EMPTY_META).toBe("In development");
    expect(page).toContain("Board games played and owned");
    expect(page).toContain("BoardGameGeek");
    expect(page).toContain('label: "Wishlist", status: "watchlist"');
    expect(page).toContain("PoweredByBgg");
    expect(page).not.toMatch(/[–—]/);
    for (const phrase of FORBIDDEN) {
      expect(page).not.toContain(phrase);
    }
  });
});
