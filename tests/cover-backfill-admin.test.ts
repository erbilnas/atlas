import { describe, expect, it } from "vitest";
import { GET, POST } from "../src/pages/api/admin/covers/backfill";
import { createSessionCookie } from "../src/lib/auth";

describe("admin cover backfill auth", () => {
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
});
