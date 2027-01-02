import { describe, expect, it } from "vitest";
import {
  LIBRARY_PAGE_SIZE,
  libraryHref,
  pageWindow,
  paginateLibrary,
  parseLibraryQuery,
  type LibraryTab,
} from "../src/lib/library";
import { resolveLibraryRoute } from "../src/lib/library-route";
import type { LibraryCard } from "../src/lib/queries";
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
});
