import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "../db";
import { parseDetailsJson } from "./details";
import { retryWaitMs, sleep } from "./http";
import { cacheImageBytes, isSafeRemoteImageUrl } from "./images";
import { nowIso } from "./normalize";
import { foldSearchTitle } from "./search";
import { config } from "./config";

export const COVER_BACKFILL_RUN_LIMIT = 50;
export const COVER_BACKFILL_ADMIN_LIMIT = 150;
export const COVER_MIN_WIDTH = 50;
export const COVER_MIN_HEIGHT = 70;
export const COVER_REQUEST_GAP_MS = 300;
export const COVER_FETCH_TIMEOUT_MS = 15000;
export const COVER_MAX_REDIRECTS = 5;
export const COVER_MAX_BYTES = 10 * 1024 * 1024;
export const COVER_BACKFILL_DEADLINE_MS = 8 * 60 * 1000;

const USER_AGENT = "AtlasCoverBackfill/1.0 (https://atlas.erbilnas.com)";
const PLACEHOLDER_HASHES = new Set([
  // Open Library 1x1 GIF served when default=true and no cover exists.
  "546c5cf136073615afda5cab173feff341171a26a848cf7ce09bb8bd8b07ce89",
  // Google Books "image not available" PNG, 575x750.
  "3efa8c43e5b4348f303a528c81adf435f0111ea752fe9f0f6241478b60987fa6",
  // Google Books "image not available" PNG, 128x170.
  "e3f8c414b288cbdf4e6d1e00eb6d3826157d10a5b5628b9318f726ea490eca12",
  // Google Books no_cover_thumb.gif.
  "305258b7a68f517acea36217b67323a1a763d15e6d3a53e91f83858a4252f181",
]);
const PLACEHOLDER_URL_MARKERS = [
  "nophoto",
  "no_cover",
  "nocover",
  "no-cover",
  "image_not_available",
  "imagenotavailable",
  "/googlebooks/images/no_cover",
];

export type CoverBackfillOptions = {
  limit?: number;
  force?: boolean;
  fetchImpl?: typeof fetch;
  now?: number;
  gapMs?: number;
  deadlineMs?: number;
};

export type CoverBackfillResult = {
  processed: number;
  found: number;
  stillMissing: number;
  skippedBackoff: number;
  remaining: number;
  capped: boolean;
};

export type CoverCandidate = {
  url: string;
  source: "openlibrary" | "google";
};

export type CoverLookupBook = {
  title: string;
  author: string | null;
  isbn: string | null;
  isbn13: string | null;
};

type HttpBytes = {
  status: number;
  url: string;
  contentType: string;
  bytes: Buffer;
};

type LookupOutcome =
  | { kind: "found"; url: string; source: string; bytes: Buffer }
  | { kind: "missing" }
  | { kind: "transient"; reason: string }
  | { kind: "deferred"; reason: string };

let lastRequestAt = 0;
let googleBackoffUntil = 0;

export function foldBookText(value: string): string {
  return foldSearchTitle(value.replaceAll("ı", "i").replaceAll("İ", "i"));
}

export function stripBookTitle(title: string): string {
  let current = title.trim();
  for (let i = 0; i < 3; i += 1) {
    const next = current.replace(/\s*\([^)]*#\d+[^)]*\)\s*$/u, "").trim();
    if (next === current) break;
    current = next;
  }
  return current || title.trim();
}

export function primaryAuthor(author: string | null | undefined): string {
  if (!author) return "";
  return author.split(",")[0]?.replace(/\s+/g, " ").trim() ?? "";
}

export function normalizeIsbn(value: string | null | undefined): string | null {
  if (!value) return null;
  const compact = value.replace(/[^0-9Xx]/g, "").toUpperCase();
  if (compact.length === 10 || compact.length === 13) return compact;
  return null;
}

export function isbnLookupKeys(book: CoverLookupBook): string[] {
  const keys = [normalizeIsbn(book.isbn13), normalizeIsbn(book.isbn)].filter((value): value is string => Boolean(value));
  return [...new Set(keys)];
}

export function titleVolumeNumber(title: string): string | null {
  const folded = foldBookText(title);
  const match = folded.match(/(?:^|\s)(?:vol(?:ume)?|book|cilt|kitap|#)?\s*([1-9])\s*$/);
  return match?.[1] ?? null;
}

function volumesAgree(left: string, right: string): boolean {
  const a = titleVolumeNumber(left);
  const b = titleVolumeNumber(right);
  if (a && b) return a === b;
  return true;
}

export function titlesMatch(left: string, right: string): boolean {
  const a = foldBookText(stripBookTitle(left));
  const b = foldBookText(stripBookTitle(right));
  return Boolean(a && b && a === b && volumesAgree(left, right));
}

function remainderAfterFoldedPrefix(title: string, foldedPrefix: string): string | null {
  const stripped = stripBookTitle(title);
  for (let end = 1; end <= stripped.length; end += 1) {
    if (foldBookText(stripped.slice(0, end)) === foldedPrefix) return stripped.slice(end);
  }
  return null;
}

export function titlesLooselyMatch(left: string, right: string): boolean {
  if (titlesMatch(left, right)) return true;
  const a = foldBookText(stripBookTitle(left));
  const b = foldBookText(stripBookTitle(right));
  if (!a || !b) return false;
  const leftShorter = a.length <= b.length;
  const shorter = leftShorter ? a : b;
  const longer = leftShorter ? b : a;
  const longerTitle = leftShorter ? right : left;
  if (shorter.length < 8 || !longer.startsWith(shorter)) return false;
  if (!volumesAgree(left, right)) return false;
  const remainder = remainderAfterFoldedPrefix(longerTitle, shorter);
  return remainder != null && /^\s*[:\-–—(,]/.test(remainder);
}

export function authorsMatch(bookAuthor: string | null | undefined, candidateAuthors: string[]): boolean {
  const primary = foldBookText(primaryAuthor(bookAuthor));
  if (!primary) return true;
  if (candidateAuthors.length === 0) return false;
  const primaryTokens = primary.split(" ").filter(Boolean);
  const last = primaryTokens[primaryTokens.length - 1] ?? "";
  return candidateAuthors.some((candidate) => {
    const folded = foldBookText(candidate);
    if (!folded) return false;
    if (folded === primary || folded.includes(primary) || primary.includes(folded)) return true;
    return last.length >= 3 && folded.split(" ").includes(last);
  });
}

export function isPlaceholderCoverUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return PLACEHOLDER_URL_MARKERS.some((marker) => lower.includes(marker));
}

export function isPlaceholderCoverBytes(bytes: Buffer, width?: number | null, height?: number | null): boolean {
  if (bytes.length < 32) return true;
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (PLACEHOLDER_HASHES.has(hash)) return true;
  if ((width ?? 0) > 0 && (height ?? 0) > 0 && (width! < COVER_MIN_WIDTH || height! < COVER_MIN_HEIGHT)) return true;
  return false;
}

export function isGooglePlaceholderCoverBytes(
  bytes: Buffer,
  width?: number | null,
  height?: number | null,
): boolean {
  if (isPlaceholderCoverBytes(bytes, width, height)) return true;
  if (width === 575 && height === 750 && bytes.length < 20_000) return true;
  return false;
}

export function enlargeGoogleCoverUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.protocol = "https:";
    parsed.searchParams.delete("edge");
    parsed.searchParams.set("zoom", "1");
    if (!parsed.searchParams.get("w")) parsed.searchParams.set("w", "400");
    return parsed.toString();
  } catch {
    return url.replace(/^http:\/\//, "https://");
  }
}

export function openLibraryIsbnCoverUrl(isbn: string): string {
  return `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`;
}

export function openLibraryIdCoverUrl(coverId: number): string {
  return `https://covers.openlibrary.org/b/id/${coverId}-L.jpg?default=false`;
}

export function nextCoverRetryAt(attempts: number, transient: boolean, now = Date.now()): string {
  if (transient) {
    const hours = attempts <= 1 ? 6 : attempts === 2 ? 12 : attempts === 3 ? 24 : 72;
    return new Date(now + hours * 60 * 60 * 1000).toISOString();
  }
  const days = attempts <= 1 ? 1 : attempts === 2 ? 3 : attempts === 3 ? 7 : 30;
  return new Date(now + days * 24 * 60 * 60 * 1000).toISOString();
}

export function urlHostname(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isGoogleBooksApiUrl(url: string): boolean {
  const host = urlHostname(url);
  return host === "www.googleapis.com" || host === "googleapis.com";
}

export function sniffImageMime(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 6 && bytes.subarray(0, 3).toString("ascii") === "GIF") return "image/gif";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return null;
}

function contentTypeIsImage(contentType: string, bytes: Buffer): boolean {
  const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime.startsWith("image/")) return true;
  if (!mime || mime === "application/octet-stream" || mime === "binary/octet-stream") {
    return Boolean(sniffImageMime(bytes));
  }
  return false;
}

async function politeGap(gapMs: number): Promise<void> {
  const wait = lastRequestAt + gapMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}

async function fetchWithRetry(
  url: string,
  fetchImpl: typeof fetch,
  gapMs: number,
  accept: string,
): Promise<Response> {
  let delay = 500;
  let last: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await politeGap(gapMs);
    last = await fetchImpl(url, {
      redirect: "manual",
      headers: { Accept: accept, "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(COVER_FETCH_TIMEOUT_MS),
    });
    if (last.ok || ![403, 429, 503].includes(last.status) || attempt === 2) return last;
    await sleep(retryWaitMs(last.headers.get("retry-after"), delay));
    delay *= 2;
  }
  return last as Response;
}

async function readLimited(response: Response): Promise<Buffer | null> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > COVER_MAX_BYTES) return null;
  if (!response.body) {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > COVER_MAX_BYTES) return null;
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > COVER_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function httpsRedirectUrl(location: string, current: string): string | null {
  try {
    const next = new URL(location, current);
    if (next.protocol === "http:") next.protocol = "https:";
    if (next.protocol !== "https:") return null;
    return next.toString();
  } catch {
    return null;
  }
}

export function googleBooksApiUrl(query: string): string {
  const url = new URL("https://www.googleapis.com/books/v1/volumes");
  url.searchParams.set("q", query);
  url.searchParams.set("maxResults", "5");
  const key = config.googleBooksApiKey();
  if (key) url.searchParams.set("key", key);
  return url.toString();
}

export async function fetchCoverBytes(
  startUrl: string,
  fetchImpl: typeof fetch = fetch,
  gapMs = COVER_REQUEST_GAP_MS,
): Promise<HttpBytes | null> {
  let current = startUrl;
  for (let hop = 0; hop <= COVER_MAX_REDIRECTS; hop += 1) {
    if (!(await isSafeRemoteImageUrl(current))) return null;
    let response: Response;
    try {
      response = await fetchWithRetry(current, fetchImpl, gapMs, "image/*,application/json;q=0.8,*/*;q=0.5");
    } catch {
      return null;
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || hop === COVER_MAX_REDIRECTS) return null;
      const next = httpsRedirectUrl(location, current);
      if (!next) return null;
      current = next;
      continue;
    }
    const bytes = await readLimited(response);
    if (!bytes) return null;
    return {
      status: response.status,
      url: current,
      contentType: response.headers.get("content-type") ?? "",
      bytes,
    };
  }
  return null;
}

export async function validateCoverCandidate(
  url: string,
  fetchImpl: typeof fetch = fetch,
  gapMs = COVER_REQUEST_GAP_MS,
): Promise<{ ok: true; url: string; bytes: Buffer } | { ok: false; reason: string }> {
  if (isPlaceholderCoverUrl(url)) return { ok: false, reason: "placeholder-url" };
  const fetched = await fetchCoverBytes(url, fetchImpl, gapMs);
  if (!fetched) return { ok: false, reason: "fetch-failed" };
  if (fetched.status === 404) return { ok: false, reason: "missing" };
  if (fetched.status === 429 || fetched.status === 503) return { ok: false, reason: "transient" };
  if (fetched.status !== 200) return { ok: false, reason: `http-${fetched.status}` };
  if (!contentTypeIsImage(fetched.contentType, fetched.bytes)) return { ok: false, reason: "content-type" };
  if (isPlaceholderCoverUrl(fetched.url)) return { ok: false, reason: "placeholder-url" };

  try {
    const meta = await sharp(fetched.bytes).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width < COVER_MIN_WIDTH || height < COVER_MIN_HEIGHT) return { ok: false, reason: "dimensions" };
    const googleCover = ["books.google.com", "books.googleusercontent.com"].includes(urlHostname(fetched.url) ?? "");
    if ((googleCover ? isGooglePlaceholderCoverBytes : isPlaceholderCoverBytes)(fetched.bytes, width, height)) {
      return { ok: false, reason: "placeholder-bytes" };
    }
    return { ok: true, url: fetched.url, bytes: fetched.bytes };
  } catch {
    return { ok: false, reason: "decode" };
  }
}

async function fetchJson(
  url: string,
  fetchImpl: typeof fetch,
  gapMs: number,
  isGoogle = false,
): Promise<{ status: number; json: unknown } | { status: number; json: null }> {
  if (isGoogle && Date.now() < googleBackoffUntil) {
    return { status: 429, json: null };
  }
  try {
    const response = await fetchWithRetry(url, fetchImpl, gapMs, "application/json");
    if (isGoogle && response.status === 429) {
      googleBackoffUntil = Date.now() + retryWaitMs(response.headers.get("retry-after"), 15 * 60 * 1000);
    }
    if (!response.ok) return { status: response.status, json: null };
    const bytes = await readLimited(response);
    if (!bytes) return { status: response.status, json: null };
    try {
      return { status: response.status, json: JSON.parse(bytes.toString("utf8")) };
    } catch {
      return { status: response.status, json: null };
    }
  } catch {
    return { status: 0, json: null };
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
}

function openLibraryHit(doc: Record<string, unknown>): { coverId: number | null; isbn: string | null } | null {
  const coverId = typeof doc.cover_i === "number" ? doc.cover_i : null;
  const isbn = stringList(doc.isbn).map(normalizeIsbn).find((value) => value) ?? null;
  if (!coverId && !isbn) return null;
  return { coverId, isbn };
}

function googleCoverCandidate(info: Record<string, unknown>): CoverCandidate | null {
  const links = asRecord(info.imageLinks);
  if (!links) return null;
  for (const key of ["extraLarge", "large", "medium", "small", "thumbnail", "smallThumbnail"]) {
    const raw = links[key];
    if (typeof raw !== "string" || !raw) continue;
    return { url: enlargeGoogleCoverUrl(raw), source: "google" };
  }
  return null;
}

export function pickOpenLibraryDoc(
  book: CoverLookupBook,
  docs: unknown[],
): { coverId: number | null; isbn: string | null } | null {
  const exact: Array<{ coverId: number | null; isbn: string | null }> = [];
  const loose: Array<{ coverId: number | null; isbn: string | null }> = [];
  for (const entry of docs) {
    const doc = asRecord(entry);
    if (!doc) continue;
    const title = typeof doc.title === "string" ? doc.title : "";
    const authors = stringList(doc.author_name);
    if (!authorsMatch(book.author, authors)) continue;
    const hit = openLibraryHit(doc);
    if (!hit) continue;
    if (titlesMatch(book.title, title)) exact.push(hit);
    else if (titlesLooselyMatch(book.title, title)) loose.push(hit);
  }
  if (exact[0]) return exact[0];
  return loose.length === 1 ? loose[0]! : null;
}

export function pickGoogleVolume(book: CoverLookupBook, items: unknown[]): CoverCandidate[] {
  const exact: CoverCandidate[] = [];
  const loose: CoverCandidate[] = [];
  for (const entry of items) {
    const item = asRecord(entry);
    const info = asRecord(item?.volumeInfo);
    if (!info) continue;
    const title = typeof info.title === "string" ? info.title : "";
    const authors = stringList(info.authors);
    if (!authorsMatch(book.author, authors)) continue;
    const candidate = googleCoverCandidate(info);
    if (!candidate) continue;
    if (titlesMatch(book.title, title)) exact.push(candidate);
    else if (titlesLooselyMatch(book.title, title)) loose.push(candidate);
  }
  if (exact.length > 0) return exact;
  return loose.length === 1 ? loose : [];
}

async function firstValid(
  urls: CoverCandidate[],
  fetchImpl: typeof fetch,
  gapMs: number,
): Promise<{ url: string; source: string; bytes: Buffer } | { transient: true } | null> {
  let sawTransient = false;
  for (const candidate of urls) {
    const checked = await validateCoverCandidate(candidate.url, fetchImpl, gapMs);
    if (checked.ok) return { url: checked.url, source: candidate.source, bytes: checked.bytes };
    if (checked.reason === "transient") sawTransient = true;
  }
  return sawTransient ? { transient: true } : null;
}

export async function lookupBookCover(
  book: CoverLookupBook,
  fetchImpl: typeof fetch = fetch,
  gapMs = COVER_REQUEST_GAP_MS,
): Promise<LookupOutcome> {
  const isbnKeys = isbnLookupKeys(book);
  const isbnCandidates: CoverCandidate[] = isbnKeys.map((isbn) => ({
    url: openLibraryIsbnCoverUrl(isbn),
    source: "openlibrary",
  }));
  const olIsbnHit = await firstValid(isbnCandidates, fetchImpl, gapMs);
  if (olIsbnHit && "url" in olIsbnHit) {
    return { kind: "found", url: olIsbnHit.url, source: olIsbnHit.source, bytes: olIsbnHit.bytes };
  }

  let isbnTransient = Boolean(olIsbnHit && "transient" in olIsbnHit);
  let googleDeferred = false;
  for (const isbn of isbnKeys) {
    if (Date.now() < googleBackoffUntil) {
      googleDeferred = true;
      break;
    }
    const google = await fetchJson(googleBooksApiUrl(`isbn:${isbn}`), fetchImpl, gapMs, true);
    if (google.status === 429) {
      googleDeferred = true;
      break;
    }
    if (google.status === 503 || google.status === 0) {
      isbnTransient = true;
      continue;
    }
    const items = Array.isArray(asRecord(google.json)?.items) ? (asRecord(google.json)!.items as unknown[]) : [];
    const googleHit = await firstValid(pickGoogleVolume({ ...book, isbn, isbn13: isbn }, items), fetchImpl, gapMs);
    if (googleHit && "url" in googleHit) {
      return { kind: "found", url: googleHit.url, source: googleHit.source, bytes: googleHit.bytes };
    }
    if (googleHit && "transient" in googleHit) isbnTransient = true;
  }
  const queryTitle = stripBookTitle(book.title);
  const queryAuthor = primaryAuthor(book.author);
  const searchOpenLibrary = async (withAuthor: boolean) => {
    const olSearch = new URL("https://openlibrary.org/search.json");
    olSearch.searchParams.set("title", queryTitle);
    if (withAuthor && queryAuthor) olSearch.searchParams.set("author", queryAuthor);
    olSearch.searchParams.set("limit", "20");
    return fetchJson(olSearch.toString(), fetchImpl, gapMs);
  };
  let ol = await searchOpenLibrary(true);
  if (ol.status === 429 || ol.status === 503 || ol.status === 0) return { kind: "transient", reason: "openlibrary-search" };
  let docs = Array.isArray(asRecord(ol.json)?.docs) ? (asRecord(ol.json)!.docs as unknown[]) : [];
  let olMatch = pickOpenLibraryDoc(book, docs);
  if (!olMatch && queryAuthor) {
    ol = await searchOpenLibrary(false);
    if (ol.status === 429 || ol.status === 503 || ol.status === 0) return { kind: "transient", reason: "openlibrary-search" };
    docs = Array.isArray(asRecord(ol.json)?.docs) ? (asRecord(ol.json)!.docs as unknown[]) : [];
    olMatch = pickOpenLibraryDoc(book, docs);
  }
  const titleCandidates: CoverCandidate[] = [];
  if (olMatch?.coverId) titleCandidates.push({ url: openLibraryIdCoverUrl(olMatch.coverId), source: "openlibrary" });
  if (olMatch?.isbn) titleCandidates.push({ url: openLibraryIsbnCoverUrl(olMatch.isbn), source: "openlibrary" });

  const googleQuery = queryAuthor ? `intitle:${queryTitle} inauthor:${queryAuthor}` : `intitle:${queryTitle}`;
  let googleStatus = 0;
  if (Date.now() < googleBackoffUntil) {
    googleDeferred = true;
  } else {
    const google = await fetchJson(googleBooksApiUrl(googleQuery), fetchImpl, gapMs, true);
    googleStatus = google.status;
    if (google.status === 429) {
      googleDeferred = true;
    } else if (google.status !== 503) {
      const googleItems = Array.isArray(asRecord(google.json)?.items) ? (asRecord(google.json)!.items as unknown[]) : [];
      titleCandidates.push(...pickGoogleVolume(book, googleItems));
    }
  }

  const titleHit = await firstValid(titleCandidates, fetchImpl, gapMs);
  if (titleHit && "url" in titleHit) {
    return { kind: "found", url: titleHit.url, source: titleHit.source, bytes: titleHit.bytes };
  }
  if (titleHit && "transient" in titleHit) return { kind: "transient", reason: "title-cover" };
  if (googleDeferred) return { kind: "deferred", reason: "google-429" };
  if (isbnTransient || googleStatus === 0 || googleStatus === 503) return { kind: "transient", reason: "lookup-transient" };
  return { kind: "missing" };
}

function isbnFromRaw(rawJson: string | null): { isbn: string | null; isbn13: string | null } {
  if (!rawJson) return { isbn: null, isbn13: null };
  try {
    const parsed = asRecord(JSON.parse(rawJson));
    if (!parsed) return { isbn: null, isbn13: null };
    const isbn13 = normalizeIsbn(typeof parsed.ISBN13 === "string" ? parsed.ISBN13 : typeof parsed.isbn13 === "string" ? parsed.isbn13 : null);
    const isbn = normalizeIsbn(typeof parsed.ISBN === "string" ? parsed.ISBN : typeof parsed.isbn === "string" ? parsed.isbn : null);
    return { isbn, isbn13 };
  } catch {
    return { isbn: null, isbn13: null };
  }
}

export function bookLookupFromRow(item: {
  title: string;
  subtitle: string | null;
  detailsJson: string | null;
  rawJson: string | null;
}): CoverLookupBook {
  const details = parseDetailsJson(item.detailsJson);
  const raw = isbnFromRaw(item.rawJson);
  const detailsIsbn = normalizeIsbn(details?.isbn);
  return {
    title: item.title,
    author: details?.authors ?? item.subtitle,
    isbn13: raw.isbn13 ?? (detailsIsbn?.length === 13 ? detailsIsbn : null),
    isbn: raw.isbn ?? detailsIsbn,
  };
}

function missingCoverBooks() {
  const db = getDb();
  const books = db
    .select({
      id: schema.mediaItems.id,
      title: schema.mediaItems.title,
      subtitle: schema.mediaItems.subtitle,
      detailsJson: schema.mediaItems.detailsJson,
      coverImageId: schema.mediaItems.coverImageId,
    })
    .from(schema.mediaItems)
    .where(eq(schema.mediaItems.mediaType, "book"))
    .all();

  const images = new Map(
    db
      .select({ id: schema.cachedImages.id, status: schema.cachedImages.status })
      .from(schema.cachedImages)
      .all()
      .map((row) => [row.id, row.status]),
  );

  return books.filter((book) => !book.coverImageId || images.get(book.coverImageId) !== "ready");
}

function sourceRaw(mediaItemId: number): string | null {
  return (
    getDb()
      .select({ rawJson: schema.sourceRecords.rawJson })
      .from(schema.sourceRecords)
      .where(and(eq(schema.sourceRecords.mediaItemId, mediaItemId), eq(schema.sourceRecords.source, "goodreads")))
      .get()?.rawJson ?? null
  );
}

function readAttempt(mediaItemId: number) {
  return getDb()
    .select()
    .from(schema.coverBackfillAttempts)
    .where(eq(schema.coverBackfillAttempts.mediaItemId, mediaItemId))
    .get();
}

function writeAttempt(
  mediaItemId: number,
  patch: {
    attempts: number;
    lastResult: string;
    lastSource?: string | null;
    chosenUrl?: string | null;
    nextRetryAt: string | null;
    now: string;
  },
): void {
  const db = getDb();
  const existing = readAttempt(mediaItemId);
  const values = {
    mediaItemId,
    attempts: patch.attempts,
    lastAttemptAt: patch.now,
    nextRetryAt: patch.nextRetryAt,
    lastResult: patch.lastResult,
    lastSource: patch.lastSource ?? null,
    chosenUrl: patch.chosenUrl ?? null,
  };
  if (existing) {
    db.update(schema.coverBackfillAttempts).set(values).where(eq(schema.coverBackfillAttempts.mediaItemId, mediaItemId)).run();
    return;
  }
  db.insert(schema.coverBackfillAttempts).values(values).run();
}

export function countBooksMissingCovers(): number {
  return missingCoverBooks().length;
}

export async function backfillBookCovers(options: CoverBackfillOptions = {}): Promise<CoverBackfillResult> {
  const limit = options.limit ?? COVER_BACKFILL_RUN_LIMIT;
  const fetchImpl = options.fetchImpl ?? fetch;
  const gapMs = options.gapMs ?? (process.env.VITEST ? 0 : COVER_REQUEST_GAP_MS);
  const now = options.now ?? Date.now();
  const nowStamp = new Date(now).toISOString();
  const missing = missingCoverBooks();
  const attempts = new Map(missing.map((book) => [book.id, readAttempt(book.id)]));
  let skippedBackoff = 0;
  const eligible = missing.filter((book) => {
    if (options.force) return true;
    const attempt = attempts.get(book.id);
    if (!attempt?.nextRetryAt) return true;
    return Date.parse(attempt.nextRetryAt) <= now;
  });
  skippedBackoff = missing.length - eligible.length;
  eligible.sort((left, right) => {
    const leftAt = attempts.get(left.id)?.lastAttemptAt;
    const rightAt = attempts.get(right.id)?.lastAttemptAt;
    if (!leftAt && !rightAt) return left.id - right.id;
    if (!leftAt) return -1;
    if (!rightAt) return 1;
    return Date.parse(leftAt) - Date.parse(rightAt);
  });
  const batch = eligible.slice(0, Math.max(0, limit));
  let found = 0;
  let processed = 0;
  const deadline = now + (options.deadlineMs ?? COVER_BACKFILL_DEADLINE_MS);

  if (process.env.ATLAS_SKIP_IMAGE_FETCH === "1" && !options.fetchImpl) {
    return {
      processed: 0,
      found: 0,
      stillMissing: missing.length,
      skippedBackoff,
      remaining: missing.length,
      capped: missing.length > 0,
    };
  }

  for (const book of batch) {
    if (Date.now() > deadline) break;
    processed += 1;
    const lookup = bookLookupFromRow({
      title: book.title,
      subtitle: book.subtitle,
      detailsJson: book.detailsJson,
      rawJson: sourceRaw(book.id),
    });
    const previous = readAttempt(book.id);
    const attempts = (previous?.attempts ?? 0) + 1;
    try {
      const outcome = await lookupBookCover(lookup, fetchImpl, gapMs);
      switch (outcome.kind) {
        case "found": {
          const imageId = await cacheImageBytes(
            outcome.url,
            outcome.source === "google" ? "manual" : "goodreads",
            outcome.bytes,
          );
          if (imageId) {
            const current = getDb()
              .select({ coverImageId: schema.mediaItems.coverImageId })
              .from(schema.mediaItems)
              .where(eq(schema.mediaItems.id, book.id))
              .get();
            if (current?.coverImageId) {
              const ready = getDb()
                .select({ status: schema.cachedImages.status })
                .from(schema.cachedImages)
                .where(eq(schema.cachedImages.id, current.coverImageId))
                .get();
              if (ready?.status === "ready") break;
            }
            getDb()
              .update(schema.mediaItems)
              .set({ coverImageId: imageId, updatedAt: nowIso() })
              .where(eq(schema.mediaItems.id, book.id))
              .run();
            writeAttempt(book.id, {
              attempts,
              lastResult: "found",
              lastSource: outcome.source,
              chosenUrl: outcome.url,
              nextRetryAt: null,
              now: nowStamp,
            });
            found += 1;
            break;
          }
          writeAttempt(book.id, {
            attempts,
            lastResult: "cache-failed",
            lastSource: outcome.source,
            chosenUrl: outcome.url,
            nextRetryAt: nextCoverRetryAt(attempts, true, now),
            now: nowStamp,
          });
          break;
        }
        case "missing":
          writeAttempt(book.id, {
            attempts,
            lastResult: "missing",
            nextRetryAt: nextCoverRetryAt(attempts, false, now),
            now: nowStamp,
          });
          break;
        case "transient":
          writeAttempt(book.id, {
            attempts,
            lastResult: outcome.reason,
            nextRetryAt: nextCoverRetryAt(attempts, true, now),
            now: nowStamp,
          });
          break;
        case "deferred":
          writeAttempt(book.id, {
            attempts: previous?.attempts ?? 0,
            lastResult: outcome.reason,
            nextRetryAt: nextCoverRetryAt(previous?.attempts ?? 0, true, now),
            now: nowStamp,
          });
          break;
        default: {
          const exhaustive: never = outcome;
          throw new Error(`Unhandled cover lookup: ${exhaustive}`);
        }
      }
    } catch (error) {
      writeAttempt(book.id, {
        attempts,
        lastResult: error instanceof Error ? error.message : "error",
        nextRetryAt: nextCoverRetryAt(attempts, true, now),
        now: nowStamp,
      });
    }
  }

  const stillMissing = countBooksMissingCovers();
  return {
    processed,
    found,
    stillMissing,
    skippedBackoff,
    remaining: Math.max(0, eligible.length - processed),
    capped: eligible.length > processed,
  };
}

export function resetCoverBackfillForTests(): void {
  lastRequestAt = 0;
  googleBackoffUntil = 0;
}
