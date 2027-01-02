import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { eq } from "drizzle-orm";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "8.8.8.8", family: 4 }]),
}));

import {
  authorsMatch,
  backfillBookCovers,
  enlargeGoogleCoverUrl,
  isPlaceholderCoverBytes,
  lookupBookCover,
  nextCoverRetryAt,
  pickGoogleVolume,
  pickOpenLibraryDoc,
  resetCoverBackfillForTests,
  stripBookTitle,
  titlesMatch,
  validateCoverCandidate,
} from "../src/lib/cover-backfill";
import { getDb, schema } from "../src/db";
import { upsertMediaFromSource } from "../src/lib/store";

async function jpeg(width: number, height: number, color = { r: 180, g: 40, b: 30 }): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: color },
  })
    .jpeg()
    .toBuffer();
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function imageResponse(bytes: Buffer, contentType = "image/jpeg", status = 200): Response {
  return new Response(new Uint8Array(bytes), {
    status,
    headers: { "content-type": contentType },
  });
}

describe("book cover matching", () => {
  it("strips series suffixes and matches Turkish titles after normalization", () => {
    expect(stripBookTitle("Afacanlar Çetesi")).toBe("Afacanlar Çetesi");
    expect(stripBookTitle("Harry Potter and the Chamber of Secrets (Harry Potter, #2)")).toBe(
      "Harry Potter and the Chamber of Secrets",
    );
    expect(titlesMatch("Afacanlar Çetesi", "Afacanlar Cetesi")).toBe(true);
    expect(titlesMatch("Şeker Portakalı (Zeze, #1)", "Seker Portakali")).toBe(true);
    expect(titlesMatch("Dune", "Dune Messiah")).toBe(false);
    expect(authorsMatch("İpek Ongun", ["Ipek Ongun"])).toBe(true);
    expect(authorsMatch("Arthur C. Clarke", ["Isaac Asimov"])).toBe(false);
  });

  it("picks Open Library and Google hits only when title and author agree", () => {
    const book = { title: "Puslu Kıtalar Atlası", author: "İhsan Oktay Anar", isbn: null, isbn13: null };
    expect(
      pickOpenLibraryDoc(book, [
        { title: "Puslu Kitalar Atlasi", author_name: ["Ihsan Oktay Anar"], cover_i: 42, isbn: ["9789754704447"] },
      ]),
    ).toEqual({ coverId: 42, isbn: "9789754704447" });
    expect(
      pickOpenLibraryDoc(book, [{ title: "Puslu Kitalar Atlasi", author_name: ["Someone Else"], cover_i: 42 }]),
    ).toBeNull();
    expect(
      pickOpenLibraryDoc(
        { title: "Don Quixote", author: "Miguel de Cervantes Saavedra", isbn: null, isbn13: null },
        [
          { title: "Don Quijote de la Mancha", author_name: ["Miguel de Cervantes Saavedra"], cover_i: 1 },
          { title: "Don Quixote", author_name: ["Miguel de Cervantes Saavedra"], cover_i: 99 },
        ],
      ),
    ).toEqual({ coverId: 99, isbn: null });

    const google = pickGoogleVolume(book, [
      {
        volumeInfo: {
          title: "Puslu Kitalar Atlasi",
          authors: ["Ihsan Oktay Anar"],
          imageLinks: { thumbnail: "http://books.google.com/books/content?id=abc&zoom=1&edge=curl" },
        },
      },
    ]);
    expect(google[0]?.url).toContain("https://");
    expect(google[0]?.url).toContain("zoom=0");
    expect(enlargeGoogleCoverUrl("http://books.google.com/x?zoom=1&edge=curl")).not.toContain("edge=curl");
  });
});

describe("cover candidate validation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetCoverBackfillForTests();
  });

  it("accepts a real JPEG with an image content type", async () => {
    const bytes = await jpeg(120, 180);
    const fetchImpl = vi.fn(async () => imageResponse(bytes));
    await expect(validateCoverCandidate("https://covers.example/ok.jpg", fetchImpl as unknown as typeof fetch, 0)).resolves.toEqual({
      ok: true,
      url: "https://covers.example/ok.jpg",
    });
  });

  it("rejects non-image responses, tiny images, and known placeholders", async () => {
    const html = vi.fn(async () => new Response("<html>nope</html>", { status: 200, headers: { "content-type": "text/html" } }));
    await expect(validateCoverCandidate("https://covers.example/page", html as unknown as typeof fetch, 0)).resolves.toEqual({
      ok: false,
      reason: "content-type",
    });

    const tiny = await jpeg(20, 20);
    const tinyFetch = vi.fn(async () => imageResponse(tiny));
    await expect(validateCoverCandidate("https://covers.example/tiny.jpg", tinyFetch as unknown as typeof fetch, 0)).resolves.toEqual({
      ok: false,
      reason: "dimensions",
    });

    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
    expect(isPlaceholderCoverBytes(gif, 1, 1)).toBe(true);
    const placeholderFetch = vi.fn(async () => imageResponse(gif, "image/gif"));
    await expect(
      validateCoverCandidate("https://covers.openlibrary.org/b/isbn/000-L.jpg", placeholderFetch as unknown as typeof fetch, 0),
    ).resolves.toMatchObject({ ok: false });

    await expect(
      validateCoverCandidate("https://s.gr-assets.com/assets/nophoto/book/111x148.png", vi.fn() as unknown as typeof fetch, 0),
    ).resolves.toEqual({ ok: false, reason: "placeholder-url" });
  });
});

describe("cover lookup and backfill", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env.ATLAS_SKIP_IMAGE_FETCH = "1";
    resetCoverBackfillForTests();
  });

  it("falls back from a missing ISBN cover to a title and author match", async () => {
    const cover = await jpeg(200, 300);
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("covers.openlibrary.org/b/isbn/9780000000002")) return new Response(null, { status: 404 });
      if (url.includes("googleapis.com/books")) return jsonResponse({ items: [] });
      if (url.includes("openlibrary.org/search.json")) {
        return jsonResponse({
          docs: [{ title: "The Left Hand of Darkness", author_name: ["Ursula K. Le Guin"], cover_i: 99 }],
        });
      }
      if (url.includes("covers.openlibrary.org/b/id/99-L.jpg")) return imageResponse(cover);
      return new Response(null, { status: 404 });
    });

    const outcome = await lookupBookCover(
      {
        title: "The Left Hand of Darkness",
        author: "Ursula K. Le Guin",
        isbn: "9780000000002",
        isbn13: "9780000000002",
      },
      fetchImpl as unknown as typeof fetch,
      0,
    );
    expect(outcome).toMatchObject({ kind: "found", source: "openlibrary" });
  });

  it("stores a validated cover and skips a book still inside retry backoff", async () => {
    process.env.ATLAS_SKIP_IMAGE_FETCH = "0";
    const cover = await jpeg(180, 260);
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("openlibrary.org/search.json")) {
        return jsonResponse({
          docs: [{ title: "Nutuk", author_name: ["Mustafa Kemal"], cover_i: 77 }],
        });
      }
      if (url.includes("googleapis.com/books")) return jsonResponse({ items: [] });
      if (url.includes("covers.openlibrary.org")) return imageResponse(cover);
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchImpl);

    const mediaItemId = await upsertMediaFromSource({
      mediaType: "book",
      title: "Nutuk",
      subtitle: "Mustafa Kemal",
      status: "completed",
      primarySource: "goodreads",
      source: "goodreads",
      externalId: "cover-backfill-nutuk",
      detailsJson: JSON.stringify({ authors: "Mustafa Kemal", isbn: null }),
    });

    const first = await backfillBookCovers({ force: true, fetchImpl: fetchImpl as unknown as typeof fetch, gapMs: 0 });
    expect(first.found).toBeGreaterThanOrEqual(1);
    const stored = getDb().select().from(schema.mediaItems).where(eq(schema.mediaItems.id, mediaItemId)).get();
    expect(stored?.coverImageId).toBeTruthy();

    const missingId = await upsertMediaFromSource({
      mediaType: "book",
      title: "Unknown Turkish Pamphlet",
      subtitle: "No One",
      status: "backlog",
      primarySource: "goodreads",
      source: "goodreads",
      externalId: "cover-backfill-missing",
    });
    const missFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("search.json") || url.includes("googleapis.com")) return jsonResponse({ docs: [], items: [] });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", missFetch);
    const missed = await backfillBookCovers({ force: true, fetchImpl: missFetch as unknown as typeof fetch, gapMs: 0 });
    expect(missed.stillMissing).toBeGreaterThanOrEqual(1);
    const attempt = getDb()
      .select()
      .from(schema.coverBackfillAttempts)
      .where(eq(schema.coverBackfillAttempts.mediaItemId, missingId))
      .get();
    expect(attempt?.lastResult).toBe("missing");
    expect(attempt?.nextRetryAt).toBeTruthy();

    const skipped = await backfillBookCovers({ fetchImpl: missFetch as unknown as typeof fetch, gapMs: 0, now: Date.now() });
    expect(skipped.skippedBackoff).toBeGreaterThanOrEqual(1);
    expect(nextCoverRetryAt(1, false, Date.parse("2027-01-02T00:00:00.000Z"))).toBe("2027-01-03T00:00:00.000Z");
  });
});
