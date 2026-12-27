import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/http")>();
  return { ...actual, sleep: vi.fn(async () => undefined) };
});

import { retryWaitMs, sleep } from "../src/lib/http";
import { syncTrakt, traktGetAllPages } from "../src/lib/connectors/trakt";
import { deleteTraktTokens } from "../src/lib/oauth-tokens";
import { getDb, schema } from "../src/db";

describe("Trakt pagination", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(sleep).mockClear();
    deleteTraktTokens();
  });

  it("follows X-Pagination-Page-Count across multiple pages", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("limit")).toBe("100");
      const page = Number(url.searchParams.get("page"));
      const body = page === 1 ? [{ id: 1 }, { id: 2 }] : page === 2 ? [{ id: 3 }] : [];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Pagination-Page-Count": "2",
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const rows = await traktGetAllPages<{ id: number }>("/users/erbilnas/watched/movies");
    expect(rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("page=1");
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("page=2");
  });

  it("preserves existing query params while adding page and limit", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("extended")).toBe("full");
      expect(url.searchParams.get("limit")).toBe("100");
      return new Response(JSON.stringify([{ id: 9 }]), {
        status: 200,
        headers: { "X-Pagination-Page-Count": "1" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const rows = await traktGetAllPages<{ id: number }>("/users/erbilnas/ratings/movies?extended=full");
    expect(rows).toEqual([{ id: 9 }]);
  });

  it("stops after the page cap when the page-count header is unusable", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify(Array.from({ length: 100 }, (_, index) => ({ id: index }))), {
        status: 200,
        headers: { "X-Pagination-Page-Count": "nope" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const rows = await traktGetAllPages("/users/erbilnas/watched/movies");
    expect(rows).toHaveLength(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(100);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("capped at 100 pages"));
    warn.mockRestore();
  });

  it("retries HTTP 429 and caps Retry-After", async () => {
    expect(retryWaitMs("86400", 500)).toBe(30_000);

    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("slow down", { status: 429, headers: { "Retry-After": "86400" } });
      }
      return new Response(JSON.stringify([{ id: 1 }]), {
        status: 200,
        headers: { "X-Pagination-Page-Count": "1" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const rows = await traktGetAllPages<{ id: number }>("/users/erbilnas/watchlist/movies");
    expect(rows).toEqual([{ id: 1 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(30_000);
  });
});

describe("Trakt TMDB cover skip", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TRAKT_CLIENT_ID;
    delete process.env.TMDB_API_KEY;
    deleteTraktTokens();
  });

  function seedCover(status: "ready" | "failed" | "pending") {
    const db = getDb();
    const image = db
      .insert(schema.cachedImages)
      .values({
        sourceUrl: `https://image.tmdb.org/t/p/w500/${status}.jpg`,
        source: "trakt",
        hash: status,
        mimeType: "image/webp",
        status,
        fetchedAt: new Date().toISOString(),
      })
      .returning({ id: schema.cachedImages.id })
      .get();
    const item = db
      .insert(schema.mediaItems)
      .values({
        slug: `movie-heat-${status}`,
        mediaType: "movie",
        title: "Heat",
        normalizedTitle: "heat",
        status: "completed",
        coverImageId: image.id,
        primarySource: "trakt",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.sourceRecords)
      .values({
        mediaItemId: item.id,
        source: "trakt",
        externalId: `movie:${status === "ready" ? 11 : status === "failed" ? 12 : 13}`,
        status: "completed",
        syncedAt: new Date().toISOString(),
      })
      .run();
  }

  it("skips TMDB when a ready cover is already cached and retries failed covers", async () => {
    process.env.TRAKT_CLIENT_ID = "test-trakt-client";
    process.env.TMDB_API_KEY = "test-tmdb-key";
    seedCover("ready");
    seedCover("failed");
    seedCover("pending");

    const fetchMock = vi.fn(async (input: string | URL) => {
      const parsed = new URL(String(input));
      if (parsed.hostname === "api.themoviedb.org") {
        return new Response(JSON.stringify({ poster_path: "/heat.jpg" }), { status: 200 });
      }
      if (parsed.pathname.includes("/watched/movies")) {
        return new Response(
          JSON.stringify([
            {
              last_watched_at: "2024-05-01T00:00:00.000Z",
              movie: { title: "Heat", year: 1995, ids: { trakt: 11, tmdb: 949, slug: "heat-1995" } },
            },
            {
              last_watched_at: "2024-05-02T00:00:00.000Z",
              movie: { title: "Ronin", year: 1998, ids: { trakt: 12, tmdb: 950, slug: "ronin-1998" } },
            },
            {
              last_watched_at: "2024-05-03T00:00:00.000Z",
              movie: { title: "Thief", year: 1981, ids: { trakt: 13, tmdb: 951, slug: "thief-1981" } },
            },
          ]),
          { status: 200, headers: { "X-Pagination-Page-Count": "1" } },
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "X-Pagination-Page-Count": "1" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await syncTrakt();

    const tmdbCalls = fetchMock.mock.calls
      .map((call) => new URL(String(call[0])))
      .filter((url) => url.hostname === "api.themoviedb.org");
    expect(tmdbCalls.some((url) => url.pathname === "/3/movie/949")).toBe(false);
    expect(tmdbCalls.some((url) => url.pathname === "/3/movie/950")).toBe(true);
    expect(tmdbCalls.some((url) => url.pathname === "/3/movie/951")).toBe(true);
  });
});
