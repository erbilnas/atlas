import { randomBytes } from "node:crypto";
import type { APIRoute } from "astro";
import {
  createTraktPkceCookie,
  createTraktStateCookie,
  requireAdmin,
} from "../../../../lib/auth";
import { requestIsHttps, traktOauthCallbackUrl, traktOauthConfigured } from "../../../../lib/config";
import { traktAuthorizeUrl } from "../../../../lib/oauth-tokens";
import { createPkcePair } from "../../../../lib/pkce";

export const GET: APIRoute = ({ url, request }) => {
  const denied = requireAdmin(request);
  if (denied) return denied;

  if (!traktOauthConfigured()) {
    return new Response("Trakt OAuth is not configured. Set TRAKT_CLIENT_ID and TRAKT_CLIENT_SECRET.", {
      status: 503,
    });
  }

  const state = randomBytes(16).toString("hex");
  const pkce = createPkcePair();
  const redirectUri = traktOauthCallbackUrl(url);
  const secure = requestIsHttps(request, url);
  const headers = new Headers({
    Location: traktAuthorizeUrl(state, redirectUri, pkce.challenge),
  });
  headers.append("Set-Cookie", createTraktStateCookie(state, secure));
  headers.append("Set-Cookie", createTraktPkceCookie(pkce.verifier, secure));
  return new Response(null, { status: 302, headers });
};
