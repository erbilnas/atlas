import { readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getDb, schema } from "../src/db";
import { httpRuntime } from "../src/lib/http";
import {
  canPruneSteamRows,
  decideSteamPrune,
  fillSteamCovers,
  mapPool,
  parseOwnedGames,
  parseSteamRelease,
  parseStoreItems,
  parseWishlist,
  redactSteamUrl,
  steamAssetUrl,
  steamCoverFallbackUrl,
  steamHeaderUrl,
  syncSteam,
} from "../src/lib/connectors/steam";
import { findGameMatch, linkSteamLibraryToGames } from "../src/lib/matching";
import { nowIso } from "../src/lib/normalize";
import { compareWishlistCards, getSteamPage, steamLastPlayedLabel, steamLibraryForItem } from "../src/lib/steam";
import { saveUserExtension, upsertMediaFromSource } from "../src/lib/store";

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

  it("allows a large shrink only after the same smaller result is confirmed", () => {
    const first = decideSteamPrune(20, [1, 2, 3, 4]);
    expect(first).toMatchObject({ prune: false, skipped: true, pendingCount: 4 });
    expect(decideSteamPrune(20, [1, 2, 3, 4], first)).toMatchObject({ prune: true, skipped: false });
    expect(decideSteamPrune(20, [1, 2, 3, 5], first).prune).toBe(false);
  });

  it("orders wishlist titles as dated upcoming, undated upcoming, released, then undated", () => {
    const cards = [
      { appId: 1, name: "Later upcoming", comingSoon: true, releaseAt: "2027-06-01", releaseLabel: "2027", releaseSort: 200, coverImageId: null, storeUrl: null, upcoming: true },
      { appId: 2, name: "Soon upcoming", comingSoon: true, releaseAt: "2027-01-01", releaseLabel: "2027", releaseSort: 100, coverImageId: null, storeUrl: null, upcoming: true },
      { appId: 3, name: "Older release", comingSoon: false, releaseAt: "2018-01-01", releaseLabel: "2018", releaseSort: 10, coverImageId: null, storeUrl: null, upcoming: false },
      { appId: 4, name: "Newer release", comingSoon: false, releaseAt: "2024-01-01", releaseLabel: "2024", releaseSort: 50, coverImageId: null, storeUrl: null, upcoming: false },
      { appId: 5, name: "No date", comingSoon: false, releaseAt: null, releaseLabel: "Release date unknown", releaseSort: null, coverImageId: null, storeUrl: null, upcoming: false },
      { appId: 6, name: "TBA upcoming", comingSoon: true, releaseAt: null, releaseLabel: "Coming soon", releaseSort: null, coverImageId: null, storeUrl: null, upcoming: true },
    ];
    expect([...cards].sort(compareWishlistCards).map((card) => card.appId)).toEqual([2, 1, 6, 4, 3, 5]);
  });

  it("falls back from a capsule URL to the Steam header URL once", () => {
    expect(steamCoverFallbackUrl("https://shared.steamstatic.com/store_item_assets/steam/apps/9500/library_capsule.jpg", 9500)).toBe(
      steamHeaderUrl(9500),
    );
    expect(steamCoverFallbackUrl(steamHeaderUrl(9500), 9500)).toBeNull();
  });

  it("labels missing last-played dates from playtime", () => {
    expect(steamLastPlayedLabel(0, null)).toBe("Never");
    expect(steamLastPlayedLabel(40, null)).toBe("Unknown");
    expect(steamLastPlayedLabel(40, "2026-12-28T12:00:00.000Z")).toBe("2026-12-28");
  });

  it("runs pooled work with a fixed concurrency", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const seen: number[] = [];
    await mapPool([1, 2, 3, 4, 5, 6], 3, async (value) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      seen.push(value);
      inFlight -= 1;
    });
    expect(seen.sort((left, right) => left - right)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(maxInFlight).toBeGreaterThan(1);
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
    vi.restoreAllMocks();
    delete process.env.STEAM_API_KEY;
  });

  beforeEach(() => {
    vi.spyOn(httpRuntime, "sleep").mockResolvedValue(undefined);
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

  it("keeps stored wishlist metadata and covers when store lookup fails", async () => {
    const db = getDb();
    const now = nowIso();
    const image = db
      .insert(schema.cachedImages)
      .values({
        sourceUrl: "https://example.test/gish-cover.jpg",
        source: "steam",
        hash: "gish-cover",
        mimeType: "image/jpeg",
        status: "ready",
        fetchedAt: now,
      })
      .returning({ id: schema.cachedImages.id })
      .get();
    db.insert(schema.steamWishlist)
      .values({
        appId: 9501,
        name: "Gish",
        comingSoon: false,
        releaseAt: "2004-05-04",
        releaseLabel: "2004-05-04",
        releaseSort: 1083628800,
        coverImageId: image.id,
        headerImageUrl: "https://example.test/gish-cover.jpg",
        storeUrl: "https://store.steampowered.com/app/9501",
        syncedAt: now,
      })
      .run();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("GetWishlist")) {
          return new Response(JSON.stringify({ response: { items: [{ appid: 9501, priority: 1, date_added: 1 }] } }), {
            status: 200,
          });
        }
        if (url.includes("GetItems")) return new Response("nope", { status: 500 });
        return new Response("unexpected", { status: 500 });
      }),
    );

    const result = await syncSteam();
    const row = db.select().from(schema.steamWishlist).where(eq(schema.steamWishlist.appId, 9501)).get();
    expect(result.message).toMatch(/Store metadata fetch failed/);
    expect(row).toMatchObject({
      name: "Gish",
      releaseAt: "2004-05-04",
      releaseLabel: "2004-05-04",
      coverImageId: image.id,
      headerImageUrl: "https://example.test/gish-cover.jpg",
    });
  });

  it("uses the header fallback only for rows with no stored cover data", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("GetWishlist")) {
          return new Response(JSON.stringify({ response: { items: [{ appid: 42, priority: 0, date_added: 1 }] } }), {
            status: 200,
          });
        }
        if (url.includes("GetItems")) return new Response("nope", { status: 500 });
        return new Response("unexpected", { status: 500 });
      }),
    );

    await syncSteam();
    const row = getDb().select().from(schema.steamWishlist).where(eq(schema.steamWishlist.appId, 42)).get();
    expect(row?.name).toBe("App 42");
    expect(row?.headerImageUrl).toBe(steamHeaderUrl(42));
    expect(row?.coverImageId).toBeNull();
  });

  it("reuses a linked media cover and does not fail the sync when a cover fetch fails", async () => {
    const mediaId = await upsertMediaFromSource({
      mediaType: "game",
      title: "Cover Reuse Game",
      status: "completed",
      primarySource: "hltb",
      source: "hltb",
      externalId: "cover-reuse-game",
    });
    const db = getDb();
    const now = nowIso();
    const image = db
      .insert(schema.cachedImages)
      .values({
        sourceUrl: "https://example.test/hltb-cover.jpg",
        source: "hltb",
        hash: "hltb-cover",
        mimeType: "image/jpeg",
        status: "ready",
        fetchedAt: now,
      })
      .returning({ id: schema.cachedImages.id })
      .get();
    db.update(schema.mediaItems).set({ coverImageId: image.id }).where(eq(schema.mediaItems.id, mediaId)).run();
    db.insert(schema.steamLibrary)
      .values({
        appId: 77,
        name: "Cover Reuse Game",
        playtimeMinutes: 30,
        mediaItemId: mediaId,
        headerImageUrl: "https://example.test/steam-cover.jpg",
        syncedAt: now,
      })
      .run();
    db.insert(schema.steamWishlist)
      .values({
        appId: 78,
        name: "Broken Cover",
        comingSoon: false,
        headerImageUrl: "https://example.test/missing-cover.jpg",
        syncedAt: now,
      })
      .run();

    const covers = await fillSteamCovers();
    expect(db.select().from(schema.steamLibrary).where(eq(schema.steamLibrary.appId, 77)).get()?.coverImageId).toBe(image.id);
    expect(covers.failed).toBeGreaterThan(0);
    expect(db.select().from(schema.steamWishlist).where(eq(schema.steamWishlist.appId, 78)).get()?.coverImageId).toBeNull();
  });

  it("fills every missing unplayed cover instead of stopping at a per-run cap", async () => {
    const db = getDb();
    const now = nowIso();
    db.delete(schema.steamLibrary).run();
    db.delete(schema.steamWishlist).run();
    db.insert(schema.steamLibrary)
      .values(
        Array.from({ length: 81 }, (_, index) => ({
          appId: 3000 + index,
          name: `Unplayed ${index}`,
          playtimeMinutes: 0,
          headerImageUrl: steamHeaderUrl(3000 + index),
          syncedAt: now,
        })),
      )
      .run();

    const covers = await fillSteamCovers();
    expect(covers.failed).toBe(81);
    expect(db.select().from(schema.steamLibrary).all()).toHaveLength(81);
  });

  it("prunes a confirmed smaller wishlist and notes a skipped prune", async () => {
    const db = getDb();
    const now = nowIso();
    db.delete(schema.steamWishlist).run();
    db.delete(schema.steamPruneGuard).run();
    db.insert(schema.steamWishlist)
      .values(
        Array.from({ length: 10 }, (_, index) => ({
          appId: 1000 + index,
          name: `Wish ${index}`,
          comingSoon: false,
          syncedAt: now,
        })),
      )
      .run();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("GetWishlist")) {
          return new Response(
            JSON.stringify({
              response: { items: [0, 1, 2].map((index) => ({ appid: 1000 + index, priority: 0, date_added: 1 })) },
            }),
            { status: 200 },
          );
        }
        if (url.includes("GetItems")) return new Response(JSON.stringify({ response: { store_items: [] } }), { status: 200 });
        return new Response("unexpected", { status: 500 });
      }),
    );

    const first = await syncSteam();
    expect(first.message).toMatch(/Wishlist prune skipped/);
    expect(db.select().from(schema.steamWishlist).all()).toHaveLength(10);

    const second = await syncSteam();
    expect(second.message).not.toMatch(/Wishlist prune skipped/);
    expect(db.select().from(schema.steamWishlist).all().map((row) => row.appId).sort()).toEqual([1000, 1001, 1002]);
  });

  it("hides Steam rows linked to hidden media items from the Steam page", async () => {
    const visibleId = await upsertMediaFromSource({
      mediaType: "game",
      title: "Visible Steam Link",
      status: "completed",
      primarySource: "hltb",
      source: "hltb",
      externalId: "visible-steam-link",
    });
    const hiddenId = await upsertMediaFromSource({
      mediaType: "game",
      title: "Hidden Steam Link",
      status: "completed",
      primarySource: "hltb",
      source: "hltb",
      externalId: "hidden-steam-link",
    });
    saveUserExtension(hiddenId, { isHidden: true });
    const db = getDb();
    const now = nowIso();
    db.insert(schema.steamLibrary)
      .values([
        {
          appId: 201,
          name: "Visible Steam Link",
          playtimeMinutes: 90,
          lastPlayedAt: now,
          mediaItemId: visibleId,
          syncedAt: now,
        },
        {
          appId: 202,
          name: "Hidden Steam Link",
          playtimeMinutes: 400,
          lastPlayedAt: now,
          mediaItemId: hiddenId,
          syncedAt: now,
        },
      ])
      .run();

    const page = getSteamPage();
    expect(page.library.some((row) => row.appId === 202)).toBe(false);
    expect(page.mostPlayed.some((row) => row.appId === 202)).toBe(false);
    expect(page.recentlyPlayed.some((row) => row.appId === 202)).toBe(false);
    expect(page.library.some((row) => row.appId === 201 && row.slug)).toBe(true);
    expect(page.totalPlaytimeMinutes).toBeGreaterThanOrEqual(90);
    expect(page.library.find((row) => row.appId === 202)).toBeUndefined();
  });

  it("retries a transient Steam 429 and then stores the wishlist", async () => {
    let wishlistCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("GetWishlist")) {
          wishlistCalls += 1;
          if (wishlistCalls === 1) {
            return new Response("slow down", { status: 429, headers: { "Retry-After": "1" } });
          }
          return new Response(JSON.stringify({ response: { items: [{ appid: 81, priority: 0, date_added: 1 }] } }), {
            status: 200,
          });
        }
        if (url.includes("GetItems")) {
          return new Response(JSON.stringify({ response: { store_items: [] } }), { status: 200 });
        }
        return new Response("unexpected", { status: 500 });
      }),
    );

    const result = await syncSteam();
    expect(wishlistCalls).toBe(2);
    expect(result.upserted).toBeGreaterThan(0);
    expect(getDb().select().from(schema.steamWishlist).where(eq(schema.steamWishlist.appId, 81)).get()?.appId).toBe(81);
  });

  it("stops retrying a slow Steam request when the wall-clock deadline is spent", async () => {
    process.env.STEAM_API_KEY = "test-steam-key";
    let now = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.spyOn(httpRuntime, "sleep").mockImplementation(async (ms) => {
      now += ms;
    });
    let wishlistCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("GetOwnedGames")) {
          return new Response(JSON.stringify({ response: { game_count: 1, games: [{ appid: 81, name: "Deadline", playtime_forever: 1 }] } }), {
            status: 200,
          });
        }
        if (url.includes("GetWishlist")) {
          wishlistCalls += 1;
          now += 30_000;
          throw Object.assign(new Error("The operation was aborted"), { name: "TimeoutError" });
        }
        if (url.includes("GetItems")) {
          return new Response(JSON.stringify({ response: { store_items: [] } }), { status: 200 });
        }
        return new Response("unexpected", { status: 500 });
      }),
    );

    const result = await syncSteam();
    expect(wishlistCalls).toBe(2);
    expect(result.message).toMatch(/aborted|deadline|Steam request failed/);
  });
});
