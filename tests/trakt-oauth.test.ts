import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as traktCallback } from "../src/pages/api/admin/trakt/callback";
import { POST as traktDisconnect } from "../src/pages/api/admin/trakt/disconnect";
import { GET as traktLogin } from "../src/pages/api/admin/trakt/login";
import { GET as traktStatus } from "../src/pages/api/admin/trakt/status";
import { createSessionCookie, createTraktPkceCookie, createTraktStateCookie } from "../src/lib/auth";
import { syncTrakt } from "../src/lib/connectors/trakt";
import {
  decryptOauthPayload,
  deleteTraktTokens,
  encryptOauthPayload,
  getValidTraktAccessToken,
  readStoredTraktTokens,
  saveTraktTokens,
  type OauthTokenPayload,
} from "../src/lib/oauth-tokens";
import { createPkcePair } from "../src/lib/pkce";
import { getDb, schema } from "../src/db";

const sampleTokens: OauthTokenPayload = {
  access_token: "access-one",
  refresh_token: "refresh-one",
  created_at: Math.floor(Date.now() / 1000),
  expires_in: 7 * 24 * 60 * 60,
};

function adminCookie(): string {
  return createSessionCookie("erbilnas").split(";")[0] ?? "";
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "X-Pagination-Page-Count": "1" },
  });
}

describe("Trakt OAuth token crypto", () => {
  afterEach(() => {
    deleteTraktTokens();
  });

  it("round-trips an AES-256-GCM payload", () => {
    const blob = encryptOauthPayload(sampleTokens);
    expect(blob.ciphertext).not.toContain(sampleTokens.access_token);
    expect(decryptOauthPayload(blob)).toEqual(sampleTokens);
  });

  it("rejects a tampered ciphertext, iv, or tag", () => {
    const blob = encryptOauthPayload(sampleTokens);
    expect(() => decryptOauthPayload({ ...blob, ciphertext: `${blob.ciphertext.slice(0, -2)}aa` })).toThrow();
    expect(() => decryptOauthPayload({ ...blob, iv: Buffer.from("0".repeat(12)).toString("base64") })).toThrow();
    expect(() => decryptOauthPayload({ ...blob, tag: Buffer.from("1".repeat(16)).toString("base64") })).toThrow();
  });
});

describe("Trakt token refresh rotation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TRAKT_CLIENT_ID;
    delete process.env.TRAKT_CLIENT_SECRET;
    deleteTraktTokens();
  });

  it("refreshes tokens that expire within 24 hours and stores the rotated refresh token", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    saveTraktTokens(
      {
        access_token: "stale-access",
        refresh_token: "refresh-one",
        created_at: Math.floor(Date.now() / 1000) - 6 * 24 * 60 * 60,
        expires_in: 7 * 24 * 60 * 60,
      },
      "erbilnas",
    );

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://auth.trakt.tv/oauth/token");
      const body = JSON.parse(String(init?.body)) as { grant_type?: string; refresh_token?: string };
      expect(body.grant_type).toBe("refresh_token");
      expect(body.refresh_token).toBe("refresh-one");
      return jsonResponse({
        access_token: "fresh-access",
        refresh_token: "refresh-two",
        created_at: Math.floor(Date.now() / 1000),
        expires_in: 7 * 24 * 60 * 60,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(getValidTraktAccessToken()).resolves.toBe("fresh-access");
    expect(readStoredTraktTokens()).toEqual(
      expect.objectContaining({
        access_token: "fresh-access",
        refresh_token: "refresh-two",
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a still-valid access token when refresh fails", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    saveTraktTokens(
      {
        access_token: "still-valid-access",
        refresh_token: "refresh-one",
        created_at: Math.floor(Date.now() / 1000) - (7 * 24 * 60 * 60 - 12 * 60 * 60),
        expires_in: 7 * 24 * 60 * 60,
      },
      "erbilnas",
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "invalid_grant" }, 400)),
    );

    await expect(getValidTraktAccessToken()).resolves.toBe("still-valid-access");
    expect(readStoredTraktTokens()?.access_token).toBe("still-valid-access");
  });

  it("returns null when an expired token cannot be refreshed", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    saveTraktTokens(
      {
        access_token: "expired-access",
        refresh_token: "refresh-one",
        created_at: Math.floor(Date.now() / 1000) - 8 * 24 * 60 * 60,
        expires_in: 7 * 24 * 60 * 60,
      },
      "erbilnas",
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "invalid_grant" }, 400)),
    );

    await expect(getValidTraktAccessToken()).resolves.toBeNull();
    expect(readStoredTraktTokens()?.access_token).toBe("expired-access");
  });

  it("does not restore tokens if Trakt is disconnected during an in-flight refresh", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    saveTraktTokens(
      {
        access_token: "stale-access",
        refresh_token: "refresh-one",
        created_at: Math.floor(Date.now() / 1000) - 6 * 24 * 60 * 60,
        expires_in: 7 * 24 * 60 * 60,
      },
      "erbilnas",
    );

    let releaseRefresh: ((value: Response) => void) | undefined;
    const refreshStarted = new Promise<void>((resolve) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(() => {
          resolve();
          return new Promise<Response>((release) => {
            releaseRefresh = release;
          });
        }),
      );
    });

    const tokenPromise = getValidTraktAccessToken();
    await refreshStarted;
    deleteTraktTokens();
    releaseRefresh?.(
      jsonResponse({
        access_token: "fresh-access",
        refresh_token: "refresh-two",
        created_at: Math.floor(Date.now() / 1000),
        expires_in: 7 * 24 * 60 * 60,
      }),
    );

    await expect(tokenPromise).resolves.toBeNull();
    expect(readStoredTraktTokens()).toBeNull();
  });

  it("sends the connect-time redirect URI when refreshing", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    saveTraktTokens(
      {
        access_token: "stale-access",
        refresh_token: "refresh-one",
        created_at: Math.floor(Date.now() / 1000) - 6 * 24 * 60 * 60,
        expires_in: 7 * 24 * 60 * 60,
        redirect_uri: "https://atlas.erbilnas.com/api/admin/trakt/callback",
      },
      "erbilnas",
    );

    const fetchMock = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { redirect_uri?: string };
      expect(body.redirect_uri).toBe("https://atlas.erbilnas.com/api/admin/trakt/callback");
      return jsonResponse({
        access_token: "fresh-access",
        refresh_token: "refresh-two",
        created_at: Math.floor(Date.now() / 1000),
        expires_in: 7 * 24 * 60 * 60,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(getValidTraktAccessToken()).resolves.toBe("fresh-access");
    expect(readStoredTraktTokens()?.redirect_uri).toBe("https://atlas.erbilnas.com/api/admin/trakt/callback");
  });
});

describe("Trakt OAuth routes", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TRAKT_CLIENT_ID;
    delete process.env.TRAKT_CLIENT_SECRET;
    delete process.env.PUBLIC_SITE_URL;
    deleteTraktTokens();
  });

  it("rejects login, callback, status, and disconnect without an admin session", async () => {
    expect((await traktLogin({ request: new Request("http://localhost:3000/api/admin/trakt/login"), url: new URL("http://localhost:3000/api/admin/trakt/login") } as never)).status).toBe(401);
    expect((await traktCallback({ request: new Request("http://localhost:3000/api/admin/trakt/callback"), url: new URL("http://localhost:3000/api/admin/trakt/callback") } as never)).status).toBe(401);
    expect((await traktStatus({ request: new Request("http://localhost:3000/api/admin/trakt/status") } as never)).status).toBe(401);
    expect((await traktDisconnect({ request: new Request("http://localhost:3000/api/admin/trakt/disconnect", { method: "POST" }) } as never)).status).toBe(401);
  });

  it("returns 503 from login when Trakt OAuth is not configured", async () => {
    const response = await traktLogin({
      request: new Request("http://localhost:3000/api/admin/trakt/login", { headers: { cookie: adminCookie() } }),
      url: new URL("http://localhost:3000/api/admin/trakt/login"),
    } as never);
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("TRAKT_CLIENT_SECRET");
  });

  it("starts the OAuth redirect with state and PKCE cookies", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    process.env.PUBLIC_SITE_URL = "https://atlas.erbilnas.com";

    const response = await traktLogin({
      request: new Request("https://atlas.erbilnas.com/api/admin/trakt/login", {
        headers: { cookie: adminCookie() },
      }),
      url: new URL("https://atlas.erbilnas.com/api/admin/trakt/login"),
    } as never);

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("Location") ?? "");
    expect(location.origin + location.pathname).toBe("https://auth.trakt.tv/oauth/authorize");
    expect(location.searchParams.get("redirect_uri")).toBe("https://atlas.erbilnas.com/api/admin/trakt/callback");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("state")).toBeTruthy();
    const cookies = response.headers.getSetCookie();
    expect(cookies.some((cookie) => cookie.startsWith("atlas_trakt_state=") && cookie.includes("HttpOnly") && cookie.includes("Secure"))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith("atlas_trakt_pkce="))).toBe(true);
  });

  it("rejects a callback whose state does not match the cookie", async () => {
    const cookie = `${adminCookie()}; ${createTraktStateCookie("expected-state").split(";")[0]}; ${createTraktPkceCookie("verifier").split(";")[0]}`;
    const response = await traktCallback({
      request: new Request("http://localhost:3000/api/admin/trakt/callback?code=abc&state=other-state", {
        headers: { cookie },
      }),
      url: new URL("http://localhost:3000/api/admin/trakt/callback?code=abc&state=other-state"),
    } as never);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/admin?trakt=error");
    expect(getDb().select().from(schema.oauthTokens).all()).toHaveLength(0);
  });

  it("exchanges a valid callback code, stores encrypted tokens, and never returns them", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    const pkce = createPkcePair();
    const cookie = `${adminCookie()}; ${createTraktStateCookie("good-state").split(";")[0]}; ${createTraktPkceCookie(pkce.verifier).split(";")[0]}`;

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://auth.trakt.tv/oauth/token") {
        const body = JSON.parse(String(init?.body)) as { code_verifier?: string; grant_type?: string };
        expect(body.grant_type).toBe("authorization_code");
        expect(body.code_verifier).toBe(pkce.verifier);
        expect(createHash("sha256").update(pkce.verifier).digest("base64url")).toBe(pkce.challenge);
        return jsonResponse({
          access_token: "callback-access",
          refresh_token: "callback-refresh",
          created_at: Math.floor(Date.now() / 1000),
          expires_in: 604800,
        });
      }
      if (url === "https://api.trakt.tv/users/me") {
        return jsonResponse({ username: "erbilnas" });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await traktCallback({
      request: new Request("http://localhost:3000/api/admin/trakt/callback?code=auth-code&state=good-state", {
        headers: { cookie },
      }),
      url: new URL("http://localhost:3000/api/admin/trakt/callback?code=auth-code&state=good-state"),
    } as never);

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/admin?trakt=connected");
    expect(readStoredTraktTokens()?.access_token).toBe("callback-access");
    expect(readStoredTraktTokens()?.redirect_uri).toBe("http://localhost:3000/api/admin/trakt/callback");

    const status = await traktStatus({
      request: new Request("http://localhost:3000/api/admin/trakt/status", { headers: { cookie: adminCookie() } }),
    } as never);
    const body = await status.json();
    expect(body).toEqual({
      configured: true,
      connected: true,
      username: "erbilnas",
      expiresAt: expect.any(String),
    });
    expect(JSON.stringify(body)).not.toContain("callback-access");
    expect(JSON.stringify(body)).not.toContain("callback-refresh");
  });

  it("disconnects Trakt after an origin-checked admin POST", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    saveTraktTokens(sampleTokens, "erbilnas");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({})),
    );

    const csrf = await traktDisconnect({
      request: new Request("http://localhost:3000/api/admin/trakt/disconnect", {
        method: "POST",
        headers: { cookie: adminCookie(), origin: "http://evil.example", host: "localhost:3000" },
      }),
    } as never);
    expect(csrf.status).toBe(403);

    const response = await traktDisconnect({
      request: new Request("http://localhost:3000/api/admin/trakt/disconnect", {
        method: "POST",
        headers: { cookie: adminCookie(), origin: "http://localhost:3000", host: "localhost:3000" },
      }),
    } as never);
    expect(response.status).toBe(200);
    expect(readStoredTraktTokens()).toBeNull();
  });
});

describe("Trakt authenticated sync vs public fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TRAKT_CLIENT_ID;
    delete process.env.TRAKT_CLIENT_SECRET;
    delete process.env.TMDB_API_KEY;
    deleteTraktTokens();
  });

  it("uses public /users endpoints when Trakt OAuth is not connected", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.pathname.startsWith("/users/erbilnas/")).toBe(true);
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBeNull();
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    await syncTrakt();
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(6);
  });

  it("uses authenticated /sync endpoints and paginates the full library when connected", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    saveTraktTokens(sampleTokens, "erbilnas");

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.pathname.startsWith("/sync/")).toBe(true);
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Bearer access-one");
      const page = Number(url.searchParams.get("page"));
      if (url.pathname === "/sync/watched/movies") {
        const body =
          page === 1
            ? [
                {
                  last_watched_at: "2024-05-01T00:00:00.000Z",
                  movie: { title: "Heat", year: 1995, ids: { trakt: 11, slug: "heat-1995" } },
                },
              ]
            : [
                {
                  last_watched_at: "2024-05-02T00:00:00.000Z",
                  movie: { title: "Ronin", year: 1998, ids: { trakt: 12, slug: "ronin-1998" } },
                },
              ];
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json", "X-Pagination-Page-Count": "2" },
        });
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncTrakt();
    expect(result.processed).toBe(2);
    const moviePages = fetchMock.mock.calls
      .map((call) => new URL(String(call[0])))
      .filter((url) => url.pathname === "/sync/watched/movies");
    expect(moviePages).toHaveLength(2);
  });

  it("continues authenticated sync when refresh fails but the access token is still valid", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    saveTraktTokens(
      {
        access_token: "still-valid-access",
        refresh_token: "refresh-one",
        created_at: Math.floor(Date.now() / 1000) - (7 * 24 * 60 * 60 - 12 * 60 * 60),
        expires_in: 7 * 24 * 60 * 60,
      },
      "erbilnas",
    );

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://auth.trakt.tv/oauth/token") {
        return jsonResponse({ error: "invalid_grant" }, 400);
      }
      const parsed = new URL(url);
      expect(parsed.pathname.startsWith("/sync/")).toBe(true);
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer still-valid-access");
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(syncTrakt()).resolves.toEqual({ processed: 0, upserted: 0 });
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/sync/"))).toBe(true);
  });

  it("falls back to public /users endpoints when an expired token cannot be refreshed", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    saveTraktTokens(
      {
        access_token: "expired-access",
        refresh_token: "refresh-one",
        created_at: Math.floor(Date.now() / 1000) - 8 * 24 * 60 * 60,
        expires_in: 7 * 24 * 60 * 60,
      },
      "erbilnas",
    );

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://auth.trakt.tv/oauth/token") {
        return jsonResponse({ error: "invalid_grant" }, 400);
      }
      const parsed = new URL(url);
      expect(parsed.pathname.startsWith("/users/erbilnas/")).toBe(true);
      expect(new Headers(init?.headers).get("Authorization")).toBeNull();
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(syncTrakt()).resolves.toEqual({ processed: 0, upserted: 0 });
    expect(fetchMock.mock.calls.some((call) => new URL(String(call[0]), "https://api.trakt.tv").pathname.startsWith("/users/"))).toBe(
      true,
    );
  });

  it("refreshes once after a /sync 401 and retries with the new token", async () => {
    process.env.TRAKT_CLIENT_ID = "trakt-client";
    process.env.TRAKT_CLIENT_SECRET = "trakt-secret";
    saveTraktTokens(sampleTokens, "erbilnas");

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://auth.trakt.tv/oauth/token") {
        return jsonResponse({
          access_token: "fresh-access",
          refresh_token: "refresh-two",
          created_at: Math.floor(Date.now() / 1000),
          expires_in: 7 * 24 * 60 * 60,
        });
      }
      const parsed = new URL(url);
      const authorization = new Headers(init?.headers).get("Authorization");
      if (parsed.pathname.startsWith("/sync/") && authorization === "Bearer access-one") {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      expect(parsed.pathname.startsWith("/sync/")).toBe(true);
      expect(authorization).toBe("Bearer fresh-access");
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(syncTrakt()).resolves.toEqual({ processed: 0, upserted: 0 });
    expect(fetchMock.mock.calls.some((call) => String(call[0]) === "https://auth.trakt.tv/oauth/token")).toBe(true);
    expect(readStoredTraktTokens()?.access_token).toBe("fresh-access");
  });
});
