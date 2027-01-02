import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/sync")>();
  return {
    ...actual,
    runSync: vi.fn(async () => ({
      id: 1,
      status: "failed" as const,
      processed: 0,
      upserted: 0,
      message: "failed",
    })),
  };
});

vi.mock("../src/lib/cover-backfill", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/cover-backfill")>();
  return {
    ...actual,
    backfillBookCovers: vi.fn(async () => ({
      processed: 0,
      found: 0,
      stillMissing: 0,
      skippedBackoff: 0,
      remaining: 0,
      capped: false,
    })),
  };
});

import { runScheduledSync } from "../src/lib/scheduler";

describe("scheduled cover backfill status", () => {
  it("marks the daily run failed when every source fails", async () => {
    const status = await runScheduledSync();
    expect(status.lastStatus).toBe("failed");
    expect(status.lastMessage).toContain("covers:");
  });
});
