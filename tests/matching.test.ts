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

  it("recovers HLTB catalog tags, edition names, prefixes, and agreeing years", () => {
    const catalog = [
      { id: 1, title: "Palworld (Game Preview)", normalizedTitle: "palworld game preview" },
      { id: 2, title: "Monster Hunter Rise (Demo)", normalizedTitle: "monster hunter rise demo" },
      { id: 3, title: "The Finals (Playtest)", normalizedTitle: "the finals playtest" },
      { id: 4, title: "Skull & Bones (Open Beta)", normalizedTitle: "skull and bones open beta" },
      { id: 5, title: "Halo Infinite (Multiplayer)", normalizedTitle: "halo infinite multiplayer" },
      { id: 6, title: "Crimson Desert", normalizedTitle: "crimson desert" },
      { id: 7, title: "Sea of Stars", normalizedTitle: "sea of stars" },
      { id: 8, title: "Spiritfarer", normalizedTitle: "spiritfarer" },
      { id: 9, title: "Need for Speed Unbound", normalizedTitle: "need for speed unbound" },
      { id: 10, title: "Overcooked", normalizedTitle: "overcooked" },
      { id: 11, title: "Company of Heroes", normalizedTitle: "company of heroes" },
      { id: 12, title: "Mafia II", normalizedTitle: "mafia ii" },
      { id: 13, title: "Control", normalizedTitle: "control" },
      { id: 14, title: "Katana ZERO", normalizedTitle: "katana zero" },
      { id: 15, title: "Godfall: Challenger Edition", normalizedTitle: "godfall challenger edition" },
      { id: 16, title: "Tom Clancy's Ghost Recon Wildlands", normalizedTitle: "tom clancy s ghost recon wildlands" },
      { id: 17, title: "Tom Clancy's Splinter Cell: Conviction", normalizedTitle: "tom clancy s splinter cell conviction" },
      { id: 18, title: "FIFA 23", normalizedTitle: "fifa 23" },
      { id: 19, title: "Scavenger Hunt: Italy", normalizedTitle: "scavenger hunt italy" },
      { id: 20, title: "Mass Effect", normalizedTitle: "mass effect", releaseYear: 2007 },
      { id: 21, title: "Dead Space", normalizedTitle: "dead space", releaseYear: 2008 },
      { id: 22, title: "BioShock Infinite: Burial at Sea - Episode 1 (DLC)", normalizedTitle: "bioshock infinite burial at sea episode 1 dlc" },
      { id: 23, title: "Hades", normalizedTitle: "hades" },
      { id: 24, title: "Back 4 Blood", normalizedTitle: "back 4 blood" },
      { id: 25, title: "Saints Row (2022)", normalizedTitle: "saints row 2022", releaseYear: 2022 },
      { id: 26, title: "Silent Hill 2 (2024)", normalizedTitle: "silent hill 2 2024", releaseYear: 2024 },
      { id: 27, title: "Alan Wake", normalizedTitle: "alan wake" },
    ];

    expect(findGameMatch("Palworld", catalog)?.mediaItemId).toBe(1);
    expect(findGameMatch("MONSTER HUNTER RISE", catalog)?.mediaItemId).toBe(2);
    expect(findGameMatch("THE FINALS", catalog)?.mediaItemId).toBe(3);
    expect(findGameMatch("Skull and Bones", catalog)?.mediaItemId).toBe(4);
    expect(findGameMatch("Halo Infinite", catalog)?.mediaItemId).toBe(5);
    expect(findGameMatch("Crimson Desert Enhanced", catalog)?.mediaItemId).toBe(6);
    expect(findGameMatch("Sea of Stars: Sunset Edition", catalog)?.mediaItemId).toBe(7);
    expect(findGameMatch("Spiritfarer: Farewell Edition", catalog)?.mediaItemId).toBe(8);
    expect(findGameMatch("Need for Speed Unbound: Palace Edition", catalog)?.mediaItemId).toBe(9);
    expect(findGameMatch("Overcooked: Gourmet Edition", catalog)?.mediaItemId).toBe(10);
    expect(findGameMatch("Company of Heroes - Legacy Edition", catalog)?.mediaItemId).toBe(11);
    expect(findGameMatch("Mafia II (Classic)", catalog)?.mediaItemId).toBe(12);
    expect(findGameMatch("Control Ultimate Edition - Cloud Version", catalog)?.mediaItemId).toBe(13);
    expect(findGameMatch("Katana Zero XB1", catalog)?.mediaItemId).toBe(14);
    expect(findGameMatch("Godfall", catalog)?.mediaItemId).toBe(15);
    expect(findGameMatch("Ghost Recon Wildlands", catalog)?.mediaItemId).toBe(16);
    expect(findGameMatch("Splinter Cell Conviction", catalog)?.mediaItemId).toBe(17);
    expect(findGameMatch("EA SPORTS FIFA 23", catalog)?.mediaItemId).toBe(18);
    expect(findGameMatch("The Scavenger Hunt: Italy", catalog)?.mediaItemId).toBe(19);
    expect(findGameMatch("Mass Effect (2007)", catalog)?.mediaItemId).toBe(20);
    expect(findGameMatch("Dead Space (2008)", catalog)?.mediaItemId).toBe(21);
    expect(findGameMatch("BioShock Infinite: Burial at Sea - Episode 1", catalog)?.mediaItemId).toBe(22);
  });

  it("leaves Exophase demos, DLC packs, sequels, and year remakes unlinked when unsure", () => {
    const catalog = [
      { id: 1, title: "Back 4 Blood", normalizedTitle: "back 4 blood" },
      { id: 2, title: "Hades", normalizedTitle: "hades" },
      { id: 3, title: "Alan Wake", normalizedTitle: "alan wake" },
      { id: 4, title: "Saints Row (2022)", normalizedTitle: "saints row 2022", releaseYear: 2022 },
      { id: 5, title: "Silent Hill 2 (2024)", normalizedTitle: "silent hill 2 2024", releaseYear: 2024 },
      { id: 6, title: "Mass Effect", normalizedTitle: "mass effect", releaseYear: 2007 },
      { id: 7, title: "Palworld (Game Preview)", normalizedTitle: "palworld game preview" },
      { id: 8, title: "Palworld", normalizedTitle: "palworld" },
    ];

    expect(findGameMatch("Back 4 Blood Beta", catalog)).toBeNull();
    expect(findGameMatch("Hades DLC", catalog)).toBeNull();
    expect(findGameMatch("Alan Wake 2", catalog)).toBeNull();
    expect(findGameMatch("Saints Row", catalog)).toBeNull();
    expect(findGameMatch("SILENT HILL 2", catalog)).toBeNull();
    expect(findGameMatch("Mass Effect (2010)", catalog)).toBeNull();
    expect(findGameMatch("Mass Effect 2 (2010)", catalog)).toBeNull();
    expect(findGameMatch("Shadow Warrior Classic", [
      { id: 9, title: "Shadow Warrior", normalizedTitle: "shadow warrior" },
    ])).toBeNull();
    expect(findGameMatch("Palworld", catalog)?.mediaItemId).toBe(8);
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
