import type { APIRoute } from "astro";
import { clearOauthStateCookie, createSessionCookie } from "../../../lib/auth";
import { config, oauthCallbackUrl, requestIsHttps } from "../../../lib/config";

export const GET: APIRoute = async ({ url, request }) => {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookie = request.headers.get("cookie") ?? "";
  const expected = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("atlas_oauth_state="))
    ?.slice("atlas_oauth_state=".length);

  if (!code || !state || !expected || state !== expected) {
    return new Response("Invalid OAuth state.", { status: 400 });
  }

  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: config.githubClientId(),
      client_secret: config.githubClientSecret(),
      code,
      redirect_uri: oauthCallbackUrl(url),
    }),
  });
  const tokenJson = (await tokenResponse.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    return new Response("GitHub token exchange failed.", { status: 401 });
  }

  const userResponse = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "atlas-media-hub",
    },
  });
  const user = (await userResponse.json()) as { login?: string };
  if (!user.login || user.login !== config.githubAdminLogin()) {
    return new Response("This GitHub account is not allowed to administer Atlas.", { status: 403 });
  }

  const secure = requestIsHttps(request, url);
  const headers = new Headers({ Location: "/admin" });
  headers.append("Set-Cookie", createSessionCookie(user.login, secure));
  headers.append("Set-Cookie", clearOauthStateCookie(secure));
  return new Response(null, { status: 302, headers });
};
