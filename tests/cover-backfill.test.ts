import { readFileSync } from "node:fs";
import path from "node:path";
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
  isGooglePlaceholderCoverBytes,
  isPlaceholderCoverBytes,
  lookupBookCover,
  nextCoverRetryAt,
  isGoogleBooksApiUrl,
  pickGoogleVolume,
  pickOpenLibraryDoc,
  resetCoverBackfillForTests,
  stripBookTitle,
  titlesLooselyMatch,
  titlesMatch,
  validateCoverCandidate,
} from "../src/lib/cover-backfill";
import { importGoodreadsCsv } from "../src/lib/connectors/goodreads";
import {
  resetCoverBackfillJobForTests,
  startCoverBackfillJob,
  waitForCoverBackfillJob,
} from "../src/lib/cover-backfill-job";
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

function parsedUrl(input: RequestInfo | URL): URL | null {
  try {
    return new URL(String(input));
  } catch {
    return null;
  }
}

function hostIs(input: RequestInfo | URL, hostname: string): boolean {
  return parsedUrl(input)?.hostname === hostname;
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
    expect(titlesMatch("Foundation", "Foundation and Empire")).toBe(false);
    expect(titlesMatch("Foundation 1", "Foundation 2")).toBe(false);
    expect(titlesMatch("Foundation 1", "Foundation 1")).toBe(true);
    expect(titlesLooselyMatch("The Hobbit", "The Hobbit: There and Back Again")).toBe(true);
    expect(titlesLooselyMatch("The Hobbit: There and Back Again", "The Hobbit")).toBe(true);
    expect(titlesLooselyMatch("Foundation", "Foundation and Empire")).toBe(false);
    expect(titlesLooselyMatch("Harry Potter", "Harry Potter and the Chamber of Secrets")).toBe(false);
    expect(titlesLooselyMatch("Foundation 1", "Foundation 2: Second Foundation")).toBe(false);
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
        { title: "Foundation", author: "Isaac Asimov", isbn: null, isbn13: null },
        [
          { title: "Foundation and Empire", author_name: ["Isaac Asimov"], cover_i: 2 },
          { title: "Foundation", author_name: ["Isaac Asimov"], cover_i: 1 },
        ],
      ),
    ).toEqual({ coverId: 1, isbn: null });
    expect(
      pickOpenLibraryDoc(
        { title: "Foundation", author: "Isaac Asimov", isbn: null, isbn13: null },
        [{ title: "Foundation and Empire", author_name: ["Isaac Asimov"], cover_i: 2 }],
      ),
    ).toBeNull();
    expect(
      pickOpenLibraryDoc(
        { title: "The Hobbit", author: "J.R.R. Tolkien", isbn: null, isbn13: null },
        [{ title: "The Hobbit: There and Back Again", author_name: ["J.R.R. Tolkien"], cover_i: 7 }],
      ),
    ).toEqual({ coverId: 7, isbn: null });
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
    expect(google[0]?.url).toContain("zoom=1");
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
    await expect(validateCoverCandidate("https://covers.example/ok.jpg", fetchImpl as unknown as typeof fetch, 0)).resolves.toMatchObject({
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

  it("rejects the Google Books 575x750 image-not-available placeholder", async () => {
    const placeholder = readFileSync(path.join("tests/fixtures/google-image-not-available.png"));
    expect(isGooglePlaceholderCoverBytes(placeholder, 575, 750)).toBe(true);
    const fetchImpl = vi.fn(async () => imageResponse(placeholder, "image/png"));
    await expect(
      validateCoverCandidate("https://books.google.com/books/content?id=missing&zoom=0", fetchImpl as unknown as typeof fetch, 0),
    ).resolves.toMatchObject({ ok: false, reason: "placeholder-bytes" });
  });

  it("aborts an oversized chunked download before the full body is buffered", async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
        if (pulls >= 20) controller.close();
      },
    });
    const fetchImpl = vi.fn(async () => new Response(stream, { status: 200, headers: { "content-type": "image/jpeg" } }));
    await expect(
      validateCoverCandidate("https://covers.example/huge.jpg", fetchImpl as unknown as typeof fetch, 0),
    ).resolves.toEqual({ ok: false, reason: "fetch-failed" });
    expect(pulls).toBeLessThan(20);
    expect(pulls).toBeGreaterThan(10);
  });

  it("requires HTTPS on cover redirects", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: "ftp://covers.example/x.jpg" } }));
    await expect(
      validateCoverCandidate("https://covers.example/start.jpg", fetchImpl as unknown as typeof fetch, 0),
    ).resolves.toEqual({ ok: false, reason: "fetch-failed" });
  });
});

describe("cover lookup and backfill", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env.ATLAS_SKIP_IMAGE_FETCH = "1";
    resetCoverBackfillForTests();
    resetCoverBackfillJobForTests();
  });

  it("does not treat an Open Library query containing googleapis.com as Google backoff", async () => {
    expect(isGoogleBooksApiUrl("https://openlibrary.org/search.json?title=googleapis.com")).toBe(false);
    expect(isGoogleBooksApiUrl("https://www.googleapis.com/books/v1/volumes?q=isbn:1")).toBe(true);

    const google429 = vi.fn(async (input: RequestInfo | URL) => {
      if (hostIs(input, "www.googleapis.com")) return jsonResponse({ error: "quota" }, 429);
      return new Response(null, { status: 404 });
    });
    await lookupBookCover(
      { title: "Quota Book", author: "A Writer", isbn: "9780000000002", isbn13: "9780000000002" },
      google429 as unknown as typeof fetch,
      0,
    );

    const seen: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      seen.push(String(input));
      const parsed = parsedUrl(input);
      if (parsed?.hostname === "openlibrary.org" && parsed.pathname === "/search.json") {
        return jsonResponse({ docs: [] });
      }
      if (parsed?.hostname === "www.googleapis.com") return jsonResponse({ error: "quota" }, 429);
      return new Response(null, { status: 404 });
    });
    const outcome = await lookupBookCover(
      { title: "Notes on googleapis.com", author: "A Writer", isbn: null, isbn13: null },
      fetchImpl as unknown as typeof fetch,
      0,
    );
    expect(seen.some((url) => parsedUrl(url)?.hostname === "openlibrary.org")).toBe(true);
    expect(outcome.kind).not.toBe("found");
  });

  it("falls back from a missing ISBN cover to a title and author match", async () => {
    const cover = await jpeg(200, 300);
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const parsed = parsedUrl(input);
      if (parsed?.hostname === "covers.openlibrary.org" && parsed.pathname.includes("/b/isbn/9780000000002")) {
        return new Response(null, { status: 404 });
      }
      if (parsed?.hostname === "www.googleapis.com" && parsed.pathname.startsWith("/books/")) {
        return jsonResponse({ items: [] });
      }
      if (parsed?.hostname === "openlibrary.org" && parsed.pathname === "/search.json") {
        return jsonResponse({
          docs: [{ title: "The Left Hand of Darkness", author_name: ["Ursula K. Le Guin"], cover_i: 99 }],
        });
      }
      if (parsed?.hostname === "covers.openlibrary.org" && parsed.pathname.includes("/b/id/99-L.jpg")) {
        return imageResponse(cover);
      }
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
      const parsed = parsedUrl(input);
      if (parsed?.hostname === "openlibrary.org" && parsed.pathname === "/search.json") {
        return jsonResponse({
          docs: [{ title: "Nutuk", author_name: ["Mustafa Kemal"], cover_i: 77 }],
        });
      }
      if (parsed?.hostname === "www.googleapis.com" && parsed.pathname.startsWith("/books/")) {
        return jsonResponse({ items: [] });
      }
      if (parsed?.hostname === "covers.openlibrary.org") return imageResponse(cover);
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
      if (hostIs(input, "openlibrary.org") || hostIs(input, "www.googleapis.com")) {
        return jsonResponse({ docs: [], items: [] });
      }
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
    expect(nextCoverRetryAt(1, true, Date.parse("2027-01-02T00:00:00.000Z"))).toBe("2027-01-02T06:00:00.000Z");
    expect(nextCoverRetryAt(3, true, Date.parse("2027-01-02T00:00:00.000Z"))).toBe("2027-01-03T00:00:00.000Z");
  });

  it("starts a background backfill job and rejects a concurrent run", async () => {
    const first = startCoverBackfillJob({ force: true, gapMs: 0 });
    const second = startCoverBackfillJob({ force: true, gapMs: 0 });
    expect(first.started).toBe(true);
    expect(second.started).toBe(false);
    const finished = await waitForCoverBackfillJob();
    expect(finished.running).toBe(false);
    expect(finished.found).toBe(0);
  });

  it("queues a follow-up cover backfill when an import finishes during a running job", async () => {
    process.env.ATLAS_SKIP_IMAGE_FETCH = "0";
    await upsertMediaFromSource({
      mediaType: "book",
      title: "Already Missing Book",
      subtitle: "Author",
      status: "backlog",
      primarySource: "goodreads",
      source: "goodreads",
      externalId: "cover-queue-existing",
    });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let lookups = 0;
    startCoverBackfillJob({
      force: true,
      gapMs: 0,
      fetchImpl: (async () => {
        lookups += 1;
        await held;
        return new Response(null, { status: 404 });
      }) as typeof fetch,
    });
    await vi.waitFor(() => {
      expect(lookups).toBeGreaterThan(0);
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ docs: [], items: [] })),
    );
    const imported = await importGoodreadsCsv(
      'Book Id,Title,Author,ISBN,ISBN13,Exclusive Shelf\n99901,Queued Import Book,Queue Author,,="",to-read\n',
    );
    expect(imported.message).toContain("Cover backfill queued.");
    expect(imported.message).not.toContain("Cover backfill started.");
    release();
    await waitForCoverBackfillJob();
    const queuedBook = getDb()
      .select()
      .from(schema.mediaItems)
      .where(eq(schema.mediaItems.title, "Queued Import Book"))
      .get();
    const attempt = getDb()
      .select()
      .from(schema.coverBackfillAttempts)
      .where(eq(schema.coverBackfillAttempts.mediaItemId, queuedBook!.id))
      .get();
    expect(attempt?.lastAttemptAt).toBeTruthy();
  });

  it("records Google 429 deferrals and gives later books a turn on the next run", async () => {
    process.env.ATLAS_SKIP_IMAGE_FETCH = "0";
    const headId = await upsertMediaFromSource({
      mediaType: "book",
      title: "Deferred Head Book",
      subtitle: "Author A",
      status: "backlog",
      primarySource: "goodreads",
      source: "goodreads",
      externalId: "cover-defer-head",
    });
    const tailId = await upsertMediaFromSource({
      mediaType: "book",
      title: "Deferred Tail Book",
      subtitle: "Author B",
      status: "backlog",
      primarySource: "goodreads",
      source: "goodreads",
      externalId: "cover-defer-tail",
    });

    const seenTitles: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const parsed = parsedUrl(input);
      if (parsed?.hostname === "openlibrary.org") {
        seenTitles.push(parsed.searchParams.get("title") ?? "");
        return jsonResponse({ docs: [] });
      }
      if (parsed?.hostname === "www.googleapis.com") return jsonResponse({ error: "quota" }, 429);
      return new Response(null, { status: 404 });
    });
    const first = await backfillBookCovers({
      force: true,
      limit: 1,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      gapMs: 0,
    });
    expect(first.processed).toBe(1);
    expect(seenTitles[0]).toBe("Deferred Head Book");
    const headAttempt = getDb()
      .select()
      .from(schema.coverBackfillAttempts)
      .where(eq(schema.coverBackfillAttempts.mediaItemId, headId))
      .get();
    expect(headAttempt?.lastAttemptAt).toBeTruthy();
    expect(headAttempt?.attempts).toBe(0);
    expect(headAttempt?.lastResult).toBe("google-429");
    expect(headAttempt?.nextRetryAt).toBeTruthy();

    seenTitles.length = 0;
    resetCoverBackfillForTests();
    const second = await backfillBookCovers({
      force: true,
      limit: 1,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      gapMs: 0,
    });
    expect(second.processed).toBe(1);
    expect(seenTitles[0]).toBe("Deferred Tail Book");
    const tailAttempt = getDb()
      .select()
      .from(schema.coverBackfillAttempts)
      .where(eq(schema.coverBackfillAttempts.mediaItemId, tailId))
      .get();
    expect(tailAttempt?.lastAttemptAt).toBeTruthy();
    expect(tailAttempt?.attempts).toBe(0);
  });

  it("leaves an existing ready cover unchanged", async () => {
    process.env.ATLAS_SKIP_IMAGE_FETCH = "0";
    const cover = await jpeg(160, 240);
    const fetchImpl = vi.fn(async () => imageResponse(cover));
    vi.stubGlobal("fetch", fetchImpl);
    const mediaItemId = await upsertMediaFromSource({
      mediaType: "book",
      title: "Already Covered",
      subtitle: "Author",
      status: "completed",
      primarySource: "goodreads",
      source: "goodreads",
      externalId: "cover-existing",
      coverUrl: "https://covers.example/existing.jpg",
    });
    const before = getDb().select().from(schema.mediaItems).where(eq(schema.mediaItems.id, mediaItemId)).get();
    expect(before?.coverImageId).toBeTruthy();
    await backfillBookCovers({ force: true, fetchImpl: fetchImpl as unknown as typeof fetch, gapMs: 0 });
    const after = getDb().select().from(schema.mediaItems).where(eq(schema.mediaItems.id, mediaItemId)).get();
    expect(after?.coverImageId).toBe(before?.coverImageId);
  });
});
