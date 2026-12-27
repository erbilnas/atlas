import { randomBytes } from "node:crypto";
import type { APIRoute } from "astro";
import { githubAuthorizeUrl } from "../../../lib/auth";
import { config } from "../../../lib/config";

export const GET: APIRoute = ({ url }) => {
  if (!config.githubClientId() || !config.githubClientSecret()) {
    return new Response("GitHub OAuth is not configured.", { status: 503 });
  }
  const state = randomBytes(16).toString("hex");
  const redirectUri = `${url.origin}/api/auth/callback`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: githubAuthorizeUrl(state, redirectUri),
      "Set-Cookie": `atlas_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`,
    },
  });
};
