import { describe, expect, it } from "vitest";
import {
  SCHEDULER_FAILURE_BACKOFF_MS,
  computeNextRunAt,
  getSchedulerStatus,
  isBuildOrTestRuntime,
  nextSchedulerDelayMs,
  scheduleEnabled,
  resetSchedulerForTests,
  scheduleIntervalHours,
  shouldStartDailyScheduler,
  startDailyScheduler,
  stopDailyScheduler,
} from "../src/lib/scheduler";
import { dailySyncSources, isSyncRunning, withSyncLock } from "../src/lib/sync";

describe("daily sync scheduler", () => {
  it("defaults to a 24 hour interval and can be turned off", () => {
    expect(scheduleEnabled("")).toBe(true);
    expect(scheduleEnabled("on")).toBe(true);
    expect(scheduleEnabled("off")).toBe(false);
    expect(scheduleEnabled("0")).toBe(false);
    expect(scheduleIntervalHours("")).toBe(24);
    expect(scheduleIntervalHours("12")).toBe(12);
    expect(scheduleIntervalHours("nope")).toBe(24);
    expect(scheduleIntervalHours("0.5")).toBe(1);
    expect(scheduleIntervalHours("200")).toBe(168);
    expect(scheduleIntervalHours("9999")).toBe(168);
  });

  it("bases the next run on the last recorded finish time", () => {
    const last = "2026-12-27T12:00:00.000Z";
    const interval = 24 * 60 * 60 * 1000;
    expect(computeNextRunAt(last, interval, Date.parse("2026-12-27T18:00:00.000Z"))).toBe(Date.parse(last) + interval);
    expect(computeNextRunAt(null, interval, 1000)).toBe(1000);
  });

  it("does not start during build or tests", () => {
    expect(isBuildOrTestRuntime({ VITEST: "true" }, ["node"])).toBe(true);
    expect(isBuildOrTestRuntime({ npm_lifecycle_event: "build" }, ["node"])).toBe(true);
    expect(isBuildOrTestRuntime({}, ["node", "/app/node_modules/astro/astro.js", "build"])).toBe(true);
    expect(isBuildOrTestRuntime({ NODE_ENV: "production" }, ["node", "./dist/server/entry.mjs"])).toBe(false);
  });

  it("starts in production by default and skips astro dev unless explicitly enabled", () => {
    expect(shouldStartDailyScheduler({ NODE_ENV: "production" }, ["node", "./dist/server/entry.mjs"])).toBe(true);
    expect(shouldStartDailyScheduler({ npm_lifecycle_event: "dev" }, ["node", "astro", "dev"])).toBe(false);
    expect(shouldStartDailyScheduler({ npm_lifecycle_event: "preview" }, ["node", "astro", "preview"])).toBe(false);
    expect(
      shouldStartDailyScheduler(
        { npm_lifecycle_event: "dev", ATLAS_SYNC_SCHEDULE: "on" },
        ["node", "astro", "dev"],
      ),
    ).toBe(true);
    expect(
      shouldStartDailyScheduler(
        { NODE_ENV: "production", ATLAS_SYNC_SCHEDULE: "off" },
        ["node", "./dist/server/entry.mjs"],
      ),
    ).toBe(false);
    expect(getSchedulerStatus().enabled).toBe(shouldStartDailyScheduler());
  });

  it("backs off for at least 15 minutes when a tick fails or finish time is missing", () => {
    expect(
      nextSchedulerDelayMs({
        failed: true,
        lastFinishedAt: null,
        intervalMs: 24 * 60 * 60 * 1000,
      }),
    ).toBe(SCHEDULER_FAILURE_BACKOFF_MS);
    expect(
      nextSchedulerDelayMs({
        failed: false,
        lastFinishedAt: null,
        intervalMs: 24 * 60 * 60 * 1000,
      }),
    ).toBe(SCHEDULER_FAILURE_BACKOFF_MS);
    expect(SCHEDULER_FAILURE_BACKOFF_MS).toBeGreaterThanOrEqual(15 * 60 * 1000);
  });

  it("reports when a sync lock is already held", async () => {
    let release: () => void = () => undefined;
    let started: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = withSyncLock(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
          started();
        }),
    );
    await ready;
    expect(isSyncRunning()).toBe(true);
    release();
    await held;
    expect(isSyncRunning()).toBe(false);
  });

  it("selects daily sources without Goodreads, Exophase, or tiyatrolar", () => {
    expect(dailySyncSources({ steam: true, bgg: false })).toEqual(["hltb", "trakt", "steam"]);
    expect(dailySyncSources({ steam: true, bgg: true })).toEqual(["hltb", "trakt", "steam", "bgg"]);
    expect(dailySyncSources({ steam: false, bgg: false })).toEqual(["hltb", "trakt"]);
  });

  it("stops the daily scheduler and does not start it again", () => {
    stopDailyScheduler();
    startDailyScheduler();
    expect(getSchedulerStatus().running).toBe(false);
    resetSchedulerForTests();
  });
});
