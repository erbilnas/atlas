import type { APIRoute } from "astro";
import { requireAdmin } from "../../../../lib/auth";
import { COVER_BACKFILL_ADMIN_LIMIT } from "../../../../lib/cover-backfill";
import {
  adminCoverBackfillCoolingDown,
  getCoverBackfillJobStatus,
  startCoverBackfillJob,
} from "../../../../lib/cover-backfill-job";

export const GET: APIRoute = async ({ request }) => {
  const denied = requireAdmin(request);
  if (denied) return denied;
  return Response.json(getCoverBackfillJobStatus());
};

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdmin(request, true);
  if (denied) return denied;
  if (getCoverBackfillJobStatus().running) {
    return Response.json({ error: "A cover backfill is already running" }, { status: 409 });
  }
  if (adminCoverBackfillCoolingDown()) {
    return Response.json({ error: "Cover backfill is cooling down" }, { status: 429 });
  }

  const started = startCoverBackfillJob({ force: true, limit: COVER_BACKFILL_ADMIN_LIMIT });
  if (!started.started) {
    return Response.json({ error: "A cover backfill is already running" }, { status: 409 });
  }
  return Response.json({ status: "accepted", ...started.status }, { status: 202 });
};
