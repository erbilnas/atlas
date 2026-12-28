import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "../src/db";
import { compactDetails, emptyDetails, parseDetailsJson, serializeDetails } from "../src/lib/details";
import { hydrateTraktItem, resetTraktHydrationForTests } from "../src/lib/trakt-hydrate";

const tokenMock = vi.hoisted(() => ({
  getValidTraktAccessToken: vi.fn(async () => null as string | null),
}));

vi.mock("../src/lib/oauth-tokens", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/oauth-tokens")>();
  return {
    ...actual,
    getValidTraktAccessToken: () => tokenMock.getValidTraktAccessToken(),
  };
});

function insertTraktItem(input: {
  slug: string;
  mediaType: "movie" | "show";
  title: string;
  status: "completed" | "watching" | "watchlist";
  externalId: string;
  detailsJson?: string | null;
  rawJson: string;
}) {
  const db = getDb();
  const now = new Date().toISOString();
  const item = db
    .insert(schema.mediaItems)
    .values({
      slug: input.slug,
      mediaType: input.mediaType,
      title: input.title,
      normalizedTitle: input.title.toLowerCase(),
      status: input.status,
      primarySource: "trakt",
      detailsJson: input.detailsJson ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: schema.mediaItems.id })
    .get();
  db.insert(schema.sourceRecords)
    .values({
      mediaItemId: item.id,
      source: "trakt",
      externalId: input.externalId,
      status: input.status,
      rawJson: input.rawJson,
      syncedAt: now,
    })
    .run();
  return item;
}

const seasonCatalog = [
  {
    number: 1,
    episode_count: 2,
    aired_episodes: 2,
    episodes: [
      { number: 1, title: "Pilot", first_aired: "2022-01-01T00:00:00.000Z" },
      { number: 2, title: "Next", first_aired: "2022-01-08T00:00:00.000Z" },
    ],
  },
];

describe("Trakt lazy hydration", () => {
  afterEach(() => {
    resetTraktHydrationForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    tokenMock.getValidTraktAccessToken.mockReset();
    tokenMock.getValidTraktAccessToken.mockResolvedValue(null);
    delete process.env.TRAKT_CLIENT_ID;
  });

  it("remembers a permanent 404 and still leaves the item readable", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "movie-missing-people",
      mediaType: "movie",
      title: "Missing People",
      status: "completed",
      externalId: "movie:404",
      detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), overview: "Still here." })),
      rawJson: JSON.stringify({ item: { movie: { ids: { trakt: 404, slug: "missing-people" } } } }),
    });

    const fetchMock = vi.fn(async () => new Response("missing", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    await hydrateTraktItem(item.id);
    await hydrateTraktItem(item.id);

    const stored = getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id);
    const details = parseDetailsJson(stored?.detailsJson);
    expect(details?.overview).toBe("Still here.");
    expect(details?.peopleMissing).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a people 404 after a later seasons write", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "show-people-404-then-seasons",
      mediaType: "show",
      title: "Flag Show",
      status: "watching",
      externalId: "show:41",
      detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), peopleMissing: true })),
      rawJson: JSON.stringify({
        item: {
          last_watched_at: "2026-12-18T00:00:00.000Z",
          show: { title: "Flag Show", ids: { trakt: 41, slug: "flag-show" }, aired_episodes: 2 },
          seasons: [{ number: 1, episodes: [{ number: 1 }] }],
        },
      }),
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/seasons")) {
          return new Response(JSON.stringify(seasonCatalog), { status: 200 });
        }
        return new Response("missing", { status: 404 });
      }),
    );

    await hydrateTraktItem(item.id);
    const details = parseDetailsJson(
      getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id)?.detailsJson,
    );
    expect(details?.peopleMissing).toBe(true);
    expect(details?.seasonsFetchedAt).toBeTruthy();
  });

  it("derives watched episodes from raw_json when details_json is empty", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "show-null-details-json",
      mediaType: "show",
      title: "Null Details",
      status: "completed",
      externalId: "show:42",
      detailsJson: null,
      rawJson: JSON.stringify({
        item: {
          last_watched_at: "2026-12-18T00:00:00.000Z",
          show: { title: "Null Details", ids: { trakt: 42, slug: "null-details" }, aired_episodes: 2 },
          seasons: [{ number: 1, episodes: [{ number: 1 }] }],
        },
        episodeCount: 1,
      }),
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/people")) return new Response(JSON.stringify({ cast: [], crew: {} }), { status: 200 });
        return new Response(JSON.stringify(seasonCatalog), { status: 200 });
      }),
    );

    await hydrateTraktItem(item.id);
    const stored = getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id);
    const details = parseDetailsJson(stored?.detailsJson);
    expect(stored?.status).toBe("watching");
    expect(details?.watchedEpisodes).toBe(1);
    expect(details?.seasons[0]?.episodes[0]?.watched).toBe(true);
    expect(details?.seasons[0]?.episodes[1]?.watched).toBe(false);
  });

  it("leaves watchlist TV status alone when there is no bulk watched data", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "show-watchlist-only",
      mediaType: "show",
      title: "Watchlist Show",
      status: "watchlist",
      externalId: "show:43",
      detailsJson: null,
      rawJson: JSON.stringify({
        item: {
          listed_at: "2026-01-03T00:00:00.000Z",
          show: { title: "Watchlist Show", ids: { trakt: 43, slug: "watchlist-show" } },
        },
      }),
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/people")) return new Response(JSON.stringify({ cast: [], crew: {} }), { status: 200 });
        return new Response(JSON.stringify(seasonCatalog), { status: 200 });
      }),
    );

    await hydrateTraktItem(item.id);
    const stored = getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id);
    expect(stored?.status).toBe("watchlist");
  });

  it("takes newly watched episodes from raw_json rather than the old catalog", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "show-new-watched-episode",
      mediaType: "show",
      title: "Changed Show",
      status: "watching",
      externalId: "show:44",
      detailsJson: serializeDetails(
        compactDetails({
          ...emptyDetails(),
          lastWatchedAt: "2026-12-18",
          seasonsFetchedAt: null,
          seasons: [
            {
              number: 1,
              watched: 1,
              aired: 2,
              episodes: [
                { number: 1, watched: true, title: "Pilot" },
                { number: 2, watched: false, title: "Next" },
              ],
            },
          ],
        }),
      ),
      rawJson: JSON.stringify({
        item: {
          last_watched_at: "2026-12-21T00:00:00.000Z",
          show: { title: "Changed Show", ids: { trakt: 44, slug: "changed-show" }, aired_episodes: 2 },
          seasons: [{ number: 1, episodes: [{ number: 1 }, { number: 2 }] }],
        },
      }),
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/people")) return new Response(JSON.stringify({ cast: [], crew: {} }), { status: 200 });
        return new Response(JSON.stringify(seasonCatalog), { status: 200 });
      }),
    );

    await hydrateTraktItem(item.id);
    const details = parseDetailsJson(
      getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id)?.detailsJson,
    );
    expect(details?.seasons[0]?.episodes[1]?.watched).toBe(true);
    expect(details?.watchedEpisodes).toBe(2);
  });

  it("re-reads details at write time so a concurrent sync is not overwritten", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "movie-concurrent-sync",
      mediaType: "movie",
      title: "Concurrent Movie",
      status: "completed",
      externalId: "movie:45",
      detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), overview: "Before sync." })),
      rawJson: JSON.stringify({ item: { movie: { ids: { trakt: 45, slug: "concurrent-movie" } } } }),
    });

    let releasePeople: ((value: Response) => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            releasePeople = resolve;
          }),
      ),
    );

    const pending = hydrateTraktItem(item.id);
    await vi.waitFor(() => {
      expect(releasePeople).toBeTypeOf("function");
    });
    getDb()
      .update(schema.mediaItems)
      .set({
        detailsJson: serializeDetails(
          compactDetails({ ...emptyDetails(), overview: "After sync.", lastWatchedAt: "2026-12-21" }),
        ),
      })
      .where(eq(schema.mediaItems.id, item.id))
      .run();
    releasePeople?.(
      new Response(JSON.stringify({ cast: [{ person: { name: "Al Pacino" }, character: "McCauley" }], crew: {} }), {
        status: 200,
      }),
    );
    await pending;

    const details = parseDetailsJson(
      getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id)?.detailsJson,
    );
    expect(details?.overview).toBe("After sync.");
    expect(details?.lastWatchedAt).toBe("2026-12-21");
    expect(details?.cast[0]?.name).toBe("Al Pacino");
  });

  it("does not throw when the access token lookup fails", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    tokenMock.getValidTraktAccessToken.mockRejectedValue(new Error("token boom"));
    const item = insertTraktItem({
      slug: "movie-token-error",
      mediaType: "movie",
      title: "Token Error",
      status: "completed",
      externalId: "movie:46",
      detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), overview: "Readable." })),
      rawJson: JSON.stringify({ item: { movie: { ids: { trakt: 46, slug: "token-error" } } } }),
    });

    await expect(hydrateTraktItem(item.id)).resolves.toBeUndefined();
    const details = parseDetailsJson(
      getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id)?.detailsJson,
    );
    expect(details?.overview).toBe("Readable.");
  });

  it("clears the race timeout and swallows a late hydration rejection", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    vi.useFakeTimers();
    let rejectToken: ((error: Error) => void) | undefined;
    tokenMock.getValidTraktAccessToken.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectToken = reject;
        }),
    );
    const item = insertTraktItem({
      slug: "movie-late-token-error",
      mediaType: "movie",
      title: "Late Token",
      status: "completed",
      externalId: "movie:47",
      detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), overview: "Still readable." })),
      rawJson: JSON.stringify({ item: { movie: { ids: { trakt: 47, slug: "late-token" } } } }),
    });

    const pending = hydrateTraktItem(item.id);
    await vi.advanceTimersByTimeAsync(4000);
    await expect(pending).resolves.toBeUndefined();
    rejectToken?.(new Error("late token boom"));
    await Promise.resolve();
    await Promise.resolve();
  });

  it("fills a missing TV overview from the show summary even after people and seasons were cached", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "show-black-mirror-overview",
      mediaType: "show",
      title: "Black Mirror",
      status: "watching",
      externalId: "show:49",
      detailsJson: serializeDetails(
        compactDetails({
          ...emptyDetails(),
          peopleFetchedAt: "2026-12-20T00:00:00.000Z",
          peoplePrincipalAt: "2026-12-20T00:00:00.000Z",
          seasonsFetchedAt: "2026-12-20T00:00:00.000Z",
          lastWatchedAt: "2026-04-30",
        }),
      ),
      rawJson: JSON.stringify({
        item: {
          last_watched_at: "2026-04-30T00:00:00.000Z",
          show: { title: "Black Mirror", ids: { trakt: 49, slug: "black-mirror" }, overview: "", aired_episodes: 2 },
          seasons: [{ number: 1, episodes: [{ number: 1 }] }],
        },
      }),
    });

    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/shows/black-mirror?extended=full")) {
        return new Response(JSON.stringify({ title: "Black Mirror", overview: "An anthology of near-future stories." }), {
          status: 200,
        });
      }
      return new Response("unexpected", { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await hydrateTraktItem(item.id);
    const details = parseDetailsJson(
      getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id)?.detailsJson,
    );
    expect(details?.overview).toBe("An anthology of near-future stories.");
    expect(details?.peopleFetchedAt).toBe("2026-12-20T00:00:00.000Z");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not refetch a show summary after Trakt returns an empty overview", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "show-empty-overview",
      mediaType: "show",
      title: "Empty Overview",
      status: "watching",
      externalId: "show:50",
      detailsJson: serializeDetails(
        compactDetails({
          ...emptyDetails(),
          peopleFetchedAt: "2026-12-20T00:00:00.000Z",
          peoplePrincipalAt: "2026-12-20T00:00:00.000Z",
          seasonsFetchedAt: "2026-12-20T00:00:00.000Z",
        }),
      ),
      rawJson: JSON.stringify({
        item: { show: { title: "Empty Overview", ids: { trakt: 50, slug: "empty-overview" }, overview: "" } },
      }),
    });

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ title: "Empty Overview", overview: "" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await hydrateTraktItem(item.id);
    await hydrateTraktItem(item.id);

    const details = parseDetailsJson(
      getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id)?.detailsJson,
    );
    expect(details?.overview ?? null).toBeNull();
    expect(details?.overviewMissing).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refetches people once for a title hydrated before principal crew filtering", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "movie-dune-legacy-crew",
      mediaType: "movie",
      title: "Dune: Part Three",
      status: "completed",
      externalId: "movie:51",
      detailsJson: serializeDetails(
        compactDetails({
          ...emptyDetails(),
          overview: "Paul Atreides unites with the Fremen.",
          overviewFetchedAt: "2026-12-20T00:00:00.000Z",
          peopleFetchedAt: "2026-12-20T00:00:00.000Z",
          crew: [
            { name: "Denis Villeneuve", role: "Director" },
            { name: "Frank Herbert", role: "Novel" },
          ],
        }),
      ),
      rawJson: JSON.stringify({
        item: { movie: { title: "Dune: Part Three", ids: { trakt: 51, slug: "dune-part-three-2026" } } },
      }),
    });

    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/movies/dune-part-three-2026/people")) {
        return new Response(
          JSON.stringify({
            cast: [],
            crew: {
              sound: [{ person: { name: "Hans Zimmer" }, jobs: ["Original Music Composer"] }],
              writing: [
                { person: { name: "Jon Spaihts" }, jobs: ["Screenplay"] },
                { person: { name: "Frank Herbert" }, jobs: ["Novel"] },
              ],
              directing: [{ person: { name: "Denis Villeneuve" }, jobs: ["Director"] }],
            },
          }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await hydrateTraktItem(item.id);
    await hydrateTraktItem(item.id);

    const details = parseDetailsJson(
      getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id)?.detailsJson,
    );
    expect(details?.crew).toEqual([
      { name: "Denis Villeneuve", role: "Director" },
      { name: "Jon Spaihts", role: "Screenplay" },
      { name: "Frank Herbert", role: "Novel" },
      { name: "Hans Zimmer", role: "Original Music Composer" },
    ]);
    expect(details?.peoplePrincipalAt).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not refetch people again when a refreshed title has no principal crew", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const item = insertTraktItem({
      slug: "movie-no-principal-crew",
      mediaType: "movie",
      title: "No Principal Crew",
      status: "completed",
      externalId: "movie:52",
      detailsJson: serializeDetails(
        compactDetails({
          ...emptyDetails(),
          overview: "A short film.",
          overviewFetchedAt: "2026-12-20T00:00:00.000Z",
          peopleFetchedAt: "2026-12-20T00:00:00.000Z",
          crew: [{ name: "Sheila Waldron", role: "Script Supervisor" }],
        }),
      ),
      rawJson: JSON.stringify({
        item: { movie: { title: "No Principal Crew", ids: { trakt: 52, slug: "no-principal-crew" } } },
      }),
    });

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          cast: [],
          crew: { production: [{ person: { name: "Sheila Waldron" }, jobs: ["Script Supervisor"] }] },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await hydrateTraktItem(item.id);
    await hydrateTraktItem(item.id);

    const details = parseDetailsJson(
      getDb().select().from(schema.mediaItems).all().find((row) => row.id === item.id)?.detailsJson,
    );
    expect(details?.peoplePrincipalAt).toBeTruthy();
    expect(details?.crew).toEqual([{ name: "Sheila Waldron", role: "Script Supervisor" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
