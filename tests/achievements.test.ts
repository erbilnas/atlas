import { describe, expect, it } from "vitest";
import {
  aggregateAchievements,
  completionDateFromRaw,
  foldPlatforms,
  isCompleteGame,
  isPlayedGame,
  previewFinished,
} from "../src/lib/achievements";

const rows = [
  {
    title: "Hades",
    platform: "PC",
    earnedAwards: 49,
    totalAwards: 49,
    percent: 100,
    earnedBronze: 20,
    earnedSilver: 20,
    earnedGold: 8,
    earnedPlatinum: 1,
    lastPlayedAt: "2026-11-02T00:00:00.000Z",
    completionDate: "2026-11-02",
    slug: "hades",
  },
  {
    title: "Celeste",
    platform: "Switch",
    earnedAwards: 28,
    totalAwards: 32,
    percent: 88,
    earnedBronze: 10,
    earnedSilver: 12,
    earnedGold: 6,
    earnedPlatinum: 0,
    lastPlayedAt: "2026-12-01T00:00:00.000Z",
    completionDate: null,
    slug: "celeste",
  },
  {
    title: "Outer Wilds",
    platform: "PC",
    earnedAwards: 12,
    totalAwards: 17,
    percent: 71,
    earnedBronze: 6,
    earnedSilver: 4,
    earnedGold: 2,
    earnedPlatinum: 0,
    lastPlayedAt: "2026-10-12T00:00:00.000Z",
    completionDate: null,
    slug: null,
  },
  {
    title: "Empty Trophy List",
    platform: "PC",
    earnedAwards: 0,
    totalAwards: 0,
    percent: 0,
    earnedBronze: 0,
    earnedSilver: 0,
    earnedGold: 0,
    earnedPlatinum: 0,
    lastPlayedAt: null,
    completionDate: null,
    slug: null,
  },
  {
    title: "Unplayed Trophy List",
    platform: "Xbox",
    earnedAwards: 0,
    totalAwards: 40,
    percent: 0,
    earnedBronze: 0,
    earnedSilver: 0,
    earnedGold: 0,
    earnedPlatinum: 0,
    lastPlayedAt: null,
    completionDate: null,
    slug: null,
  },
];

describe("achievement aggregation", () => {
  it("ignores rows with zero total awards", () => {
    const overview = aggregateAchievements(rows);
    expect(overview.games).toBe(3);
    expect(overview.earnedAwards).toBe(89);
    expect(overview.totalAwards).toBe(98);
    expect(overview.percent).toBe(91);
    expect(overview.completed).toBe(1);
    expect(overview.platinum).toBe(1);
    expect(overview.bronze).toBe(36);
  });

  it("counts only games with at least one earned award", () => {
    expect(isPlayedGame({ earnedAwards: 0, totalAwards: 40 })).toBe(false);
    expect(isPlayedGame({ earnedAwards: 1, totalAwards: 40 })).toBe(true);
    const overview = aggregateAchievements(rows);
    expect(overview.games).toBe(3);
    expect(overview.platforms.map((row) => row.platform)).toEqual(["PC", "Switch"]);
    expect(overview.closest.map((row) => row.title)).not.toContain("Unplayed Trophy List");
  });

  it("previews the most recent completed games and folds extra platforms", () => {
    const finished = Array.from({ length: 15 }, (_, index) => `Game ${index + 1}`);
    expect(previewFinished(finished)).toEqual({
      recent: finished.slice(0, 12),
      rest: finished.slice(12),
    });
    const platforms = Array.from({ length: 10 }, (_, index) => ({
      platform: `Platform ${index + 1}`,
      games: 10 - index,
      earnedAwards: 10 - index,
      totalAwards: 20,
      percent: 50,
      completed: 0,
    }));
    const folded = foldPlatforms(platforms);
    expect(folded).toHaveLength(9);
    expect(folded[8]).toMatchObject({ platform: "Other", games: 3, earnedAwards: 3, totalAwards: 40, completed: 0 });
  });

  it("breaks totals down by platform", () => {
    const overview = aggregateAchievements(rows);
    expect(overview.platforms).toEqual([
      { platform: "PC", games: 2, earnedAwards: 61, totalAwards: 66, percent: 92, completed: 1 },
      { platform: "Switch", games: 1, earnedAwards: 28, totalAwards: 32, percent: 88, completed: 0 },
    ]);
  });

  it("lists games closest to 100 percent and fully completed games", () => {
    const overview = aggregateAchievements(rows);
    expect(overview.closest.map((row) => row.title)).toEqual(["Celeste", "Outer Wilds"]);
    expect(overview.closest.every((row) => row.complete === false)).toBe(true);
    expect(overview.finished.map((row) => row.title)).toEqual(["Hades"]);
    expect(overview.finished[0]?.slug).toBe("hades");
    expect(overview.closest[1]?.slug).toBeNull();
  });

  it("reads a completion date from stored Exophase JSON", () => {
    expect(completionDateFromRaw(JSON.stringify({ completion_date_utc: 1764633600 }))).toBe("2025-12-02");
    expect(completionDateFromRaw(JSON.stringify({ completion_date: 0, completion_date_utc: 0 }))).toBeNull();
    expect(completionDateFromRaw("not-json")).toBeNull();
    expect(isCompleteGame({ earnedAwards: 10, totalAwards: 10, percent: 99 })).toBe(true);
    expect(isCompleteGame({ earnedAwards: 9, totalAwards: 10, percent: 90 })).toBe(false);
  });
});
