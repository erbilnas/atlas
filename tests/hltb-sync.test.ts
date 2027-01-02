import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/http")>();
  return {
    ...actual,
    chromeFetch: vi.fn(),
  };
});

import { chromeFetch, httpRuntime } from "../src/lib/http";
import { syncHltb } from "../src/lib/connectors/hltb";
import { runSync } from "../src/lib/sync";
import { getDb, schema } from "../src/db";

const fixture = JSON.parse(readFileSync(path.resolve("tests/fixtures/hltb-completed.json"), "utf8"));

function listFromInit(init: unknown): string {
  const body = typeof init === "object" && init && "body" in init ? String((init as { body?: string }).body ?? "") : "";
  const parsed = JSON.parse(body) as { lists?: string[] };
  return parsed.lists?.[0] ?? "";
}

describe("HLTB sync retries and partial lists", () => {
  afterEach(() => {
    vi.mocked(chromeFetch).mockReset();
    vi.restoreAllMocks();
  });

  it("retries a transient list failure and keeps syncing the remaining lists", async () => {
    vi.spyOn(httpRuntime, "sleep").mockResolvedValue(undefined);

    const attempts = new Map<string, number>();
    vi.mocked(chromeFetch).mockImplementation(async (_url, init) => {
      const list = listFromInit(init);
      const count = (attempts.get(list) ?? 0) + 1;
      attempts.set(list, count);
      if (list === "playing" && count === 1) {
        return new Response("busy", { status: 503, headers: { "Retry-After": "1" } }) as never;
      }
      if (list === "retired") {
        return new Response("nope", { status: 500 }) as never;
      }
      const payload =
        list === "completed"
          ? fixture
          : { data: { count: 0, gamesList: [] } };
      return new Response(JSON.stringify(payload), { status: 200 }) as never;
    });

    const result = await syncHltb();
    expect(result.partial).toBe(true);
    expect(result.message).toMatch(/retired/);
    expect(result.upserted).toBeGreaterThan(0);
    expect(attempts.get("playing")).toBe(2);
    expect(attempts.get("retired")).toBe(4);
    expect(getDb().select().from(schema.mediaItems).all().some((item) => item.title === "Grand Theft Auto VI")).toBe(
      true,
    );
  });

  it("records a partial HLTB run instead of failing the source", async () => {
    vi.spyOn(httpRuntime, "sleep").mockResolvedValue(undefined);
    vi.mocked(chromeFetch).mockImplementation(async (_url, init) => {
      const list = listFromInit(init);
      if (list === "backlog") return new Response("nope", { status: 502 }) as never;
      return new Response(JSON.stringify({ data: { count: 0, gamesList: [] } }), { status: 200 }) as never;
    });

    const run = await runSync("hltb");
    expect(run.status).toBe("partial");
    expect(run.message).toMatch(/backlog/);
  });

  it("fails the source only when every list request fails", async () => {
    vi.spyOn(httpRuntime, "sleep").mockResolvedValue(undefined);
    vi.mocked(chromeFetch).mockResolvedValue(new Response("down", { status: 503 }) as never);
    await expect(syncHltb()).rejects.toThrow(/HLTB sync failed/);
  });
});
