import { eq } from "drizzle-orm";
import type { APIRoute } from "astro";
import { getDb, schema } from "../../../../db";
import { requireAdmin } from "../../../../lib/auth";
import { decryptOauthPayload, deleteTraktTokens, revokeTraktToken } from "../../../../lib/oauth-tokens";

export const POST: APIRoute = async ({ request }) => {
  const denied = requireAdmin(request, true);
  if (denied) return denied;

  const row = getDb().select().from(schema.oauthTokens).where(eq(schema.oauthTokens.provider, "trakt")).get();
  if (row) {
    try {
      const payload = decryptOauthPayload(row);
      await revokeTraktToken(payload.access_token);
    } catch {
      // Best-effort revoke. The local row is still removed.
    }
  }
  deleteTraktTokens();
  return Response.json({ ok: true });
};
