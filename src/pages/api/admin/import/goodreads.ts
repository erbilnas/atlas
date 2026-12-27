import type { APIRoute } from "astro";
import { requireAdmin } from "../../../../lib/auth";
import { runSync } from "../../../../lib/sync";

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdmin(request, true);
  if (denied) return denied;

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "CSV file is required" }, { status: 400 });
  }
  const text = await file.text();
  const result = await runSync("goodreads", text);
  return Response.json(result);
};
