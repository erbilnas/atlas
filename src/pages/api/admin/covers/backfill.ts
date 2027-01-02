import type { APIRoute } from "astro";
import { requireAdmin } from "../../../../lib/auth";
import { COVER_BACKFILL_ADMIN_LIMIT, backfillBookCovers } from "../../../../lib/cover-backfill";
import { isSyncRunning, withSyncLock } from "../../../../lib/sync";

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdmin(request, true);
  if (denied) return denied;
  if (isSyncRunning()) {
    return Response.json({ error: "A sync is already running" }, { status: 409 });
  }

  const result = await withSyncLock(() => backfillBookCovers({ force: true, limit: COVER_BACKFILL_ADMIN_LIMIT }));
  return Response.json({
    status: "success",
    processed: result.processed,
    found: result.found,
    stillMissing: result.stillMissing,
    skippedBackoff: result.skippedBackoff,
    remaining: result.remaining,
    capped: result.capped,
  });
};
