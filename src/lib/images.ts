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
const MAX_REDIRECTS = 5;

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
      ip === "255.255.255.255"
    );
  }
  if (version === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe80:")) return true;
    const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return isPrivateIp(mapped[1]);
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

async function readLimitedBody(response: Response): Promise<Buffer | null> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) return null;
  return bytes;
}

async function fetchNativeSafe(start: URL): Promise<Buffer | null> {
  let current = start;
  for (let hop = 0; hop < MAX_REDIRECTS; hop += 1) {
    if (!(await isSafeRemoteImageUrl(current))) return null;
    const response = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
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
    const native = await fetchNativeSafe(parsed);
    if (native) return native;
  } catch {
    // Fall through to the impersonated client for bot-protected hosts.
  }

  try {
    if (!(await isSafeRemoteImageUrl(parsed))) return null;
    const impersonated = await chromeFetch(parsed.toString());
    if (!impersonated.ok) return null;
    const finalUrl = "url" in impersonated && typeof impersonated.url === "string" ? impersonated.url : parsed.toString();
    if (!(await isSafeRemoteImageUrl(finalUrl))) return null;
    const bytes = Buffer.from(await impersonated.arrayBuffer());
    if (bytes.length > MAX_IMAGE_BYTES) return null;
    return bytes;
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

export async function cacheImage(sourceUrl: string | null | undefined, source: string): Promise<number | null> {
  if (!sourceUrl) return null;
  if (process.env.ATLAS_SKIP_IMAGE_FETCH === "1") return null;

  const db = getDb();
  const existing = db.select().from(schema.cachedImages).where(eq(schema.cachedImages.sourceUrl, sourceUrl)).get();
  if (existing?.status === "ready") return existing.id;

  let imageId = existing?.id;
  try {
    const bytes = await downloadBytes(sourceUrl);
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

export function cachedImageExists(id: number, width: number): boolean {
  const file = resolveImagePath(id, width);
  return Boolean(file && existsSync(file));
}

export const PLACEHOLDER_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600" role="img" aria-label="No cover">
  <rect width="400" height="600" fill="#221e1a"/>
  <path d="M86 430 L200 150 L314 430" fill="none" stroke="#8d7d66" stroke-width="10" stroke-linejoin="round"/>
  <circle cx="200" cy="248" r="18" fill="#c4a574"/>
</svg>`;
