import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "../src/db";
import { compactDetails, emptyDetails, parseDetailsJson, serializeDetails } from "../src/lib/details";
import { hydrateTraktItem, resetTraktHydrationForTests } from "../src/lib/trakt-hydrate";

describe("Trakt lazy hydration", () => {
  afterEach(() => {
    resetTraktHydrationForTests();
    vi.unstubAllGlobals();
    delete process.env.TRAKT_CLIENT_ID;
  });

  it("remembers a permanent 404 and still leaves the item readable", async () => {
    process.env.TRAKT_CLIENT_ID = "test-client";
    const db = getDb();
    const now = new Date().toISOString();
    const item = db
      .insert(schema.mediaItems)
      .values({
        slug: "movie-missing-people",
        mediaType: "movie",
        title: "Missing People",
        normalizedTitle: "missing people",
        status: "completed",
        primarySource: "trakt",
        detailsJson: serializeDetails(compactDetails({ ...emptyDetails(), overview: "Still here." })),
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.sourceRecords)
      .values({
        mediaItemId: item.id,
        source: "trakt",
        externalId: "movie:404",
        rawJson: JSON.stringify({ item: { movie: { ids: { trakt: 404, slug: "missing-people" } } } }),
        syncedAt: now,
      })
      .run();

    const fetchMock = vi.fn(async () => new Response("missing", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    await hydrateTraktItem(item.id);
    await hydrateTraktItem(item.id);

    const stored = db.select().from(schema.mediaItems).all().find((row) => row.id === item.id);
    const details = parseDetailsJson(stored?.detailsJson);
    expect(details?.overview).toBe("Still here.");
    expect(details?.peopleMissing).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
