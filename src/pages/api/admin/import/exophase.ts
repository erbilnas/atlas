import type { APIRoute } from "astro";
import { requireAdmin } from "../../../../lib/auth";
import { importExophasePayload, validateExophaseImportPayload } from "../../../../lib/connectors/exophase";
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

  const invalid = validateExophaseImportPayload(payload);
  if (invalid) {
    return Response.json({ error: invalid }, { status: 400 });
  }

  let imported = { processed: 0, upserted: 0, linked: 0 };
  const recorded = await runRecordedJob("exophase", async () => {
    imported = await importExophasePayload(payload);
    return imported;
  });
  if (recorded.status === "failed") {
    return Response.json({ error: recorded.message ?? "Import failed" }, { status: 500 });
  }

  return Response.json({
    status: "success",
    processed: imported.processed,
    upserted: imported.upserted,
    linked: imported.linked,
  });
};
