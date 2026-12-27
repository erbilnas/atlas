import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, getSqlite, schema } from "../db";
import { config, traktOauthCallbackUrl, traktOauthConfigured } from "./config";

export type OauthTokenPayload = {
  access_token: string;
  refresh_token: string;
  created_at: number;
  expires_in: number;
  redirect_uri?: string;
};

export type EncryptedBlob = {
  ciphertext: string;
  iv: string;
  tag: string;
};

export type TraktConnectionStatus = {
  configured: boolean;
  connected: boolean;
  username: string | null;
  expiresAt: string | null;
};

const TRAKT_PROVIDER = "trakt";
const REFRESH_WINDOW_MS = 24 * 60 * 60 * 1000;
const TRAKT_TOKEN_URL = "https://auth.trakt.tv/oauth/token";
const TRAKT_REVOKE_URL = "https://auth.trakt.tv/oauth/revoke";

let refreshInFlight: Promise<string | null> | null = null;
let warnedShortSessionSecret = false;
const MIN_SESSION_SECRET_LENGTH = 32;

function oauthKey(): Buffer {
  const secret = config.sessionSecret();
  if (!secret) {
    throw new Error("SESSION_SECRET is not configured");
  }
  if (
    !warnedShortSessionSecret &&
    secret.length < MIN_SESSION_SECRET_LENGTH &&
    traktOauthConfigured()
  ) {
    warnedShortSessionSecret = true;
    console.warn("SESSION_SECRET is shorter than 32 characters. Use a long random value before connecting Trakt.");
  }
  return createHash("sha256").update(`atlas:oauth:${secret}`).digest();
}

export function encryptOauthPayload(payload: OauthTokenPayload): EncryptedBlob {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", oauthKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptOauthPayload(blob: EncryptedBlob): OauthTokenPayload {
  const decipher = createDecipheriv("aes-256-gcm", oauthKey(), Buffer.from(blob.iv, "base64"));
  decipher.setAuthTag(Buffer.from(blob.tag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
  const parsed = JSON.parse(plaintext) as Partial<OauthTokenPayload>;
  if (
    typeof parsed.access_token !== "string" ||
    typeof parsed.refresh_token !== "string" ||
    typeof parsed.created_at !== "number" ||
    typeof parsed.expires_in !== "number"
  ) {
    throw new Error("Stored OAuth token payload is invalid");
  }
  return {
    access_token: parsed.access_token,
    refresh_token: parsed.refresh_token,
    created_at: parsed.created_at,
    expires_in: parsed.expires_in,
    ...(typeof parsed.redirect_uri === "string" && parsed.redirect_uri ? { redirect_uri: parsed.redirect_uri } : {}),
  };
}

function expiresAtIso(payload: OauthTokenPayload): string {
  return new Date((payload.created_at + payload.expires_in) * 1000).toISOString();
}

function readTraktRow() {
  return getDb().select().from(schema.oauthTokens).where(eq(schema.oauthTokens.provider, TRAKT_PROVIDER)).get();
}

export function saveTraktTokens(payload: OauthTokenPayload, username: string | null): void {
  getDb();
  const encrypted = encryptOauthPayload(payload);
  const updatedAt = new Date().toISOString();
  const expiresAt = expiresAtIso(payload);
  getSqlite()
    .prepare(
      `INSERT INTO oauth_tokens (provider, ciphertext, iv, tag, username, expires_at, updated_at)
       VALUES (@provider, @ciphertext, @iv, @tag, @username, @expiresAt, @updatedAt)
       ON CONFLICT(provider) DO UPDATE SET
         ciphertext = excluded.ciphertext,
         iv = excluded.iv,
         tag = excluded.tag,
         username = excluded.username,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`,
    )
    .run({
      provider: TRAKT_PROVIDER,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      tag: encrypted.tag,
      username,
      expiresAt,
      updatedAt,
    });
}

function persistRotatedTokensIfCurrent(
  expectedUpdatedAt: string,
  expectedCiphertext: string,
  payload: OauthTokenPayload,
  username: string | null,
): boolean {
  getDb();
  const encrypted = encryptOauthPayload(payload);
  const result = getSqlite()
    .prepare(
      `UPDATE oauth_tokens
       SET ciphertext = @ciphertext,
           iv = @iv,
           tag = @tag,
           username = @username,
           expires_at = @expiresAt,
           updated_at = @updatedAt
       WHERE provider = @provider
         AND updated_at = @expectedUpdatedAt
         AND ciphertext = @expectedCiphertext`,
    )
    .run({
      provider: TRAKT_PROVIDER,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      tag: encrypted.tag,
      username,
      expiresAt: expiresAtIso(payload),
      updatedAt: new Date().toISOString(),
      expectedUpdatedAt,
      expectedCiphertext,
    });
  return result.changes === 1;
}

export function deleteTraktTokens(): void {
  getDb().delete(schema.oauthTokens).where(eq(schema.oauthTokens.provider, TRAKT_PROVIDER)).run();
}

export function readStoredTraktTokens(): OauthTokenPayload | null {
  const row = readTraktRow();
  if (!row) return null;
  try {
    return decryptOauthPayload(row);
  } catch {
    return null;
  }
}

export function getTraktConnectionStatus(): TraktConnectionStatus {
  const configured = traktOauthConfigured();
  const row = readTraktRow();
  if (!row) {
    return { configured, connected: false, username: null, expiresAt: null };
  }
  try {
    decryptOauthPayload(row);
  } catch {
    return { configured, connected: false, username: null, expiresAt: null };
  }
  return {
    configured,
    connected: true,
    username: row.username,
    expiresAt: row.expiresAt,
  };
}

function parseTokenResponse(json: unknown): OauthTokenPayload {
  if (!json || typeof json !== "object") {
    throw new Error("Trakt token response was invalid");
  }
  const body = json as Record<string, unknown>;
  if (typeof body.access_token !== "string" || typeof body.refresh_token !== "string") {
    throw new Error("Trakt token response was invalid");
  }
  const createdAt = typeof body.created_at === "number" ? body.created_at : Math.floor(Date.now() / 1000);
  const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 7 * 24 * 60 * 60;
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    created_at: createdAt,
    expires_in: expiresIn,
  };
}

function refreshRedirectUri(payload: OauthTokenPayload): string {
  return payload.redirect_uri || traktOauthCallbackUrl();
}

async function postTraktOauth(url: string, body: Record<string, string>): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": "atlas-media-hub",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error("Trakt OAuth request failed");
  }
  return response.json();
}

export async function exchangeTraktAuthorizationCode(
  code: string,
  redirectUri: string,
  codeVerifier: string,
): Promise<OauthTokenPayload> {
  const json = await postTraktOauth(TRAKT_TOKEN_URL, {
    grant_type: "authorization_code",
    code,
    client_id: config.traktClientId(),
    client_secret: config.traktClientSecret(),
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });
  return parseTokenResponse(json);
}

export async function refreshTraktTokens(
  refreshToken: string,
  redirectUri = traktOauthCallbackUrl(),
): Promise<OauthTokenPayload> {
  const json = await postTraktOauth(TRAKT_TOKEN_URL, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: config.traktClientId(),
    client_secret: config.traktClientSecret(),
    redirect_uri: redirectUri,
  });
  return parseTokenResponse(json);
}

export async function revokeTraktToken(accessToken: string): Promise<void> {
  try {
    await postTraktOauth(TRAKT_REVOKE_URL, {
      token: accessToken,
      client_id: config.traktClientId(),
      client_secret: config.traktClientSecret(),
    });
  } catch {
    // Best-effort revoke. Local disconnect still proceeds.
  }
}

export async function fetchTraktUsername(accessToken: string): Promise<string | null> {
  const response = await fetch("https://api.trakt.tv/users/me", {
    headers: {
      "Content-Type": "application/json",
      "trakt-api-version": "2",
      "trakt-api-key": config.traktClientId(),
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": "atlas-media-hub",
    },
  });
  if (!response.ok) return null;
  const json = (await response.json()) as { username?: string; user?: { username?: string } };
  return json.username ?? json.user?.username ?? null;
}

function tokenExpiryMs(payload: OauthTokenPayload, expiresAt: string | null): number {
  return expiresAt ? Date.parse(expiresAt) : (payload.created_at + payload.expires_in) * 1000;
}

function tokenNeedsRefresh(payload: OauthTokenPayload, expiresAt: string | null): boolean {
  const expiryMs = tokenExpiryMs(payload, expiresAt);
  if (!Number.isFinite(expiryMs)) return true;
  return expiryMs - Date.now() <= REFRESH_WINDOW_MS;
}

function tokenExpired(payload: OauthTokenPayload, expiresAt: string | null): boolean {
  const expiryMs = tokenExpiryMs(payload, expiresAt);
  return !Number.isFinite(expiryMs) || expiryMs <= Date.now();
}

function usableAccessToken(payload: OauthTokenPayload, expiresAt: string | null): string | null {
  return tokenExpired(payload, expiresAt) ? null : payload.access_token;
}

async function refreshAndPersist(force = false): Promise<string | null> {
  const row = readTraktRow();
  if (!row) return null;
  let payload: OauthTokenPayload;
  try {
    payload = decryptOauthPayload(row);
  } catch {
    return null;
  }
  if (!force && !tokenNeedsRefresh(payload, row.expiresAt)) {
    return payload.access_token;
  }
  try {
    const rotated = await refreshTraktTokens(payload.refresh_token, refreshRedirectUri(payload));
    if (payload.redirect_uri) rotated.redirect_uri = payload.redirect_uri;
    const persisted = persistRotatedTokensIfCurrent(row.updatedAt, row.ciphertext, rotated, row.username);
    if (persisted) return rotated.access_token;
    const current = readTraktRow();
    if (!current) return null;
    try {
      const currentPayload = decryptOauthPayload(current);
      return usableAccessToken(currentPayload, current.expiresAt);
    } catch {
      return null;
    }
  } catch {
    const fallback = usableAccessToken(payload, row.expiresAt);
    if (fallback) {
      console.warn("Trakt token refresh failed; continuing with the current access token.");
      return fallback;
    }
    console.warn("Trakt token refresh failed and the access token has expired. Reconnect Trakt from /admin.");
    return null;
  }
}

async function withRefreshLock(force: boolean): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = refreshAndPersist(force).finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

export async function getValidTraktAccessToken(): Promise<string | null> {
  const row = readTraktRow();
  if (!row) return null;
  let payload: OauthTokenPayload;
  try {
    payload = decryptOauthPayload(row);
  } catch {
    return null;
  }
  if (!tokenNeedsRefresh(payload, row.expiresAt)) {
    return payload.access_token;
  }
  return withRefreshLock(false);
}

export async function forceRefreshTraktAccessToken(): Promise<string | null> {
  return withRefreshLock(true);
}

export function traktAuthorizeUrl(state: string, redirectUri: string, codeChallenge: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.traktClientId(),
    redirect_uri: redirectUri,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return `https://auth.trakt.tv/oauth/authorize?${params.toString()}`;
}
