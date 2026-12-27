import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { POST as importExophase } from "../src/pages/api/admin/import/exophase";
import { POST as importTiyatrolar } from "../src/pages/api/admin/import/tiyatrolar";
import { createSessionCookie } from "../src/lib/auth";
import { getDb, schema } from "../src/db";

const fixtures = path.resolve("tests/fixtures");

function adminRequest(url: string, body: string, authenticated = true): Request {
  const headers: Record<string, string> = {
    origin: "http://localhost:3000",
    host: "localhost:3000",
    "content-type": "application/json",
  };
  if (authenticated) {
    headers.cookie = createSessionCookie("erbilnas").split(";")[0] ?? "";
  }
  return new Request(url, { method: "POST", headers, body });
}

describe("admin Exophase import", () => {
  it("rejects unauthenticated requests", async () => {
    const response = await importExophase({
      request: adminRequest("http://localhost:3000/api/admin/import/exophase", "{}", false),
    } as never);
    expect(response.status).toBe(401);
  });

  it("returns 400 for invalid payloads", async () => {
    const invalidJson = await importExophase({
      request: adminRequest("http://localhost:3000/api/admin/import/exophase", "{"),
    } as never);
    expect(invalidJson.status).toBe(400);

    const invalidSchema = await importExophase({
      request: adminRequest("http://localhost:3000/api/admin/import/exophase", JSON.stringify({ games: "nope" })),
    } as never);
    expect(invalidSchema.status).toBe(400);
  });

  it("returns 400 for invalid meta.title or lastplayed_utc", async () => {
    const badTitle = await importExophase({
      request: adminRequest(
        "http://localhost:3000/api/admin/import/exophase",
        JSON.stringify({ games: [{ master_id: 1, meta: { title: 12 } }] }),
      ),
    } as never);
    expect(badTitle.status).toBe(400);
    expect(((await badTitle.json()) as { error: string }).error).toMatch(/meta\.title/);

    const badPlayed = await importExophase({
      request: adminRequest(
        "http://localhost:3000/api/admin/import/exophase",
        JSON.stringify({ games: [{ master_id: 2, lastplayed_utc: 1e20, meta: { title: "Valid Game" } }] }),
      ),
    } as never);
    expect(badPlayed.status).toBe(400);
    expect(((await badPlayed.json()) as { error: string }).error).toMatch(/lastplayed_utc/);
  });

  it("upserts a valid Exophase payload", async () => {
    const payload = JSON.parse(readFileSync(path.join(fixtures, "exophase-page1.json"), "utf8"));
    const response = await importExophase({
      request: adminRequest("http://localhost:3000/api/admin/import/exophase", JSON.stringify(payload)),
    } as never);
    expect(response.status).toBe(200);
    const json = (await response.json()) as { status: string; processed: number; upserted: number; linked: number };
    expect(json.status).toBe("success");
    expect(json.processed).toBeGreaterThan(0);
    expect(json.upserted).toBe(json.processed);
    expect(getDb().select().from(schema.achievementSummaries).all().length).toBeGreaterThan(0);
    expect(getDb().select().from(schema.syncRuns).all().some((run) => run.source === "exophase")).toBe(true);
  });
});

describe("admin Tiyatrolar import", () => {
  it("rejects unauthenticated requests", async () => {
    const response = await importTiyatrolar({
      request: adminRequest("http://localhost:3000/api/admin/import/tiyatrolar", "{}", false),
    } as never);
    expect(response.status).toBe(401);
  });

  it("returns 400 for invalid payloads", async () => {
    const invalidJson = await importTiyatrolar({
      request: adminRequest("http://localhost:3000/api/admin/import/tiyatrolar", "{"),
    } as never);
    expect(invalidJson.status).toBe(400);

    const empty = await importTiyatrolar({
      request: adminRequest("http://localhost:3000/api/admin/import/tiyatrolar", JSON.stringify({})),
    } as never);
    expect(empty.status).toBe(400);
  });

  it("upserts watched HTML", async () => {
    const watchedHtml = readFileSync(path.join(fixtures, "tiyatrolar-watched.html"), "utf8");
    const response = await importTiyatrolar({
      request: adminRequest(
        "http://localhost:3000/api/admin/import/tiyatrolar",
        JSON.stringify({ watchedHtml }),
      ),
    } as never);
    expect(response.status).toBe(200);
    const json = (await response.json()) as { status: string; processed: number; upserted: number };
    expect(json).toEqual({ status: "success", processed: 3, upserted: 3 });
    expect(getDb().select().from(schema.syncRuns).all().some((run) => run.source === "tiyatrolar")).toBe(true);
  });
});
