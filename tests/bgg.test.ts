import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/http")>();
  return { ...actual, sleep: vi.fn(async () => undefined) };
});

import { getDb, schema } from "../src/db";
import {
  BGG_PLAYS_PAGE_DELAY_MS,
  bggCollectionStatus,
  fetchBggPlays,
  latestBggPlayDate,
  parseBggCollection,
  parseBggPlaysPage,
  syncBgg,
} from "../src/lib/connectors/bgg";
import { sleep } from "../src/lib/http";

function collectionItem(input: {
  id: string;
  title: string;
  own?: string;
  wishlist?: string;
  want?: string;
  wanttobuy?: string;
  wanttoplay?: string;
  preordered?: string;
  prevowned?: string;
  numplays?: string;
}): string {
  return `
    <item objecttype="thing" objectid="${input.id}" subtype="boardgame" collid="${input.id}">
      <name>${input.title}</name>
      <yearpublished>2020</yearpublished>
      <image>https://cf.geekdo-images.com/${input.id}.jpg</image>
      <status own="${input.own ?? "0"}" prevowned="${input.prevowned ?? "0"}" fortrade="0" want="${input.want ?? "0"}" wanttoplay="${input.wanttoplay ?? "0"}" wanttobuy="${input.wanttobuy ?? "0"}" wishlist="${input.wishlist ?? "0"}" preordered="${input.preordered ?? "0"}" />
      <numplays>${input.numplays ?? "0"}</numplays>
    </item>`;
}

function collectionXml(items: string[]): string {
  return `<?xml version="1.0" encoding="utf-8"?><items totalitems="${items.length}">${items.join("")}</items>`;
}

function playXml(input: { id: string; objectId: string; name: string; date: string; quantity?: string }): string {
  return `<play id="${input.id}" date="${input.date}" quantity="${input.quantity ?? "1"}"><item name="${input.name}" objecttype="thing" objectid="${input.objectId}" /></play>`;
}

function playsXml(plays: string[], total: number, page: number): string {
  return `<?xml version="1.0" encoding="utf-8"?><plays username="mentalmynx" userid="1" total="${total}" page="${page}">${plays.join("")}</plays>`;
}

describe("BGG status mapping", () => {
  it("maps owned, wishlist, and played collection flags", () => {
    expect(bggCollectionStatus({ playCount: 2, own: true, wishlist: false, wantToBuy: false, want: false, wantToPlay: false, preordered: false, prevOwned: false })).toBe("completed");
    expect(bggCollectionStatus({ playCount: 0, own: true, wishlist: false, wantToBuy: false, want: false, wantToPlay: true, preordered: false, prevOwned: false })).toBe("backlog");
    expect(bggCollectionStatus({ playCount: 0, own: false, wishlist: false, wantToBuy: true, want: false, wantToPlay: false, preordered: false, prevOwned: false })).toBe("watchlist");
    expect(bggCollectionStatus({ playCount: 0, own: false, wishlist: true, wantToBuy: false, want: false, wantToPlay: false, preordered: false, prevOwned: false })).toBe("watchlist");
    expect(bggCollectionStatus({ playCount: 0, own: false, wishlist: false, wantToBuy: false, want: false, wantToPlay: true, preordered: false, prevOwned: false })).toBe("watchlist");
    expect(bggCollectionStatus({ playCount: 0, own: false, wishlist: false, wantToBuy: false, want: true, wantToPlay: false, preordered: false, prevOwned: false })).toBe("watchlist");
    expect(bggCollectionStatus({ playCount: 0, own: false, wishlist: false, wantToBuy: false, want: false, wantToPlay: false, preordered: true, prevOwned: false })).toBe("watchlist");
    expect(bggCollectionStatus({ playCount: 0, own: false, wishlist: false, wantToBuy: false, want: false, wantToPlay: false, preordered: false, prevOwned: true })).toBe("retired");
    expect(bggCollectionStatus({ playCount: 0, own: false, wishlist: false, wantToBuy: false, want: false, wantToPlay: false, preordered: false, prevOwned: false })).toBe("retired");
    expect(bggCollectionStatus({ playCount: 3, own: false, wishlist: false, wantToBuy: true, want: false, wantToPlay: false, preordered: false, prevOwned: false })).toBe("completed");
  });

  it("maps a rated-only collection row with no status flags to retired", () => {
    const games = parseBggCollection(collectionXml([collectionItem({ id: "42", title: "Rated Only" })]));
    expect(games[0]?.status).toBe("retired");
  });

  it("parses live-style own and wanttobuy collection rows", () => {
    const games = parseBggCollection(
      collectionXml([
        collectionItem({ id: "174430", title: "Gloomhaven", wanttobuy: "1" }),
        collectionItem({ id: "13", title: "Catan", own: "1" }),
        collectionItem({ id: "266192", title: "Wingspan", own: "1", numplays: "4" }),
        collectionItem({ id: "999", title: "Old Favorite", prevowned: "1" }),
      ]),
    );
    expect(games.map((game) => [game.title, game.status])).toEqual([
      ["Gloomhaven", "watchlist"],
      ["Catan", "backlog"],
      ["Wingspan", "completed"],
      ["Old Favorite", "retired"],
    ]);
  });
});

describe("BGG play dates and pages", () => {
  it("picks the latest valid play date and ignores empty or zero dates", () => {
    expect(
      latestBggPlayDate([
        { playId: "1", objectId: "1", name: "Catan", date: "2024-01-02", quantity: 1 },
        { playId: "2", objectId: "1", name: "Catan", date: "0000-00-00", quantity: 1 },
        { playId: "3", objectId: "1", name: "Catan", date: "", quantity: 1 },
        { playId: "4", objectId: "1", name: "Catan", date: "2025-06-18", quantity: 1 },
        { playId: "5", objectId: "1", name: "Catan", date: "2023-12-31", quantity: 1 },
      ]),
    ).toBe("2025-06-18");
    expect(latestBggPlayDate([{ playId: "6", objectId: "1", name: "Catan", date: "0000-00-00", quantity: 1 }])).toBeNull();
  });

  it("reads the plays total and page attributes", () => {
    const parsed = parseBggPlaysPage(playsXml([playXml({ id: "99", objectId: "174430", name: "Gloomhaven", date: "2024-06-01" })], 1, 1));
    expect(parsed.total).toBe(1);
    expect(parsed.page).toBe(1);
    expect(parsed.plays).toHaveLength(1);
  });
});

describe("Powered by BGG markup", () => {
  it("keeps the official logo local, linked, and off the global footer", () => {
    const component = readFileSync(new URL("../src/components/PoweredByBgg.astro", import.meta.url), "utf8");
    const boardgames = readFileSync(new URL("../src/pages/boardgames.astro", import.meta.url), "utf8");
    const itemPage = readFileSync(new URL("../src/pages/item/[slug].astro", import.meta.url), "utf8");
    const layout = readFileSync(new URL("../src/layouts/Base.astro", import.meta.url), "utf8");
    const logo = readFileSync(new URL("../public/images/powered-by-bgg.png", import.meta.url));

    expect(component).toContain('href="https://boardgamegeek.com"');
    expect(component).toContain('target="_blank"');
    expect(component).toContain('rel="noopener noreferrer"');
    expect(component).toContain('src="/images/powered-by-bgg.png"');
    expect(component).toContain('alt="Powered by BGG"');
    expect(component).toContain("BoardGameGeek");
    expect(component).toContain('width="150"');
    expect(logo.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);

    expect(boardgames).toContain("<PoweredByBgg />");
    expect(boardgames).toContain("pending ?");
    expect(itemPage).toContain('item.mediaType === "boardgame"');
    expect(itemPage).toContain("<PoweredByBgg />");
    expect(itemPage.indexOf("item-sources")).toBeLessThan(itemPage.indexOf("<PoweredByBgg />"));
    expect(layout).not.toContain("PoweredByBgg");
    expect(layout).not.toContain("powered-by-bgg");
  });
});

describe("BGG sync", () => {
  const originalToken = process.env.BGG_API_TOKEN;
  const originalUser = process.env.BGG_USERNAME;

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(sleep).mockClear();
    if (originalToken === undefined) delete process.env.BGG_API_TOKEN;
    else process.env.BGG_API_TOKEN = originalToken;
    if (originalUser === undefined) delete process.env.BGG_USERNAME;
    else process.env.BGG_USERNAME = originalUser;
  });

  it("retries queued plays, paginates, stores the latest play date, and keeps played-only games", async () => {
    process.env.BGG_API_TOKEN = "test-bgg-token";
    process.env.BGG_USERNAME = "mentalmynx";

    const pageOnePlays = Array.from({ length: 100 }, (_, index) =>
      playXml({
        id: String(index + 1),
        objectId: "13",
        name: "Catan",
        date: index === 0 ? "0000-00-00" : "2024-01-01",
      }),
    );
    const pageTwoPlays = [
      playXml({ id: "101", objectId: "13", name: "Catan", date: "2025-08-09" }),
      playXml({ id: "102", objectId: "822", name: "Carcassonne", date: "2025-08-10" }),
    ];

    let playsCalls = 0;
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/collection")) {
        return new Response(
          collectionXml([
            collectionItem({ id: "13", title: "Catan", own: "1" }),
            collectionItem({ id: "174430", title: "Gloomhaven", wanttobuy: "1" }),
          ]),
          { status: 200 },
        );
      }
      if (url.includes("/plays")) {
        playsCalls += 1;
        if (playsCalls === 1) return new Response("", { status: 202 });
        const page = new URL(url).searchParams.get("page");
        if (page === "1") return new Response(playsXml(pageOnePlays, 102, 1), { status: 200 });
        if (page === "2") return new Response(playsXml(pageTwoPlays, 102, 2), { status: 200 });
        return new Response(playsXml([], 102, Number(page)), { status: 200 });
      }
      throw new Error(`unexpected BGG URL ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncBgg();
    expect(result.processed).toBe(3);
    expect(result.upserted).toBe(3);
    expect(sleep).toHaveBeenCalled();
    expect(sleep).toHaveBeenCalledWith(BGG_PLAYS_PAGE_DELAY_MS);
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("page=2"))).toBe(true);

    const db = getDb();
    const catan = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.title, "Catan")).get();
    const gloomhaven = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.title, "Gloomhaven")).get();
    const carcassonne = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.title, "Carcassonne")).get();

    expect(catan?.status).toBe("completed");
    expect(catan?.completedAt).toBe("2025-08-09");
    expect(gloomhaven?.status).toBe("watchlist");
    expect(carcassonne?.status).toBe("completed");
    expect(carcassonne?.completedAt).toBe("2025-08-10");
    expect(carcassonne?.mediaType).toBe("boardgame");
  });

  it("stops fetching plays at the page cap", async () => {
    process.env.BGG_API_TOKEN = "test-bgg-token";
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      const page = Number(url.searchParams.get("page") ?? "1");
      const plays = Array.from({ length: 100 }, (_, index) =>
        playXml({
          id: String((page - 1) * 100 + index + 1),
          objectId: "13",
          name: "Catan",
          date: "2024-01-01",
        }),
      );
      return new Response(playsXml(plays, 10_000, page), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const plays = await fetchBggPlays("mentalmynx", "test-bgg-token", 0);
    expect(plays).toHaveLength(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(50);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("capped at 50 pages"));
    warn.mockRestore();
  });

  it("waits between plays pages and can skip the delay in tests", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const page = new URL(String(input)).searchParams.get("page");
      if (page === "1") {
        return new Response(
          playsXml(
            Array.from({ length: 100 }, (_, index) =>
              playXml({ id: String(index + 1), objectId: "13", name: "Catan", date: "2024-01-01" }),
            ),
            101,
            1,
          ),
          { status: 200 },
        );
      }
      return new Response(playsXml([playXml({ id: "101", objectId: "13", name: "Catan", date: "2024-01-02" })], 101, 2), {
        status: 200,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await fetchBggPlays("mentalmynx", "test-bgg-token");
    expect(sleep).toHaveBeenCalledWith(BGG_PLAYS_PAGE_DELAY_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.mocked(sleep).mockClear();
    fetchMock.mockClear();
    await fetchBggPlays("mentalmynx", "test-bgg-token", 0);
    expect(sleep).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries HTTP 429 and 503 using Retry-After", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("", { status: 429, headers: { "Retry-After": "2" } });
      }
      if (calls === 2) {
        return new Response("", { status: 503, headers: { "Retry-After": "3" } });
      }
      return new Response(playsXml([playXml({ id: "1", objectId: "13", name: "Catan", date: "2024-01-01" })], 1, 1), {
        status: 200,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const plays = await fetchBggPlays("mentalmynx", "test-bgg-token", 0);
    expect(plays).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(sleep).toHaveBeenCalledWith(3000);
  });
});
