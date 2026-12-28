import type { APIRoute } from "astro";
import { searchPublicItems } from "../../lib/queries";
import { sanitizeSearchQuery } from "../../lib/search";

export const GET: APIRoute = ({ url }) => {
  const query = sanitizeSearchQuery(url.searchParams.get("q"));
  return new Response(JSON.stringify(searchPublicItems(query)), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
};
