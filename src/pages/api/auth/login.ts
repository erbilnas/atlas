import { randomBytes } from "node:crypto";
import type { APIRoute } from "astro";
import { createOauthStateCookie, githubAuthorizeUrl } from "../../../lib/auth";
import { config, oauthCallbackUrl, requestIsHttps } from "../../../lib/config";

export const GET: APIRoute = ({ url, request }) => {
  if (!config.githubClientId() || !config.githubClientSecret()) {
    return new Response("GitHub OAuth is not configured.", { status: 503 });
  }
  const state = randomBytes(16).toString("hex");
  const redirectUri = oauthCallbackUrl(url);
  return new Response(null, {
    status: 302,
    headers: {
      Location: githubAuthorizeUrl(state, redirectUri),
      "Set-Cookie": createOauthStateCookie(state, requestIsHttps(request, url)),
    },
  });
};
