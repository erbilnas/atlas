import { eq } from "drizzle-orm";
import type { APIRoute } from "astro";
import { getDb, schema } from "../../../db";
import { requireAdmin } from "../../../lib/auth";
import { saveUserExtension } from "../../../lib/store";

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdmin(request, true);
  if (denied) return denied;

  let body: {
    mediaItemId?: number;
    customNotes?: string;
    tags?: string;
    extraPlaytimeMinutes?: number | null;
    customWatchedDate?: string | null;
    isFavorite?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || !Number.isInteger(body.mediaItemId) || (body.mediaItemId ?? 0) <= 0) {
    return Response.json({ error: "mediaItemId is required" }, { status: 400 });
  }

  const mediaItemId = body.mediaItemId as number;
  const item = getDb().select({ id: schema.mediaItems.id }).from(schema.mediaItems).where(eq(schema.mediaItems.id, mediaItemId)).get();
  if (!item) {
    return Response.json({ error: "Unknown mediaItemId" }, { status: 400 });
  }

  if (body.tags !== undefined && typeof body.tags !== "string") {
    return Response.json({ error: "tags must be a string" }, { status: 400 });
  }

  const tags = (body.tags ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);

  saveUserExtension(mediaItemId, {
    customNotes: body.customNotes ?? null,
    tagsJson: JSON.stringify(tags),
    extraPlaytimeMinutes: body.extraPlaytimeMinutes ?? null,
    customWatchedDate: body.customWatchedDate ?? null,
    isFavorite: Boolean(body.isFavorite),
  });

  return Response.json({ ok: true });
};
