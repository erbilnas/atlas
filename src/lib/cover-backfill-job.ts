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
let queuedOptions: CoverBackfillOptions | null = null;

export function adminCoverBackfillCoolingDown(now = Date.now()): boolean {
  return lastForcedAt > 0 && now - lastForcedAt < COVER_BACKFILL_ADMIN_COOLDOWN_MS;
}

export function getCoverBackfillJobStatus(): CoverBackfillJobStatus {
  return { ...status, running };
}

export function startCoverBackfillJob(
  options: CoverBackfillOptions = {},
  queueIfRunning = false,
): { started: boolean; queued: boolean; status: CoverBackfillJobStatus } {
  if (running) {
    if (queueIfRunning) queuedOptions = options;
    return { started: false, queued: queueIfRunning, status: getCoverBackfillJobStatus() };
  }
  if (options.force) lastForcedAt = Date.now();
  running = true;
  const startedAt = nowIso();
  status = {
    running: true,
    startedAt,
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
        startedAt,
        finishedAt: nowIso(),
        found: result.found,
        stillMissing: result.stillMissing,
        processed: result.processed,
        error: null,
      };
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "Cover backfill failed";
      console.error("Cover backfill job failed", message);
      status = {
        running: false,
        startedAt,
        finishedAt: nowIso(),
        found: status.found,
        stillMissing: status.stillMissing,
        processed: status.processed,
        error: message,
      };
    })
    .finally(() => {
      running = false;
      const next = queuedOptions;
      queuedOptions = null;
      if (next) startCoverBackfillJob(next);
    });
  return { started: true, queued: false, status: getCoverBackfillJobStatus() };
}

export async function waitForCoverBackfillJob(): Promise<CoverBackfillJobStatus> {
  while (current) {
    const pending = current;
    await pending;
    if (current === pending) break;
  }
  return getCoverBackfillJobStatus();
}

export function resetCoverBackfillJobForTests(): void {
  running = false;
  current = null;
  status = idleStatus();
  lastForcedAt = 0;
  queuedOptions = null;
}
