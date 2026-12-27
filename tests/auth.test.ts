import { describe, expect, it } from "vitest";
import { createSessionCookie, readSession, requireAdmin } from "../src/lib/auth";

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
});
