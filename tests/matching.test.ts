import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb, schema } from "../src/db";
import { findGameMatch, linkAchievementsToGames } from "../src/lib/matching";
import { normalizeTitle, nowIso } from "../src/lib/normalize";
import { getItemBySlug } from "../src/lib/queries";
import { upsertMediaFromSource } from "../src/lib/store";

function games(titles: Array<[number, string]>) {
  return titles.map(([id, title]) => ({
    id,
    title,
    normalizedTitle: normalizeTitle(title),
  }));
}

describe("findGameMatch", () => {
  const library = games([
    [1, "Grand Theft Auto"],
    [2, "Grand Theft Auto 2"],
    [3, "Grand Theft Auto III"],
    [4, "Grand Theft Auto IV"],
    [5, "Grand Theft Auto V"],
    [6, "Grand Theft Auto VI"],
    [7, "Grand Theft Auto: Vice City"],
    [8, "Alan Wake"],
    [9, "Alan Wake 2"],
    [10, "Portal"],
    [11, "Portal 2"],
    [12, "Hades"],
    [13, "BioShock"],
    [14, "Dark Souls"],
    [15, "Dark Souls II"],
    [16, "Battlefield 2"],
    [17, "Battlefield 2042"],
    [18, "Contra"],
    [19, "Contrast"],
  ]);

  it("does not treat Grand Theft Auto VI as a prefix of Vice City", () => {
    expect(findGameMatch("Grand Theft Auto: Vice City – The Definitive Edition", library)).toEqual({
      mediaItemId: 7,
      confidence: 90,
    });
    expect(findGameMatch("Grand Theft Auto VI", library)).toEqual({ mediaItemId: 6, confidence: 100 });
    expect(findGameMatch("Grand Theft Auto V", library)).toEqual({ mediaItemId: 5, confidence: 100 });
  });

  it("keeps punctuation, case, edition, and platform variants on the same game", () => {
    expect(findGameMatch("grand theft auto: vice city", library)).toEqual({
      mediaItemId: 7,
      confidence: 100,
    });
    expect(findGameMatch("Grand Theft Auto IV: The Complete Edition", library)).toEqual({
      mediaItemId: 4,
      confidence: 90,
    });
    expect(findGameMatch("Hades (PS5)", library)).toEqual({ mediaItemId: 12, confidence: 90 });
    expect(findGameMatch("BioShock™", library)).toEqual({ mediaItemId: 13, confidence: 100 });
    expect(findGameMatch("Dark Souls Remastered", library)).toEqual({
      mediaItemId: 14,
      confidence: 90,
    });
  });

  it("does not collapse sequels, numbered titles, or substring lookalikes", () => {
    expect(findGameMatch("Alan Wake 2", library)).toEqual({ mediaItemId: 9, confidence: 100 });
    expect(findGameMatch("Alan Wake", library)).toEqual({ mediaItemId: 8, confidence: 100 });
    expect(findGameMatch("Portal 2", library)).toEqual({ mediaItemId: 11, confidence: 100 });
    expect(findGameMatch("Dark Souls II", library)).toEqual({ mediaItemId: 15, confidence: 100 });
    expect(findGameMatch("Battlefield 2042", library)).toEqual({ mediaItemId: 17, confidence: 100 });
    expect(findGameMatch("Battlefield 2", library)).toEqual({ mediaItemId: 16, confidence: 100 });
    expect(findGameMatch("Contrast", library)).toEqual({ mediaItemId: 19, confidence: 100 });
    expect(findGameMatch("Contra", library)).toEqual({ mediaItemId: 18, confidence: 100 });
    expect(findGameMatch("Vice City Stories", library)).toBeNull();
  });
});

describe("linkAchievementsToGames", () => {
  it("recomputes stale Exophase links and derived achievement details", async () => {
    const gtaVi = await upsertMediaFromSource({
      mediaType: "game",
      title: "Grand Theft Auto VI",
      status: "completed",
      primarySource: "hltb",
      source: "hltb",
      externalId: "gta-vi-match",
    });
    const viceCity = await upsertMediaFromSource({
      mediaType: "game",
      title: "Grand Theft Auto: Vice City",
      status: "completed",
      primarySource: "hltb",
      source: "hltb",
      externalId: "gta-vc-match",
    });

    const db = getDb();
    const now = nowIso();
    db.insert(schema.achievementSummaries)
      .values([
        {
          mediaItemId: gtaVi,
          exophaseMasterId: "gta-vi-psn",
          title: "Grand Theft Auto VI",
          normalizedTitle: "grand theft auto vi",
          platform: "PS5",
          earnedAwards: 24,
          totalAwards: 50,
          percent: 48,
          earnedBronze: 10,
          earnedSilver: 8,
          earnedGold: 6,
          earnedPlatinum: 0,
          lastPlayedAt: "2026-04-01T00:00:00.000Z",
          awardsUrl: "https://www.exophase.com/game/grand-theft-auto-vi-psn/trophies/",
          syncedAt: now,
        },
        {
          mediaItemId: gtaVi,
          exophaseMasterId: "gta-vc-de-psn",
          title: "Grand Theft Auto: Vice City – The Definitive Edition",
          normalizedTitle: "grand theft auto vice city the definitive edition",
          platform: "PSN",
          earnedAwards: 12,
          totalAwards: 12,
          percent: 100,
          earnedBronze: 4,
          earnedSilver: 4,
          earnedGold: 3,
          earnedPlatinum: 1,
          lastPlayedAt: "2026-06-01T00:00:00.000Z",
          awardsUrl: "https://www.exophase.com/game/grand-theft-auto-vice-city-the-definitive-edition-psn-2/trophies/",
          syncedAt: now,
        },
      ])
      .run();
    db.insert(schema.mediaLinks)
      .values({
        mediaItemId: gtaVi,
        targetType: "achievement",
        targetId: "gta-vc-de-psn",
        matchConfidence: 80,
        isManual: false,
        createdAt: now,
      })
      .run();

    const viSlug = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.id, gtaVi)).get()?.slug;
    const vcSlug = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.id, viceCity)).get()?.slug;
    if (!viSlug || !vcSlug) throw new Error("expected game slugs");

    const before = getItemBySlug(viSlug);
    expect(before?.achievements).toHaveLength(2);
    expect(before?.details?.achievementPercent).toBe(100);
    expect(before?.details?.earnedAwards).toBe(12);

    linkAchievementsToGames();

    const vi = getItemBySlug(viSlug);
    const vc = getItemBySlug(vcSlug);
    expect(vi?.achievements.map((row) => row.exophaseMasterId)).toEqual(["gta-vi-psn"]);
    expect(vi?.details?.earnedAwards).toBe(24);
    expect(vi?.details?.totalAwards).toBe(50);
    expect(vi?.details?.achievementPercent).toBe(48);
    expect(vi?.details?.lastPlayedAt).toBe("2026-04-01T00:00:00.000Z");
    expect(vc?.achievements.map((row) => row.exophaseMasterId)).toEqual(["gta-vc-de-psn"]);
    expect(vc?.details?.achievementPercent).toBe(100);
    expect(vc?.details?.lastPlayedAt).toBe("2026-06-01T00:00:00.000Z");

    const stale = db
      .select()
      .from(schema.mediaLinks)
      .where(eq(schema.mediaLinks.targetId, "gta-vc-de-psn"))
      .all();
    expect(stale).toHaveLength(1);
    expect(stale[0]?.mediaItemId).toBe(viceCity);
    expect(stale[0]?.matchConfidence).toBe(90);
  });
});
