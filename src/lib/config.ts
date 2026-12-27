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
  traktUsername: () => env("TRAKT_USERNAME", "erbilnas"),
  tmdbApiKey: () => env("TMDB_API_KEY"),
  bggUsername: () => env("BGG_USERNAME", "mentalmynx"),
  bggApiToken: () => env("BGG_API_TOKEN"),
  tiyatrolarUsername: () => env("TIYATROLAR_USERNAME", "erbilnas"),
  githubClientId: () => env("GITHUB_CLIENT_ID"),
  githubClientSecret: () => env("GITHUB_CLIENT_SECRET"),
  githubAdminLogin: () => env("GITHUB_ADMIN_LOGIN", "erbilnas"),
  sessionSecret: () => env("SESSION_SECRET"),
  siteUrl: () => env("PUBLIC_SITE_URL", "http://localhost:3000"),
};
