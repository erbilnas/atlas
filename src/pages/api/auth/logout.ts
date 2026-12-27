import type { APIRoute } from "astro";
import { clearSessionCookie } from "../../../lib/auth";
import { requestIsHttps } from "../../../lib/config";

export const GET: APIRoute = ({ request, url }) => {
  return new Response(null, {
    status: 302,
    headers: {
      Location: "/",
      "Set-Cookie": clearSessionCookie(requestIsHttps(request, url)),
    },
  });
};

export const POST: APIRoute = GET;
