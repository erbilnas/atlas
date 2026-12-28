import { describe, expect, it } from "vitest";
import { getDb, schema } from "../src/db";
import { searchPublicItems } from "../src/lib/queries";
import { normalizeTitle } from "../src/lib/normalize";
import {
  SEARCH_HIT_KEYS,
  SEARCH_RESULT_LIMIT,
  foldSearchTitle,
  publicSearchPayload,
  sanitizeSearchQuery,
  searchCatalog,
  titleMatchesQuery,
  type SearchCandidate,
} from "../src/lib/search";

const catalog: SearchCandidate[] = [
  { slug: "pokemon-red", title: "Pokémon Red", mediaType: "game", releaseYear: 1996, coverImageId: 4 },
  { slug: "dune", title: "Dune", mediaType: "book", releaseYear: 1965, coverImageId: null },
  { slug: "hidden-dune", title: "Dune Messiah", mediaType: "book", releaseYear: 1969, coverImageId: null, hidden: true },
  { slug: "amelie", title: "Amélie", mediaType: "movie", releaseYear: 2001, coverImageId: 9 },
  { slug: "severance", title: "Severance", mediaType: "show", releaseYear: 2022, coverImageId: null },
  { slug: "wingspan", title: "Wingspan", mediaType: "boardgame", releaseYear: 2019, coverImageId: null },
  { slug: "hamlet", title: "Hamlet", mediaType: "theater", releaseYear: null, coverImageId: null },
];

describe("search matching", () => {
  it("matches titles without regard to case or accents", () => {
    expect(titleMatchesQuery("Pokémon Red", "pokemon")).toBe(true);
    expect(titleMatchesQuery("Amélie", "AMELIE")).toBe(true);
    expect(titleMatchesQuery("Dune", "dune")).toBe(true);
    expect(titleMatchesQuery("Dune", "hyperion")).toBe(false);
  });

  it("folds Turkish dotless i for search without changing title matching", () => {
    expect(normalizeTitle("Kış")).not.toBe("kis");
    expect(foldSearchTitle("Kış")).toBe("kis");
    expect(foldSearchTitle("İstanbul")).toBe("istanbul");
    expect(titleMatchesQuery("Kış", "kis")).toBe(true);
    expect(titleMatchesQuery("İstanbul", "istanbul")).toBe(true);
    expect(
      searchCatalog(
        [{ slug: "kis", title: "Kış", mediaType: "book", releaseYear: 2002, coverImageId: null }],
        "kis",
      ).map((hit) => hit.slug),
    ).toEqual(["kis"]);
  });

  it("requires every query token to appear in the title", () => {
    expect(titleMatchesQuery("The Legend of Zelda Breath of the Wild", "zelda wild")).toBe(true);
    expect(titleMatchesQuery("The Legend of Zelda Breath of the Wild", "zelda kart")).toBe(false);
  });

  it("returns only public fields and stays within the result bound", () => {
    const hits = searchCatalog(
      [
        ...catalog,
        ...Array.from({ length: 12 }, (_, index) => ({
          slug: `extra-${index}`,
          title: `Pokemon Extra ${index}`,
          mediaType: "game" as const,
          releaseYear: 2000 + index,
          coverImageId: null,
        })),
      ],
      "pokemon",
    );
    expect(hits.length).toBe(SEARCH_RESULT_LIMIT);
    expect(hits[0]?.title).toBe("Pokémon Red");
    for (const hit of hits) {
      expect(Object.keys(hit).sort()).toEqual([...SEARCH_HIT_KEYS].sort());
      expect(hit).not.toHaveProperty("notes");
      expect(hit.collection).toBe("Games");
    }
  });

  it("skips hidden items and empty queries", () => {
    expect(searchCatalog(catalog, "   ")).toEqual([]);
    expect(searchCatalog(catalog, "dune").map((hit) => hit.slug)).toEqual(["dune"]);
    expect(searchCatalog(catalog, "amelie")[0]).toMatchObject({
      slug: "amelie",
      collection: "Movies",
      year: 2001,
      coverUrl: "/api/images/9?w=200",
    });
  });

  it("labels TV shows and board games in search hits", () => {
    expect(searchCatalog(catalog, "severance")[0]?.collection).toBe("TV shows");
    expect(searchCatalog(catalog, "wingspan")[0]?.collection).toBe("Board games");
  });

  it("caps and trims the public query string", () => {
    expect(sanitizeSearchQuery("  dune  ")).toBe("dune");
    expect(sanitizeSearchQuery("x".repeat(120)).length).toBe(80);
  });

  it("strips unexpected fields from the public payload", () => {
    const payload = publicSearchPayload([
      {
        slug: "dune",
        title: "Dune",
        collection: "Books",
        year: 1965,
        coverUrl: "/api/images/placeholder",
      },
    ]);
    expect(payload.results[0]).toEqual({
      slug: "dune",
      title: "Dune",
      collection: "Books",
      year: 1965,
      coverUrl: "/api/images/placeholder",
    });
  });
});

describe("public search query", () => {
  it("never returns hidden items or private notes", () => {
    const db = getDb();
    const now = new Date().toISOString();
    const visible = db
      .insert(schema.mediaItems)
      .values({
        slug: "search-visible-pokemon",
        mediaType: "game",
        title: "Pokémon Snap",
        normalizedTitle: "pokemon snap",
        releaseYear: 1999,
        status: "completed",
        primarySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    const hidden = db
      .insert(schema.mediaItems)
      .values({
        slug: "search-hidden-pokemon",
        mediaType: "game",
        title: "Pokémon Hidden",
        normalizedTitle: "pokemon hidden",
        status: "backlog",
        primarySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.userExtensions)
      .values({
        mediaItemId: hidden.id,
        customNotes: "secret shelf note",
        isHidden: true,
        isFavorite: false,
        updatedAt: now,
      })
      .run();
    db.insert(schema.userExtensions)
      .values({
        mediaItemId: visible.id,
        customNotes: "do not publish this note",
        isHidden: false,
        isFavorite: false,
        updatedAt: now,
      })
      .run();

    const payload = searchPublicItems("pokemon");
    const encoded = JSON.stringify(payload);
    expect(payload.results.some((hit) => hit.slug === "search-visible-pokemon")).toBe(true);
    expect(payload.results.some((hit) => hit.slug === "search-hidden-pokemon")).toBe(false);
    expect(encoded).not.toContain("secret shelf note");
    expect(encoded).not.toContain("do not publish this note");
    expect(encoded).not.toContain("customNotes");
    for (const hit of payload.results) {
      expect(Object.keys(hit).sort()).toEqual([...SEARCH_HIT_KEYS].sort());
    }
  });
});
