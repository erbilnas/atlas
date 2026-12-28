import { readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "../src/db";
import {
  canPruneSteamRows,
  parseOwnedGames,
  parseSteamRelease,
  parseStoreItems,
  parseWishlist,
  redactSteamUrl,
  steamAssetUrl,
  syncSteam,
} from "../src/lib/connectors/steam";
import { findGameMatch, linkSteamLibraryToGames } from "../src/lib/matching";
import { nowIso } from "../src/lib/normalize";
import { steamLibraryForItem } from "../src/lib/steam";
import { upsertMediaFromSource } from "../src/lib/store";

const fixtures = path.resolve("tests/fixtures");

function readFixture(name: string) {
  return JSON.parse(readFileSync(path.join(fixtures, name), "utf8"));
}

describe("Steam parsers", () => {
  it("parses owned games, wishlist ids, and store metadata", () => {
    const owned = parseOwnedGames(readFixture("steam-owned.json"));
    expect(owned).toHaveLength(4);
    expect(owned[0]).toMatchObject({
      appId: 1145360,
      name: "Hades",
      playtimeMinutes: 1840,
      playtime2WeeksMinutes: 90,
    });
    expect(owned[2]?.playtimeMinutes).toBe(0);
    expect(owned[2]?.lastPlayedAt).toBeNull();

    const wishlist = parseWishlist(readFixture("steam-wishlist.json"));
    expect(wishlist.length).toBeGreaterThan(3);
    expect(wishlist.some((item) => item.appId === 388860)).toBe(true);

    const store = parseStoreItems(readFixture("steam-store-items.json"));
    expect(store.get(9500)?.name).toBe("Gish");
    expect(store.get(9500)?.imageUrl).toContain("library_600x900.jpg");
    expect(store.get(388860)?.release.comingSoon).toBe(true);
    expect(store.get(388860)?.release.releaseLabel).toBe("2027");
    expect(store.get(311810)?.release.releaseLabel).toBe("To be announced");
    expect(store.get(443190)?.release.releaseLabel).toBe("Coming soon");
    expect(store.get(45760)?.release.releaseAt).toBeTruthy();
  });

  it("builds a Steam artwork URL from store assets", () => {
    expect(
      steamAssetUrl(570, {
        asset_url_format: "steam/apps/570/${FILENAME}?t=1",
        library_capsule: "hash/library_capsule.jpg",
      }),
    ).toBe("https://shared.steamstatic.com/store_item_assets/steam/apps/570/hash/library_capsule.jpg?t=1");
  });

  it("labels unknown and approximate release dates", () => {
    expect(parseSteamRelease(null).releaseLabel).toBe("Release date unknown");
    expect(parseSteamRelease({ is_coming_soon: true, coming_soon_display: "date_month", steam_release_date: 1830240000 }).releaseLabel).toMatch(
      /2027/,
    );
    expect(parseSteamRelease({ steam_release_date: 0, original_release_date: 1407394800 }).releaseAt).toBe("2014-08-07");
  });

  it("never treats an empty fetch as a reason to prune", () => {
    expect(canPruneSteamRows(20, 0)).toBe(false);
    expect(canPruneSteamRows(20, 4)).toBe(false);
    expect(canPruneSteamRows(20, 18)).toBe(true);
  });

  it("redacts Steam API keys from URLs", () => {
    expect(redactSteamUrl("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=SECRETKEY&steamid=1")).toBe(
      "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=REDACTED&steamid=1",
    );
  });
});

describe("Steam matching and persistence", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.STEAM_API_KEY;
  });

  it("links confident Steam titles to HLTB games and leaves unknown titles unlinked", async () => {
    const hades = await upsertMediaFromSource({
      mediaType: "game",
      title: "Hades",
      status: "completed",
      primarySource: "hltb",
      source: "hltb",
      externalId: "hades-steam-match",
    });
    const db = getDb();
    const now = nowIso();
    db.insert(schema.steamLibrary)
      .values([
        {
          appId: 1145360,
          name: "Hades",
          playtimeMinutes: 120,
          syncedAt: now,
        },
        {
          appId: 999001,
          name: "Unknown Atlas Fixture Game",
          playtimeMinutes: 15,
          syncedAt: now,
        },
      ])
      .run();

    expect(findGameMatch("Hades", [{ id: hades, title: "Hades", normalizedTitle: "hades" }])).toEqual({
      mediaItemId: hades,
      confidence: 100,
    });

    const linked = linkSteamLibraryToGames();
    expect(linked).toBe(1);
    expect(db.select().from(schema.steamLibrary).where(eq(schema.steamLibrary.appId, 1145360)).get()?.mediaItemId).toBe(hades);
    expect(db.select().from(schema.steamLibrary).where(eq(schema.steamLibrary.appId, 999001)).get()?.mediaItemId).toBeNull();
    expect(steamLibraryForItem(hades)[0]?.playtimeMinutes).toBe(120);
  });

  it("keeps existing Steam rows when a fetch is empty or fails", async () => {
    const db = getDb();
    const now = nowIso();
    db.insert(schema.steamLibrary)
      .values({
        appId: 570,
        name: "Dota 2",
        playtimeMinutes: 10,
        syncedAt: now,
      })
      .run();
    db.insert(schema.steamWishlist)
      .values({
        appId: 9500,
        name: "Gish",
        comingSoon: false,
        syncedAt: now,
      })
      .run();

    process.env.STEAM_API_KEY = "test-steam-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("GetOwnedGames")) {
          return new Response(JSON.stringify({ response: { game_count: 0, games: [] } }), { status: 200 });
        }
        if (url.includes("GetWishlist")) {
          return new Response("nope", { status: 500 });
        }
        return new Response("unexpected", { status: 500 });
      }),
    );

    await expect(syncSteam()).rejects.toThrow(/Steam/);
    expect(db.select().from(schema.steamLibrary).all().some((row) => row.appId === 570)).toBe(true);
    expect(db.select().from(schema.steamWishlist).all().some((row) => row.appId === 9500)).toBe(true);
  });
});
