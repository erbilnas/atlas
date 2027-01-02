import {
  backfillBookCovers,
  type CoverBackfillOptions,
} from "./cover-backfill";
import { nowIso } from "./normalize";
import { withSyncLock } from "./sync";

export type CoverBackfillJobStatus = {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  found: number | null;
  stillMissing: number | null;
  processed: number | null;
  error: string | null;
};

const idleStatus = (): CoverBackfillJobStatus => ({
  running: false,
  startedAt: null,
  finishedAt: null,
  found: null,
  stillMissing: null,
  processed: null,
  error: null,
});

export const COVER_BACKFILL_ADMIN_COOLDOWN_MS = 60_000;

let running = false;
let current: Promise<void> | null = null;
let status: CoverBackfillJobStatus = idleStatus();
let lastForcedAt = 0;

export function adminCoverBackfillCoolingDown(now = Date.now()): boolean {
  return lastForcedAt > 0 && now - lastForcedAt < COVER_BACKFILL_ADMIN_COOLDOWN_MS;
}

export function getCoverBackfillJobStatus(): CoverBackfillJobStatus {
  return { ...status, running };
}

export function startCoverBackfillJob(
  options: CoverBackfillOptions = {},
): { started: boolean; status: CoverBackfillJobStatus } {
  if (running) return { started: false, status: getCoverBackfillJobStatus() };
  if (options.force) lastForcedAt = Date.now();
  running = true;
  status = {
    running: true,
    startedAt: nowIso(),
    finishedAt: null,
    found: null,
    stillMissing: null,
    processed: null,
    error: null,
  };
  current = withSyncLock(() => backfillBookCovers(options))
    .then((result) => {
      status = {
        running: false,
        startedAt: status.startedAt,
        finishedAt: nowIso(),
        found: result.found,
        stillMissing: result.stillMissing,
        processed: result.processed,
        error: null,
      };
    })
    .catch((error: unknown) => {
      status = {
        running: false,
        startedAt: status.startedAt,
        finishedAt: nowIso(),
        found: status.found,
        stillMissing: status.stillMissing,
        processed: status.processed,
        error: error instanceof Error ? error.message : "Cover backfill failed",
      };
    })
    .finally(() => {
      running = false;
    });
  return { started: true, status: getCoverBackfillJobStatus() };
}

export async function waitForCoverBackfillJob(): Promise<CoverBackfillJobStatus> {
  if (current) await current;
  return getCoverBackfillJobStatus();
}

export function resetCoverBackfillJobForTests(): void {
  running = false;
  current = null;
  status = idleStatus();
  lastForcedAt = 0;
}
