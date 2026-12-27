import { parseCsv, unwrapGoodreadsValue } from "../csv";
import { clampRating, parseDate } from "../normalize";
import { upsertMediaFromSource } from "../store";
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
      const ratingValue = Number(row["My Rating"] ?? "0");
      const isbn13 = unwrapGoodreadsValue(row.ISBN13) || unwrapGoodreadsValue(row.ISBN) || null;
      const year = Number(row["Original Publication Year"] || row["Year Published"] || "");
      return {
        externalId: row["Book Id"] ?? "",
        title: row.Title ?? "",
        author: [row.Author, row["Additional Authors"]].filter(Boolean).join(", "),
        isbn13,
        rating: ratingValue > 0 ? clampRating(ratingValue * 20) : null,
        ratingRaw: ratingValue > 0 ? String(ratingValue) : null,
        pages: Number(row["Number of Pages"] || "") || null,
        releaseYear: Number.isFinite(year) && year > 0 ? year : null,
        dateRead: parseDate((row["Date Read"] ?? "").replaceAll("/", "-")),
        dateAdded: parseDate((row["Date Added"] ?? "").replaceAll("/", "-")),
        status: mapGoodreadsShelf(row["Exclusive Shelf"] ?? "to-read"),
        review: row["My Review"] || null,
        raw: row,
      };
    });
}

export function goodreadsCoverUrl(isbn13: string | null): string | null {
  if (!isbn13) return null;
  return `https://covers.openlibrary.org/b/isbn/${isbn13}-L.jpg?default=false`;
}

export async function importGoodreadsCsv(text: string): Promise<{ processed: number; upserted: number }> {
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
      coverUrl: goodreadsCoverUrl(book.isbn13),
    });
    upserted += 1;
  }
  return { processed: books.length, upserted };
}
