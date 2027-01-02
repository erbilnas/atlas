import { mkdirSync } from "node:fs";
import path from "node:path";

function env(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

export function getDataDir(): string {
  const dir = path.resolve(env("ATLAS_DATA_DIR", "./data"));
  mkdirSync(dir, { recursive: true });
  mkdirSync(path.join(dir, "images"), { recursive: true });
  return dir;
}

export function getDbPath(): string {
  return path.join(getDataDir(), "atlas.db");
}

export function getImagesDir(): string {
  return path.join(getDataDir(), "images");
}

export const config = {
  hltbUserId: () => env("HLTB_USER_ID", "82755"),
  exophasePlayerId: () => env("EXOPHASE_PLAYER_ID", "2157899"),
  traktClientId: () => env("TRAKT_CLIENT_ID"),
  traktClientSecret: () => env("TRAKT_CLIENT_SECRET"),
  traktUsername: () => env("TRAKT_USERNAME", "erbilnas"),
  tmdbApiKey: () => env("TMDB_API_KEY"),
  bggUsername: () => env("BGG_USERNAME", "mentalmynx"),
  bggApiToken: () => env("BGG_API_TOKEN"),
  tiyatrolarUsername: () => env("TIYATROLAR_USERNAME", "erbilnas"),
  steamId: () => env("STEAM_ID", "76561198056922244"),
  steamApiKey: () => env("STEAM_API_KEY"),
  googleBooksApiKey: () => env("GOOGLE_BOOKS_API_KEY"),
  githubClientId: () => env("GITHUB_CLIENT_ID"),
  githubClientSecret: () => env("GITHUB_CLIENT_SECRET"),
  githubAdminLogin: () => env("GITHUB_ADMIN_LOGIN", "erbilnas"),
  sessionSecret: () => env("SESSION_SECRET"),
  siteUrl: () => env("PUBLIC_SITE_URL", "http://localhost:3000"),
  configuredSiteUrl: () => {
    const value = process.env.PUBLIC_SITE_URL?.trim();
    return value ? value.replace(/\/+$/, "") : null;
  },
};

export function oauthCallbackUrl(requestUrl: URL): string {
  const base = config.configuredSiteUrl() ?? requestUrl.origin;
  return `${base}/api/auth/callback`;
}

export function traktOauthCallbackUrl(requestUrl?: URL): string {
  const base = config.configuredSiteUrl() ?? requestUrl?.origin ?? config.siteUrl().replace(/\/+$/, "");
  return `${base}/api/admin/trakt/callback`;
}

export function traktOauthConfigured(): boolean {
  return Boolean(config.traktClientId() && config.traktClientSecret());
}

export function requestIsHttps(request: Request, url?: URL): boolean {
  const configured = config.configuredSiteUrl();
  if (configured?.startsWith("https://")) return true;
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded === "https") return true;
  const protocol = url?.protocol ?? new URL(request.url).protocol;
  return protocol === "https:";
}
