import type { APIRoute } from "astro";
import { healthSnapshot } from "../../lib/queries";

export const GET: APIRoute = () => {
  return new Response(JSON.stringify(healthSnapshot()), {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
};
