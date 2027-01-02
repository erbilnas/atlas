import { parseCsv, unwrapGoodreadsValue } from "../csv";
import { COVER_BACKFILL_RUN_LIMIT } from "../cover-backfill";
import { compactDetails, emptyDetails, serializeDetails } from "../details";
import { clampRating, parseDate } from "../normalize";
import { upsertMediaFromSource } from "../store";
import { omitPrivateNotes, plainText } from "../text";
import type { MediaStatus } from "../../db/schema";

export type ParsedGoodreadsBook = {
  externalId: string;
  title: string;
  author: string;
  isbn13: string | null;
  rating: number | null;
  ratingRaw: string | null;
  pages: number | null;
  releaseYear: number | null;
  dateRead: string | null;
  dateAdded: string | null;
  status: MediaStatus;
  review: string | null;
  publisher: string | null;
  binding: string | null;
  isbn: string | null;
  yearPublished: number | null;
  originalYear: number | null;
  bookshelves: string | null;
  readCount: number | null;
  ownedCopies: number | null;
  raw: Record<string, string>;
};

export function mapGoodreadsShelf(shelf: string): MediaStatus {
  switch (shelf) {
    case "read":
      return "completed";
    case "currently-reading":
      return "reading";
    case "to-read":
      return "backlog";
    case "did-not-finish":
      return "retired";
    default: {
      const exhaustive: string = shelf;
      void exhaustive;
      return "backlog";
    }
  }
}

export function parseGoodreadsCsv(text: string): ParsedGoodreadsBook[] {
  return parseCsv(text)
    .filter((row) => row["Book Id"] && row.Title)
    .map((row) => {
      const safe = omitPrivateNotes(row);
      const ratingValue = Number(safe["My Rating"] ?? "0");
      const isbn13 = unwrapGoodreadsValue(safe.ISBN13) || unwrapGoodreadsValue(safe.ISBN) || null;
      const year = Number(safe["Original Publication Year"] || safe["Year Published"] || "");
      const yearPublished = Number(safe["Year Published"] || "");
      const originalYear = Number(safe["Original Publication Year"] || "");
      return {
        externalId: safe["Book Id"] ?? "",
        title: safe.Title ?? "",
        author: [safe.Author, safe["Additional Authors"]].filter(Boolean).join(", "),
        isbn13,
        rating: ratingValue > 0 ? clampRating(ratingValue * 20) : null,
        ratingRaw: ratingValue > 0 ? String(ratingValue) : null,
        pages: Number(safe["Number of Pages"] || "") || null,
        releaseYear: Number.isFinite(year) && year > 0 ? year : null,
        dateRead: parseDate((safe["Date Read"] ?? "").replaceAll("/", "-")),
        dateAdded: parseDate((safe["Date Added"] ?? "").replaceAll("/", "-")),
        status: mapGoodreadsShelf(safe["Exclusive Shelf"] ?? "to-read"),
        review: plainText(safe["My Review"]),
        publisher: plainText(safe.Publisher),
        binding: plainText(safe.Binding),
        isbn: isbn13,
        yearPublished: Number.isFinite(yearPublished) && yearPublished > 0 ? yearPublished : null,
        originalYear: Number.isFinite(originalYear) && originalYear > 0 ? originalYear : null,
        bookshelves: plainText([safe.Bookshelves, safe["Exclusive Shelf"]].filter(Boolean).join(" · ")),
        readCount: Number(safe["Read Count"] || "") || null,
        ownedCopies: Number(safe["Owned Copies"] || "") || null,
        raw: safe,
      };
    });
}

export function goodreadsCoverUrl(isbn13: string | null): string | null {
  if (!isbn13) return null;
  return `https://covers.openlibrary.org/b/isbn/${isbn13}-L.jpg?default=false`;
}

export async function importGoodreadsCsv(
  text: string,
): Promise<{ processed: number; upserted: number; message?: string }> {
  const books = parseGoodreadsCsv(text);
  let upserted = 0;
  for (const book of books) {
    await upsertMediaFromSource({
      mediaType: "book",
      title: book.title,
      subtitle: book.author,
      releaseYear: book.releaseYear,
      status: book.status,
      rating: book.rating,
      playtimeMinutes: null,
      startedAt: book.status === "reading" ? book.dateAdded : null,
      completedAt: book.dateRead,
      addedAt: book.dateAdded,
      primarySource: "goodreads",
      source: "goodreads",
      externalId: book.externalId,
      externalUrl: `https://www.goodreads.com/book/show/${book.externalId}`,
      ratingRaw: book.ratingRaw,
      rawJson: { ...book.raw, review: book.review, pages: book.pages },
      detailsJson: serializeDetails(
        compactDetails({
          ...emptyDetails(),
          authors: book.author || null,
          isbn: book.isbn,
          publisher: book.publisher,
          binding: book.binding,
          pages: book.pages,
          yearPublished: book.yearPublished,
          originalYear: book.originalYear,
          dateRead: book.dateRead,
          dateAdded: book.dateAdded,
          bookshelves: book.bookshelves,
          review: book.review,
          readCount: book.readCount,
          ownedCopies: book.ownedCopies,
          userRating: book.ratingRaw ? Number(book.ratingRaw) : null,
        }),
      ),
      coverUrl: goodreadsCoverUrl(book.isbn13),
    });
    upserted += 1;
  }
  let backfillNote = "Cover backfill started.";
  try {
    const { startCoverBackfillJob } = await import("../cover-backfill-job");
    const job = startCoverBackfillJob({ limit: COVER_BACKFILL_RUN_LIMIT }, true);
    if (job.queued) backfillNote = "Cover backfill queued.";
    else if (!job.started) backfillNote = "Cover backfill already running.";
  } catch (error) {
    backfillNote = "Cover backfill failed to start.";
    console.error("Cover backfill failed to start", error instanceof Error ? error.message : "unknown error");
  }
  return {
    processed: books.length,
    upserted,
    message: `Imported ${upserted} books. ${backfillNote}`,
  };
}
