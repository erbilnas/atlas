import type { APIRoute } from "astro";
import { requireAdmin } from "../../../../lib/auth";
import { getTraktConnectionStatus } from "../../../../lib/oauth-tokens";

export const GET: APIRoute = ({ request }) => {
  const denied = requireAdmin(request);
  if (denied) return denied;
  return Response.json(getTraktConnectionStatus());
};
