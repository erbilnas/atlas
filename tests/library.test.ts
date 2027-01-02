import { readFileSync } from "node:fs";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { describe, expect, it } from "vitest";
import LibraryBrowser from "../src/components/LibraryBrowser.astro";
import {
  LIBRARY_PAGE_SIZE,
  libraryHref,
  pageWindow,
  paginateLibrary,
  parseLibraryQuery,
  type LibraryTab,
} from "../src/lib/library";
import { resolveLibraryRoute } from "../src/lib/library-route";
import { listLibrary, type LibraryCard } from "../src/lib/queries";
import { getDb, schema } from "../src/db";

const tabs: LibraryTab[] = [
  { id: "all", label: "All" },
  { id: "playing", label: "Playing", status: "playing" },
  { id: "completed", label: "Completed", status: "completed" },
  { id: "platinum", label: "100% / Platinum", platinum: true },
];

function card(overrides: Partial<LibraryCard> & Pick<LibraryCard, "id" | "title">): LibraryCard {
  return {
    slug: `item-${overrides.id}`,
    mediaType: "game",
    subtitle: null,
    releaseYear: 2020,
    status: "completed",
    rating: 80,
    playtimeMinutes: 60,
    completedAt: "2026-01-01",
    addedAt: "2025-01-01",
    coverImageId: null,
    platform: "PC",
    achievementPercent: null,
    platinum: false,
    earnedAwards: null,
    totalAwards: null,
    favorite: false,
    ...overrides,
  };
}

describe("library filter URLs", () => {
  it("parses status, search, sort, view, and page from the query string", () => {
    const query = parseLibraryQuery(
      new URLSearchParams("status=completed&q=zelda&sort=title&page=3&view=index"),
      tabs,
    );
    expect(query).toEqual({
      status: "completed",
      q: "zelda",
      sort: "title",
      view: "index",
      page: 3,
      platform: "all",
      rating: 0,
    });
  });

  it("maps a status alias onto the matching tab and ignores unknown values", () => {
    expect(parseLibraryQuery(new URLSearchParams("status=playing"), tabs).status).toBe("playing");
    expect(parseLibraryQuery(new URLSearchParams("status=nope&sort=nope&view=nope&page=0"), tabs)).toMatchObject({
      status: "all",
      sort: "title",
      view: "grid",
      page: 1,
    });
  });

  it("builds a shareable href that omits default filters", () => {
    const query = parseLibraryQuery(new URLSearchParams("status=completed&q=zelda&sort=title&page=3"), tabs);
    expect(libraryHref("/games", query)).toBe("/games?status=completed&q=zelda&page=3");
    expect(libraryHref("/games", query, { page: 1, q: "" })).toBe("/games?status=completed");
  });

  it("filters, sorts, and paginates while keeping tab counts on the full collection", () => {
    const items = Array.from({ length: 130 }, (_, index) =>
      card({
        id: index + 1,
        title: index === 6 ? "The Legend of Zelda" : `Game ${String(index + 1).padStart(3, "0")}`,
        status: index % 5 === 0 ? "playing" : "completed",
        rating: 50 + (index % 50),
        platinum: index % 9 === 0,
        achievementPercent: index % 9 === 0 ? 100 : 40,
      }),
    );
    const query = parseLibraryQuery(new URLSearchParams("sort=title&page=2"), tabs);
    const page = paginateLibrary(items, tabs, query);
    expect(page.collectionCount).toBe(130);
    expect(page.tabCounts.all).toBe(130);
    expect(page.tabCounts.playing).toBe(items.filter((item) => item.status === "playing").length);
    expect(page.tabCounts.completed).toBe(items.filter((item) => item.status === "completed").length);
    expect(page.filteredCount).toBe(130);
    expect(page.page).toBe(2);
    expect(page.items).toHaveLength(LIBRARY_PAGE_SIZE);
    expect(page.from).toBe(61);
    expect(page.to).toBe(120);
    expect(page.items[0]?.title.localeCompare(page.items[1]?.title ?? "")).toBeLessThanOrEqual(0);
  });

  it("clamps an out-of-range page and keeps search matching case-insensitive", () => {
    const items = [
      card({ id: 1, title: "The Legend of Zelda", status: "completed" }),
      card({ id: 2, title: "Hades", status: "playing" }),
    ];
    const query = parseLibraryQuery(new URLSearchParams("q=ZELDA&page=9"), tabs);
    const page = paginateLibrary(items, tabs, query);
    expect(page.filteredCount).toBe(1);
    expect(page.items[0]?.title).toBe("The Legend of Zelda");
    expect(page.page).toBe(1);
    expect(page.pageCount).toBe(1);
  });

  it("builds a compact page window with gaps", () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(5, 12)).toEqual([1, "gap", 3, 4, 5, 6, 7, "gap", 12]);
  });

  it("redirects a non-canonical library URL onto the cleaned query", () => {
    const db = getDb();
    const now = new Date().toISOString();
    db.insert(schema.mediaItems)
      .values({
        slug: "library-route-zelda",
        mediaType: "game",
        title: "Zelda Route",
        normalizedTitle: "zelda route",
        status: "completed",
        primarySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const route = resolveLibraryRoute(
      ["game"],
      tabs,
      new URL("http://localhost/games?status=completed&sort=title&page=1"),
      "/games",
    );
    expect(route).toEqual({ redirect: "/games?status=completed" });
  });

  it("keeps trailing and inner spaces in the query and canonical href", () => {
    const trailing = parseLibraryQuery(new URLSearchParams("q=zelda+"), tabs);
    expect(trailing.q).toBe("zelda ");
    expect(libraryHref("/games", trailing)).toBe("/games?q=zelda+");

    const inner = parseLibraryQuery(new URLSearchParams("q=legend+of"), tabs);
    expect(inner.q).toBe("legend of");
    expect(libraryHref("/games", inner)).toBe("/games?q=legend+of");
  });

  it("does not strip trailing or inner spaces during the canonical redirect", () => {
    const db = getDb();
    const now = new Date().toISOString();
    db.insert(schema.mediaItems)
      .values({
        slug: "library-route-space-zelda",
        mediaType: "game",
        title: "The Legend of Zelda",
        normalizedTitle: "the legend of zelda",
        status: "completed",
        primarySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const trailing = resolveLibraryRoute(
      ["game"],
      tabs,
      new URL("http://localhost/games?q=zelda+"),
      "/games",
      { platforms: true },
    );
    expect(trailing).not.toHaveProperty("redirect");
    if ("library" in trailing) expect(trailing.library.query.q).toBe("zelda ");

    const inner = resolveLibraryRoute(
      ["game"],
      tabs,
      new URL("http://localhost/games?q=legend+of"),
      "/games",
      { platforms: true },
    );
    expect(inner).not.toHaveProperty("redirect");
    if ("library" in inner) expect(inner.library.query.q).toBe("legend of");
  });

  it("matches titles after trimming the query and ignores unused platform or rating params", () => {
    const items = [card({ id: 1, title: "The Legend of Zelda", status: "completed" })];
    const spaced = paginateLibrary(items, tabs, parseLibraryQuery(new URLSearchParams("q=zelda+"), tabs));
    expect(spaced.filteredCount).toBe(1);

    expect(parseLibraryQuery(new URLSearchParams("platform=PC&rating=80"), tabs)).toMatchObject({
      platform: "all",
      rating: 0,
    });
    expect(
      parseLibraryQuery(new URLSearchParams("platform=PC&rating=80"), tabs, { platforms: true, rating: true }),
    ).toMatchObject({
      platform: "PC",
      rating: 80,
    });
  });

  it("drops an unknown platform so the canonical URL shows every title", () => {
    const items = [card({ id: 1, title: "Hades", platform: "PC" })];
    const page = paginateLibrary(items, tabs, parseLibraryQuery(new URLSearchParams("platform=Dreamcast"), tabs, { platforms: true }));
    expect(page.query.platform).toBe("all");
    expect(page.filteredCount).toBe(1);
    expect(libraryHref("/games", page.query)).toBe("/games");
  });

  it("uses the first non-empty source platform for a library card", () => {
    const db = getDb();
    const now = new Date().toISOString();
    const item = db
      .insert(schema.mediaItems)
      .values({
        slug: "library-platform-fallback",
        mediaType: "game",
        title: "Platform Fallback",
        normalizedTitle: "platform fallback",
        subtitle: "Steam Deck",
        status: "completed",
        primarySource: "hltb",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.sourceRecords)
      .values({
        mediaItemId: item.id,
        source: "hltb",
        externalId: "library-platform-fallback-hltb",
        platform: null,
        syncedAt: now,
      })
      .run();
    db.insert(schema.sourceRecords)
      .values({
        mediaItemId: item.id,
        source: "exophase",
        externalId: "library-platform-fallback-exo",
        platform: "PC",
        syncedAt: now,
      })
      .run();
    expect(listLibrary(["game"]).find((row) => row.slug === "library-platform-fallback")?.platform).toBe("PC");
  });

  it("redirects an unknown games platform onto the unfiltered library", () => {
    const route = resolveLibraryRoute(
      ["game"],
      tabs,
      new URL("http://localhost/games?platform=Dreamcast"),
      "/games",
      { platforms: true },
    );
    expect(route).toEqual({ redirect: "/games" });
  });

  it("strips platform from a movies URL that has no platform control", () => {
    const route = resolveLibraryRoute(
      ["movie"],
      [
        { id: "all", label: "All" },
        { id: "completed", label: "Watched", status: "completed" },
      ],
      new URL("http://localhost/movies?platform=PS5"),
      "/movies",
      { rating: true },
    );
    expect(route).toEqual({ redirect: "/movies" });
  });

  it("does not submit the library search while typing", async () => {
    const items = [card({ id: 1, slug: "zelda", title: "The Legend of Zelda" })];
    const library = paginateLibrary(items, tabs, parseLibraryQuery(new URLSearchParams(), tabs));
    const container = await AstroContainer.create();
    const html = await container.renderToString(LibraryBrowser, {
      props: {
        library,
        tabs,
        pathname: "/games",
        platforms: true,
        empty: "None",
      },
    });
    expect(html).toContain('type="submit"');
    expect(html).toContain(">Apply</button>");
    expect(html).toContain('method="get"');
    const source = readFileSync(new URL("../src/components/LibraryBrowser.astro", import.meta.url), "utf8");
    expect(source).toMatch(/addEventListener\("change"/);
    expect(source).not.toMatch(/addEventListener\("input"/);
    expect(source).not.toMatch(/setTimeout/);
    expect(source).not.toMatch(/requestSubmit\(\).*250|250.*requestSubmit/);
  });
});
