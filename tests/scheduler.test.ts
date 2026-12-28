import { describe, expect, it } from "vitest";
import {
  computeNextRunAt,
  isBuildOrTestRuntime,
  scheduleEnabled,
  scheduleIntervalHours,
} from "../src/lib/scheduler";
import { dailySyncSources } from "../src/lib/sync";

describe("daily sync scheduler", () => {
  it("defaults to a 24 hour interval and can be turned off", () => {
    expect(scheduleEnabled("")).toBe(true);
    expect(scheduleEnabled("on")).toBe(true);
    expect(scheduleEnabled("off")).toBe(false);
    expect(scheduleEnabled("0")).toBe(false);
    expect(scheduleIntervalHours("")).toBe(24);
    expect(scheduleIntervalHours("12")).toBe(12);
    expect(scheduleIntervalHours("nope")).toBe(24);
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

  it("selects daily sources without Goodreads, Exophase, or tiyatrolar", () => {
    expect(dailySyncSources({ steam: true, bgg: false })).toEqual(["hltb", "trakt", "steam"]);
    expect(dailySyncSources({ steam: true, bgg: true })).toEqual(["hltb", "trakt", "steam", "bgg"]);
    expect(dailySyncSources({ steam: false, bgg: false })).toEqual(["hltb", "trakt"]);
  });
});
