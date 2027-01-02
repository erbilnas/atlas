import { afterEach, describe, expect, it } from "vitest";
import { GET, POST } from "../src/pages/api/admin/covers/backfill";
import { createSessionCookie } from "../src/lib/auth";
import { resetCoverBackfillJobForTests, startCoverBackfillJob, waitForCoverBackfillJob } from "../src/lib/cover-backfill-job";
import { upsertMediaFromSource } from "../src/lib/store";

describe("admin cover backfill auth", () => {
  afterEach(() => {
    resetCoverBackfillJobForTests();
  });

  it("rejects unauthenticated status and trigger requests", async () => {
    const getDenied = await GET({
      request: new Request("http://localhost:3000/api/admin/covers/backfill"),
    } as never);
    expect(getDenied.status).toBe(401);

    const postDenied = await POST({
      request: new Request("http://localhost:3000/api/admin/covers/backfill", { method: "POST" }),
    } as never);
    expect(postDenied.status).toBe(401);
  });

  it("accepts an admin session for status reads", async () => {
    const cookie = createSessionCookie("erbilnas").split(";")[0] ?? "";
    const response = await GET({
      request: new Request("http://localhost:3000/api/admin/covers/backfill", {
        headers: { cookie },
      }),
    } as never);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { running: boolean };
    expect(body.running).toBe(false);
  });

  it("rejects a cross-origin trigger and a concurrent run", async () => {
    const cookie = createSessionCookie("erbilnas").split(";")[0] ?? "";
    const csrf = await POST({
      request: new Request("http://localhost:3000/api/admin/covers/backfill", {
        method: "POST",
        headers: { cookie, origin: "http://evil.example", host: "localhost:3000" },
      }),
    } as never);
    expect(csrf.status).toBe(403);

    await upsertMediaFromSource({
      mediaType: "book",
      title: "Admin Concurrent Book",
      subtitle: "Author",
      status: "backlog",
      primarySource: "goodreads",
      source: "goodreads",
      externalId: "cover-admin-concurrent",
    });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    startCoverBackfillJob({
      force: true,
      gapMs: 0,
      fetchImpl: (async () => {
        await held;
        return new Response(null, { status: 404 });
      }) as typeof fetch,
    });
    const concurrent = await POST({
      request: new Request("http://localhost:3000/api/admin/covers/backfill", {
        method: "POST",
        headers: { cookie, origin: "http://localhost:3000", host: "localhost:3000" },
      }),
    } as never);
    expect(concurrent.status).toBe(409);
    release();
    await waitForCoverBackfillJob();
  });
});
