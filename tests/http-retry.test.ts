import { afterEach, describe, expect, it, vi } from "vitest";

import {
  backoffDelayMs,
  fetchWithRetry,
  httpRuntime,
  isTransientError,
  isTransientStatus,
} from "../src/lib/http";

describe("transient fetch retries", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("treats timeouts, network failures, 429, and 5xx as transient", () => {
    expect(isTransientStatus(429)).toBe(true);
    expect(isTransientStatus(503)).toBe(true);
    expect(isTransientStatus(404)).toBe(false);
    expect(isTransientError(Object.assign(new Error("The operation was aborted"), { name: "TimeoutError" }))).toBe(
      true,
    );
    expect(isTransientError(new Error("fetch failed"))).toBe(true);
    expect(isTransientError(new Error("invalid json"))).toBe(false);
  });

  it("honours Retry-After and otherwise adds exponential backoff with jitter", () => {
    expect(backoffDelayMs(0, "2", () => 0)).toBe(2000);
    expect(backoffDelayMs(0, "86400", () => 0)).toBe(30_000);
    const retryAt = new Date(Date.now() + 4000).toUTCString();
    expect(backoffDelayMs(0, retryAt, () => 0)).toBeGreaterThan(2000);
    expect(backoffDelayMs(0, retryAt, () => 0)).toBeLessThanOrEqual(4000);
    expect(backoffDelayMs(2, null, () => 0)).toBe(2000);
    expect(backoffDelayMs(2, null, () => 0.5)).toBe(3000);
  });

  it("retries a 429 and a network error before succeeding", async () => {
    const sleep = vi.spyOn(httpRuntime, "sleep").mockResolvedValue(undefined);
    let calls = 0;
    const result = await fetchWithRetry(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("slow", { status: 429, headers: { "Retry-After": "1" } });
      }
      if (calls === 2) {
        throw new Error("fetch failed");
      }
      return new Response("ok", { status: 200 });
    });
    expect(result.status).toBe(200);
    expect(calls).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls[0]?.[0]).toBe(1000);
  });

  it("does not retry a 404", async () => {
    const sleep = vi.spyOn(httpRuntime, "sleep").mockResolvedValue(undefined);
    const run = vi.fn(async () => new Response("missing", { status: 404 }));
    const result = await fetchWithRetry(run);
    expect(result.status).toBe(404);
    expect(run).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
