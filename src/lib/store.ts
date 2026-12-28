import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { MediaStatus, MediaType, SourceName } from "../db/schema";
import { cacheImage } from "./images";
import { normalizeTitle, nowIso, slugify } from "./normalize";

export type UpsertMediaInput = {
  mediaType: MediaType;
  title: string;
  subtitle?: string | null;
  releaseYear?: number | null;
  status: MediaStatus;
  rating?: number | null;
  playtimeMinutes?: number | null;
  startedAt?: string | null;
  completedAt?: string | null;
  addedAt?: string | null;
  primarySource: SourceName;
  source: SourceName;
  externalId: string;
  externalUrl?: string | null;
  ratingRaw?: string | null;
  platform?: string | null;
  storefront?: string | null;
  rawJson?: unknown;
  coverUrl?: string | null;
  detailsJson?: string | null;
};

function uniqueSlug(base: string, mediaItemId?: number): string {
  const db = getDb();
  let slug = base;
  let n = 2;
  while (true) {
    const existing = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.slug, slug)).get();
    if (!existing || existing.id === mediaItemId) return slug;
    slug = `${base}-${n}`;
    n += 1;
  }
}

export async function upsertMediaFromSource(input: UpsertMediaInput): Promise<number> {
  const db = getDb();
  const now = nowIso();
  const normalized = normalizeTitle(input.title);
  const existingSource = db
    .select()
    .from(schema.sourceRecords)
    .where(and(eq(schema.sourceRecords.source, input.source), eq(schema.sourceRecords.externalId, input.externalId)))
    .get();

  const coverImageId = await cacheImage(input.coverUrl, input.source);

  if (existingSource) {
    db.update(schema.mediaItems)
      .set({
        title: input.title,
        normalizedTitle: normalized,
        subtitle: input.subtitle ?? null,
        releaseYear: input.releaseYear ?? null,
        status: input.status,
        rating: input.rating ?? null,
        playtimeMinutes: input.playtimeMinutes ?? null,
        startedAt: input.startedAt ?? null,
        completedAt: input.completedAt ?? null,
        addedAt: input.addedAt ?? null,
        coverImageId: coverImageId ?? undefined,
        detailsJson: input.detailsJson === undefined ? undefined : input.detailsJson,
        updatedAt: now,
      })
      .where(eq(schema.mediaItems.id, existingSource.mediaItemId))
      .run();

    db.update(schema.sourceRecords)
      .set({
        externalUrl: input.externalUrl ?? null,
        status: input.status,
        ratingRaw: input.ratingRaw ?? null,
        platform: input.platform ?? null,
        storefront: input.storefront ?? null,
        rawJson: input.rawJson ? JSON.stringify(input.rawJson) : null,
        syncedAt: now,
      })
      .where(eq(schema.sourceRecords.id, existingSource.id))
      .run();

    return existingSource.mediaItemId;
  }

  const slug = uniqueSlug(`${input.mediaType}-${slugify(input.title)}`);
  const inserted = db
    .insert(schema.mediaItems)
    .values({
      slug,
      mediaType: input.mediaType,
      title: input.title,
      normalizedTitle: normalized,
      subtitle: input.subtitle ?? null,
      releaseYear: input.releaseYear ?? null,
      status: input.status,
      rating: input.rating ?? null,
      playtimeMinutes: input.playtimeMinutes ?? null,
      startedAt: input.startedAt ?? null,
      completedAt: input.completedAt ?? null,
      addedAt: input.addedAt ?? null,
      coverImageId,
      detailsJson: input.detailsJson ?? null,
      primarySource: input.primarySource,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: schema.mediaItems.id })
    .get();

  db.insert(schema.sourceRecords)
    .values({
      mediaItemId: inserted.id,
      source: input.source,
      externalId: input.externalId,
      externalUrl: input.externalUrl ?? null,
      status: input.status,
      ratingRaw: input.ratingRaw ?? null,
      platform: input.platform ?? null,
      storefront: input.storefront ?? null,
      rawJson: input.rawJson ? JSON.stringify(input.rawJson) : null,
      syncedAt: now,
    })
    .run();

  return inserted.id;
}

export function saveUserExtension(
  mediaItemId: number,
  patch: {
    customNotes?: string | null;
    tagsJson?: string | null;
    customRating?: number | null;
    extraPlaytimeMinutes?: number | null;
    customWatchedDate?: string | null;
    isFavorite?: boolean;
    isHidden?: boolean;
  },
): void {
  const db = getDb();
  const existing = db
    .select()
    .from(schema.userExtensions)
    .where(eq(schema.userExtensions.mediaItemId, mediaItemId))
    .get();
  const updatedAt = nowIso();
  if (existing) {
    db.update(schema.userExtensions)
      .set({
        customNotes: patch.customNotes === undefined ? existing.customNotes : patch.customNotes,
        tagsJson: patch.tagsJson === undefined ? existing.tagsJson : patch.tagsJson,
        customRating: patch.customRating === undefined ? existing.customRating : patch.customRating,
        extraPlaytimeMinutes:
          patch.extraPlaytimeMinutes === undefined ? existing.extraPlaytimeMinutes : patch.extraPlaytimeMinutes,
        customWatchedDate:
          patch.customWatchedDate === undefined ? existing.customWatchedDate : patch.customWatchedDate,
        isFavorite: patch.isFavorite === undefined ? existing.isFavorite : patch.isFavorite,
        isHidden: patch.isHidden === undefined ? existing.isHidden : patch.isHidden,
        updatedAt,
      })
      .where(eq(schema.userExtensions.id, existing.id))
      .run();
    return;
  }
  db.insert(schema.userExtensions)
    .values({
      mediaItemId,
      customNotes: patch.customNotes ?? null,
      tagsJson: patch.tagsJson ?? null,
      customRating: patch.customRating ?? null,
      extraPlaytimeMinutes: patch.extraPlaytimeMinutes ?? null,
      customWatchedDate: patch.customWatchedDate ?? null,
      isFavorite: patch.isFavorite ?? false,
      isHidden: patch.isHidden ?? false,
      updatedAt,
    })
    .run();
}
