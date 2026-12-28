import type { APIRoute } from "astro";
import { requireAdmin } from "../../../lib/auth";
import { isSyncRunning, runAllSyncs, runSync, syncSources, type SyncSource } from "../../../lib/sync";

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdmin(request, true);
  if (denied) return denied;

  const body = (await request.json().catch(() => ({}))) as { source?: string };
  if (body.source && body.source !== "all" && (!syncSources.includes(body.source as SyncSource) || body.source === "goodreads")) {
    return Response.json({ error: "Unknown source" }, { status: 400 });
  }
  if (isSyncRunning()) {
    return Response.json({ error: "A sync is already running" }, { status: 409 });
  }
  if (!body.source || body.source === "all") {
    const results = await runAllSyncs();
    return Response.json({ results });
  }
  const result = await runSync(body.source as SyncSource);
  return Response.json(result);
};
