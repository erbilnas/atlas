import type { APIRoute } from "astro";
import {
  clearTraktPkceCookie,
  clearTraktStateCookie,
  readCookie,
  requireAdmin,
  timingSafeEqualString,
} from "../../../../lib/auth";
import { requestIsHttps, traktOauthCallbackUrl } from "../../../../lib/config";
import {
  exchangeTraktAuthorizationCode,
  fetchTraktUsername,
  saveTraktTokens,
} from "../../../../lib/oauth-tokens";

function redirectAdmin(result: "connected" | "error", secure: boolean): Response {
  const headers = new Headers({ Location: `/admin?trakt=${result}` });
  headers.append("Set-Cookie", clearTraktStateCookie(secure));
  headers.append("Set-Cookie", clearTraktPkceCookie(secure));
  return new Response(null, { status: 302, headers });
}

export const GET: APIRoute = async ({ url, request }) => {
  const denied = requireAdmin(request);
  if (denied) return denied;

  const secure = requestIsHttps(request, url);
  const cookie = request.headers.get("cookie");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expected = readCookie(cookie, "atlas_trakt_state");
  const verifier = readCookie(cookie, "atlas_trakt_pkce");

  if (!code || !state || !expected || !verifier || !timingSafeEqualString(state, expected)) {
    return redirectAdmin("error", secure);
  }

  try {
    const redirectUri = traktOauthCallbackUrl(url);
    const tokens = await exchangeTraktAuthorizationCode(code, redirectUri, verifier);
    const username = await fetchTraktUsername(tokens.access_token);
    saveTraktTokens({ ...tokens, redirect_uri: redirectUri }, username);
    return redirectAdmin("connected", secure);
  } catch {
    return redirectAdmin("error", secure);
  }
};
