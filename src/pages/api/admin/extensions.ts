import type { APIRoute } from "astro";
import { requireAdmin } from "../../../lib/auth";
import { saveUserExtension } from "../../../lib/store";

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdmin(request, true);
  if (denied) return denied;

  const body = (await request.json()) as {
    mediaItemId?: number;
    customNotes?: string;
    tags?: string;
    extraPlaytimeMinutes?: number | null;
    customWatchedDate?: string | null;
    isFavorite?: boolean;
  };
  if (!body.mediaItemId) {
    return Response.json({ error: "mediaItemId is required" }, { status: 400 });
  }

  const tags = (body.tags ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);

  saveUserExtension(body.mediaItemId, {
    customNotes: body.customNotes ?? null,
    tagsJson: JSON.stringify(tags),
    extraPlaytimeMinutes: body.extraPlaytimeMinutes ?? null,
    customWatchedDate: body.customWatchedDate ?? null,
    isFavorite: Boolean(body.isFavorite),
  });

  return Response.json({ ok: true });
};
