import type { APIRoute } from "astro";
import { requireAdmin } from "../../../../lib/auth";
import { importTiyatrolarHtml } from "../../../../lib/connectors/tiyatrolar";
import { runRecordedJob } from "../../../../lib/sync";

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdmin(request, true);
  if (denied) return denied;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return Response.json({ error: "Expected { watchedHtml?, watchlistHtml? }" }, { status: 400 });
  }

  const body = payload as { watchedHtml?: unknown; watchlistHtml?: unknown };
  if (body.watchedHtml !== undefined && typeof body.watchedHtml !== "string") {
    return Response.json({ error: "watchedHtml must be a string" }, { status: 400 });
  }
  if (body.watchlistHtml !== undefined && typeof body.watchlistHtml !== "string") {
    return Response.json({ error: "watchlistHtml must be a string" }, { status: 400 });
  }

  const watchedHtml = typeof body.watchedHtml === "string" ? body.watchedHtml : "";
  const watchlistHtml = typeof body.watchlistHtml === "string" ? body.watchlistHtml : "";
  if (!watchedHtml.trim() && !watchlistHtml.trim()) {
    return Response.json({ error: "watchedHtml or watchlistHtml is required" }, { status: 400 });
  }

  const recorded = await runRecordedJob("tiyatrolar", () => importTiyatrolarHtml({ watchedHtml, watchlistHtml }));
  if (recorded.status === "failed") {
    return Response.json({ error: recorded.message ?? "Import failed" }, { status: 500 });
  }

  return Response.json({
    status: "success",
    processed: recorded.processed,
    upserted: recorded.upserted,
  });
};
