import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb, schema } from "../db";
import { getImagesDir } from "./config";
import { chromeFetch } from "./http";
import { nowIso } from "./normalize";

const WIDTHS = [200, 400, 800] as const;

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

async function downloadBytes(url: string): Promise<Buffer | null> {
  try {
    const native = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (native.ok) {
      return Buffer.from(await native.arrayBuffer());
    }
  } catch {
    // Fall through to the impersonated client for bot-protected hosts.
  }
  try {
    const impersonated = await chromeFetch(url);
    if (!impersonated.ok) return null;
    return Buffer.from(await impersonated.arrayBuffer());
  } catch {
    return null;
  }
}

export async function cacheImage(sourceUrl: string | null | undefined, source: string): Promise<number | null> {
  if (!sourceUrl) return null;
  if (process.env.ATLAS_SKIP_IMAGE_FETCH === "1") return null;

  const db = getDb();
  const existing = db.select().from(schema.cachedImages).where(eq(schema.cachedImages.sourceUrl, sourceUrl)).get();
  if (existing?.status === "ready") return existing.id;

  const bytes = await downloadBytes(sourceUrl);
  if (!bytes || bytes.length < 32) return existing?.id ?? null;

  mkdirSync(getImagesDir(), { recursive: true });
  const hash = createHash("sha256").update(bytes).digest("hex");
  const meta = await sharp(bytes).metadata();

  let imageId = existing?.id;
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
