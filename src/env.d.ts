/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly ATLAS_DATA_DIR?: string;
  readonly HLTB_USER_ID?: string;
  readonly EXOPHASE_PLAYER_ID?: string;
  readonly TRAKT_CLIENT_ID?: string;
  readonly TRAKT_CLIENT_SECRET?: string;
  readonly TRAKT_USERNAME?: string;
  readonly TMDB_API_KEY?: string;
  readonly BGG_USERNAME?: string;
  readonly BGG_API_TOKEN?: string;
  readonly TIYATROLAR_USERNAME?: string;
  readonly STEAM_ID?: string;
  readonly STEAM_API_KEY?: string;
  readonly GOOGLE_BOOKS_API_KEY?: string;
  readonly ATLAS_SYNC_SCHEDULE?: string;
  readonly ATLAS_SYNC_INTERVAL_HOURS?: string;
  readonly GITHUB_CLIENT_ID?: string;
  readonly GITHUB_CLIENT_SECRET?: string;
  readonly GITHUB_ADMIN_LOGIN?: string;
  readonly SESSION_SECRET?: string;
  readonly PUBLIC_SITE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
