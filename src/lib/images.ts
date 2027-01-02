import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "../db";
import { getImagesDir } from "./config";
import { chromeFetch } from "./http";
import { nowIso } from "./normalize";

const WIDTHS = [200, 400, 800] as const;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 3;

class OversizedDownloadError extends Error {
  constructor() {
    super("Image exceeds the 10 MB download limit");
  }
}

export function imageFilePath(id: number, width: number): string {
  return path.join(getImagesDir(), `${id}-${width}.webp`);
}

export function isSafeImageId(id: string): boolean {
  return /^[1-9][0-9]*$/.test(id);
}

export function resolveImagePath(id: number, width: number): string | null {
  const imagesDir = path.resolve(getImagesDir());
  const resolved = path.resolve(imageFilePath(id, width));
  if (!resolved.startsWith(imagesDir + path.sep)) return null;
  return resolved;
}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

function ipv4InRange(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

function hextetsToIpv4(high: number, low: number): string {
  return `${(high >>> 8) & 0xff}.${high & 0xff}.${(low >>> 8) & 0xff}.${low & 0xff}`;
}

export function expandIpv6(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  let head = lower;
  let ipv4Tail: number[] | null = null;
  const dotted = lower.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted?.[2] && isIP(dotted[2]) === 4) {
    const value = ipv4ToInt(dotted[2]);
    ipv4Tail = [(value >>> 16) & 0xffff, value & 0xffff];
    head = lower.slice(0, lower.length - dotted[2].length - 1);
  }

  const halves = head.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(":").map((part) => Number.parseInt(part, 16));
    return parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 0xffff) ? parts : null;
  };
  const left = parseSide(halves[0] ?? "");
  const right = halves.length === 2 ? parseSide(halves[1] ?? "") : [];
  if (!left || !right) return null;
  const tail = ipv4Tail ?? [];
  if (halves.length === 1) {
    const all = [...left, ...tail];
    return all.length === 8 ? all : null;
  }
  const missing = 8 - left.length - right.length - tail.length;
  if (missing < 0) return null;
  return [...left, ...Array.from({ length: missing }, () => 0), ...right, ...tail];
}

export function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    return (
      ipv4InRange(ip, "0.0.0.0", 8) ||
      ipv4InRange(ip, "10.0.0.0", 8) ||
      ipv4InRange(ip, "100.64.0.0", 10) ||
      ipv4InRange(ip, "127.0.0.0", 8) ||
      ipv4InRange(ip, "169.254.0.0", 16) ||
      ipv4InRange(ip, "172.16.0.0", 12) ||
      ipv4InRange(ip, "192.168.0.0", 16) ||
      ipv4InRange(ip, "224.0.0.0", 4) ||
      ip === "255.255.255.255"
    );
  }
  if (version === 6) {
    const hextets = expandIpv6(ip);
    if (!hextets) return true;
    const first = hextets[0] ?? 0;
    if (hextets.every((part, index) => (index === 7 ? part <= 1 : part === 0))) return true;
    if ((first & 0xfe00) === 0xfc00) return true;
    if ((first & 0xffc0) === 0xfe80) return true;
    if ((first & 0xff00) === 0xff00) return true;
    const mapped =
      hextets[0] === 0 &&
      hextets[1] === 0 &&
      hextets[2] === 0 &&
      hextets[3] === 0 &&
      hextets[4] === 0 &&
      hextets[5] === 0xffff;
    const compatible =
      hextets[0] === 0 &&
      hextets[1] === 0 &&
      hextets[2] === 0 &&
      hextets[3] === 0 &&
      hextets[4] === 0 &&
      hextets[5] === 0;
    const nat64 = hextets[0] === 0x64 && hextets[1] === 0xff9b && hextets.slice(2, 6).every((part) => part === 0);
    if (mapped || compatible || nat64) return isPrivateIp(hextetsToIpv4(hextets[6] ?? 0, hextets[7] ?? 0));
    if (first === 0x2002) return isPrivateIp(hextetsToIpv4(hextets[1] ?? 0, hextets[2] ?? 0));
    return false;
  }
  return true;
}

function hostnameBlocked(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "metadata.google.internal" ||
    host.endsWith(".internal")
  );
}

export async function isSafeRemoteImageUrl(input: string | URL): Promise<boolean> {
  let url: URL;
  try {
    url = input instanceof URL ? input : new URL(input);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (hostnameBlocked(host)) return false;
  if (isIP(host)) return !isPrivateIp(host);
  try {
    const records = await lookup(host, { all: true });
    return records.length > 0 && records.every((record) => !isPrivateIp(record.address));
  } catch {
    return false;
  }
}

type LimitedResponse = {
  headers: Headers;
  body: ReadableStream<Uint8Array> | null;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

async function readLimitedBody(response: LimitedResponse): Promise<Buffer | null> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
    throw new OversizedDownloadError();
  }
  if (!response.body) {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_IMAGE_BYTES) throw new OversizedDownloadError();
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_IMAGE_BYTES) {
      await reader.cancel();
      throw new OversizedDownloadError();
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function fetchWithSafeRedirects(
  start: URL,
  request: (url: URL) => Promise<LimitedResponse & { status: number; ok: boolean }>,
): Promise<Buffer | null> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!(await isSafeRemoteImageUrl(current))) return null;
    const response = await request(current);
    if (response.status >= 300 && response.status < 400) {
      if (hop === MAX_REDIRECTS) return null;
      const location = response.headers.get("location");
      if (!location) return null;
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) return null;
    return readLimitedBody(response);
  }
  return null;
}

async function downloadBytes(sourceUrl: string): Promise<Buffer | null> {
  let parsed: URL;
  try {
    parsed = new URL(sourceUrl);
  } catch {
    return null;
  }
  if (!(await isSafeRemoteImageUrl(parsed))) return null;

  try {
    const native = await fetchWithSafeRedirects(parsed, (url) =>
      fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }),
    );
    if (native) return native;
  } catch (error) {
    if (error instanceof OversizedDownloadError) return null;
    // Fall through to the impersonated client for bot-protected hosts.
  }

  try {
    return await fetchWithSafeRedirects(parsed, (url) => chromeFetch(url.toString(), { redirect: "manual" }));
  } catch {
    return null;
  }
}

function markImageStatus(imageId: number, status: string, hash?: string): void {
  getDb()
    .update(schema.cachedImages)
    .set({
      status,
      ...(hash ? { hash } : {}),
      fetchedAt: nowIso(),
    })
    .where(eq(schema.cachedImages.id, imageId))
    .run();
}

export async function cacheImageBytes(
  sourceUrl: string | null | undefined,
  source: string,
  bytes: Buffer | null,
): Promise<number | null> {
  if (!sourceUrl) return null;
  if (process.env.ATLAS_SKIP_IMAGE_FETCH === "1") return null;

  const db = getDb();
  const existing = db.select().from(schema.cachedImages).where(eq(schema.cachedImages.sourceUrl, sourceUrl)).get();
  if (existing?.status === "ready") return existing.id;

  let imageId = existing?.id;
  try {
    if (!bytes || bytes.length < 32) {
      if (imageId) markImageStatus(imageId, "failed");
      return null;
    }

    mkdirSync(getImagesDir(), { recursive: true });
    const hash = createHash("sha256").update(bytes).digest("hex");
    const meta = await sharp(bytes).metadata();

    if (!imageId) {
      const inserted = db
        .insert(schema.cachedImages)
        .values({
          sourceUrl,
          source,
          hash,
          width: meta.width ?? null,
          height: meta.height ?? null,
          mimeType: "image/webp",
          status: "pending",
          fetchedAt: nowIso(),
        })
        .returning({ id: schema.cachedImages.id })
        .get();
      imageId = inserted.id;
    }

    for (const width of WIDTHS) {
      const output = await sharp(bytes)
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();
      writeFileSync(imageFilePath(imageId, width), output);
    }

    db.update(schema.cachedImages)
      .set({
        hash,
        width: meta.width ?? null,
        height: meta.height ?? null,
        mimeType: "image/webp",
        status: "ready",
        fetchedAt: nowIso(),
      })
      .where(eq(schema.cachedImages.id, imageId))
      .run();

    return imageId;
  } catch {
    if (imageId) {
      markImageStatus(imageId, "failed");
    } else {
      try {
        db.insert(schema.cachedImages)
          .values({
            sourceUrl,
            source,
            hash: "failed",
            mimeType: "application/octet-stream",
            status: "failed",
            fetchedAt: nowIso(),
          })
          .run();
      } catch {
        // A failed cover must never abort the surrounding sync.
      }
    }
    return null;
  }
}

export async function cacheImage(sourceUrl: string | null | undefined, source: string): Promise<number | null> {
  if (!sourceUrl) return null;
  if (process.env.ATLAS_SKIP_IMAGE_FETCH === "1") return null;
  const existing = getDb().select().from(schema.cachedImages).where(eq(schema.cachedImages.sourceUrl, sourceUrl)).get();
  if (existing?.status === "ready") return existing.id;
  return cacheImageBytes(sourceUrl, source, await downloadBytes(sourceUrl));
}

export function cachedImageExists(id: number, width: number): boolean {
  const file = resolveImagePath(id, width);
  return Boolean(file && existsSync(file));
}

export function cachedImageKnown(id: number): boolean {
  return Boolean(getDb().select({ id: schema.cachedImages.id }).from(schema.cachedImages).where(eq(schema.cachedImages.id, id)).get());
}

export const PLACEHOLDER_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600" role="img" aria-label="No cover">
  <rect width="400" height="600" fill="#EAE5DA"/>
  <path d="M86 430 L200 150 L314 430" fill="none" stroke="#111110" stroke-width="8"/>
  <rect x="150" y="448" width="100" height="8" fill="#D9381E"/>
</svg>`;
