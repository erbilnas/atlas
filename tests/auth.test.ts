import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { POST as saveExtension } from "../src/pages/api/admin/extensions";
import {
  createOauthStateCookie,
  createSessionCookie,
  readSession,
  requireAdmin,
} from "../src/lib/auth";
import { oauthCallbackUrl, requestIsHttps } from "../src/lib/config";
import { getDb, schema } from "../src/db";

describe("admin auth protection", () => {
  it("rejects admin API calls without a session", () => {
    const request = new Request("http://localhost:3000/api/admin/sync", { method: "POST" });
    const denied = requireAdmin(request, true);
    expect(denied?.status).toBe(401);
  });

  it("accepts a signed admin session and enforces origin checks", () => {
    const cookie = createSessionCookie("erbilnas").split(";")[0] ?? "";
    const session = readSession(cookie);
    expect(session?.login).toBe("erbilnas");

    const ok = requireAdmin(
      new Request("http://localhost:3000/api/admin/sync", {
        method: "POST",
        headers: { cookie, origin: "http://localhost:3000", host: "localhost:3000" },
      }),
      true,
    );
    expect(ok).toBeNull();

    const csrf = requireAdmin(
      new Request("http://localhost:3000/api/admin/sync", {
        method: "POST",
        headers: { cookie, origin: "http://evil.example", host: "localhost:3000" },
      }),
      true,
    );
    expect(csrf?.status).toBe(403);
  });

  it("builds the OAuth callback from PUBLIC_SITE_URL and falls back to the request origin", () => {
    const previous = process.env.PUBLIC_SITE_URL;
    process.env.PUBLIC_SITE_URL = "https://atlas.erbilnas.com/";
    expect(oauthCallbackUrl(new URL("https://localhost/api/auth/login"))).toBe(
      "https://atlas.erbilnas.com/api/auth/callback",
    );

    delete process.env.PUBLIC_SITE_URL;
    expect(oauthCallbackUrl(new URL("http://localhost:3000/api/auth/login"))).toBe(
      "http://localhost:3000/api/auth/callback",
    );

    if (previous === undefined) delete process.env.PUBLIC_SITE_URL;
    else process.env.PUBLIC_SITE_URL = previous;
  });

  it("marks session and OAuth cookies Secure on HTTPS", () => {
    expect(createSessionCookie("erbilnas", true)).toContain("Secure");
    expect(createOauthStateCookie("abc", true)).toContain("Secure");
    expect(createSessionCookie("erbilnas", false)).not.toContain("Secure");

    const previous = process.env.PUBLIC_SITE_URL;
    process.env.PUBLIC_SITE_URL = "https://atlas.erbilnas.com";
    expect(
      requestIsHttps(new Request("http://localhost:3000/api/auth/login"), new URL("http://localhost:3000/api/auth/login")),
    ).toBe(true);

    delete process.env.PUBLIC_SITE_URL;
    expect(
      requestIsHttps(
        new Request("http://localhost:3000/api/auth/login", { headers: { "x-forwarded-proto": "https" } }),
        new URL("http://localhost:3000/api/auth/login"),
      ),
    ).toBe(true);
    expect(
      requestIsHttps(new Request("https://atlas.erbilnas.com/api/auth/login"), new URL("https://atlas.erbilnas.com/login")),
    ).toBe(true);

    if (previous === undefined) delete process.env.PUBLIC_SITE_URL;
    else process.env.PUBLIC_SITE_URL = previous;
  });
});

describe("admin extensions validation", () => {
  function adminRequest(body: string): Request {
    const cookie = createSessionCookie("erbilnas").split(";")[0] ?? "";
    return new Request("http://localhost:3000/api/admin/extensions", {
      method: "POST",
      headers: {
        cookie,
        origin: "http://localhost:3000",
        host: "localhost:3000",
        "content-type": "application/json",
      },
      body,
    });
  }

  it("returns 400 for invalid JSON", async () => {
    const response = await saveExtension({ request: adminRequest("{") } as never);
    expect(response.status).toBe(400);
  });

  it("accepts tags as a string array", async () => {
    const inserted = getDb()
      .insert(schema.mediaItems)
      .values({
        slug: "game-tags-target",
        mediaType: "game",
        title: "Tags Target",
        normalizedTitle: "tags target",
        status: "backlog",
        primarySource: "manual",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .returning({ id: schema.mediaItems.id })
      .get();

    const response = await saveExtension({
      request: adminRequest(JSON.stringify({ mediaItemId: inserted.id, tags: [" noir ", "noir", "slow"] })),
    } as never);
    expect(response.status).toBe(200);

    const extension = getDb()
      .select()
      .from(schema.userExtensions)
      .where(eq(schema.userExtensions.mediaItemId, inserted.id))
      .get();
    expect(extension?.tagsJson).toBe(JSON.stringify(["noir", "slow"]));
  });

  it("returns 400 for invalid tag types", async () => {
    const inserted = getDb()
      .insert(schema.mediaItems)
      .values({
        slug: "game-tags-invalid",
        mediaType: "game",
        title: "Tags Invalid",
        normalizedTitle: "tags invalid",
        status: "backlog",
        primarySource: "manual",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .returning({ id: schema.mediaItems.id })
      .get();

    for (const tags of [12, true, { a: 1 }, ["ok", 2]]) {
      const response = await saveExtension({
        request: adminRequest(JSON.stringify({ mediaItemId: inserted.id, tags })),
      } as never);
      expect(response.status).toBe(400);
    }
  });

  it("returns 400 for an unknown mediaItemId", async () => {
    const response = await saveExtension({
      request: adminRequest(JSON.stringify({ mediaItemId: 999999, customNotes: "nope" })),
    } as never);
    expect(response.status).toBe(400);
  });

  it("saves notes for an existing item", async () => {
    const inserted = getDb()
      .insert(schema.mediaItems)
      .values({
        slug: "game-extension-target",
        mediaType: "game",
        title: "Extension Target",
        normalizedTitle: "extension target",
        status: "backlog",
        primarySource: "manual",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .returning({ id: schema.mediaItems.id })
      .get();

    const response = await saveExtension({
      request: adminRequest(JSON.stringify({ mediaItemId: inserted.id, customNotes: "Keep" })),
    } as never);
    expect(response.status).toBe(200);
  });
});
