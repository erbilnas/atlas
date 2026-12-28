import { eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import { config } from "./config";
import { nowIso } from "./normalize";
import { dailySyncSources, runSync, withSyncLock, type SyncSource } from "./sync";

const STATE_ID = "daily";
const START_DELAY_MS = 20_000;

export type SchedulerStatus = {
  enabled: boolean;
  intervalHours: number;
  running: boolean;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastStatus: string | null;
  lastMessage: string | null;
  nextRunAt: string | null;
  sources: SyncSource[];
};

let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;

export function scheduleEnabled(raw = process.env.ATLAS_SYNC_SCHEDULE): boolean {
  const value = raw?.trim().toLowerCase();
  if (!value) return true;
  return !["0", "false", "off", "no", "disable", "disabled"].includes(value);
}

export function scheduleIntervalHours(raw = process.env.ATLAS_SYNC_INTERVAL_HOURS): number {
  const hours = Number(raw ?? "24");
  if (!Number.isFinite(hours) || hours <= 0) return 24;
  return hours;
}

export function scheduleIntervalMs(raw = process.env.ATLAS_SYNC_INTERVAL_HOURS): number {
  return scheduleIntervalHours(raw) * 60 * 60 * 1000;
}

export function computeNextRunAt(
  lastFinishedAt: string | null,
  intervalMs: number,
  now = Date.now(),
): number {
  if (!lastFinishedAt) return now;
  const last = Date.parse(lastFinishedAt);
  if (!Number.isFinite(last)) return now;
  return last + intervalMs;
}

export function isBuildOrTestRuntime(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv,
): boolean {
  if (env.VITEST) return true;
  if (env.NODE_ENV === "test") return true;
  const lifecycle = env.npm_lifecycle_event;
  if (lifecycle === "build" || lifecycle === "test" || lifecycle === "typecheck") return true;
  const joined = argv.join(" ");
  if (/\bastro(?:\.js)?\b/.test(joined) && /\b(build|check)\b/.test(joined)) return true;
  return false;
}

export function configuredDailySources(): SyncSource[] {
  return dailySyncSources({
    steam: Boolean(config.steamId()),
    bgg: Boolean(config.bggApiToken()),
  });
}

function readState() {
  return getDb().select().from(schema.schedulerState).where(eq(schema.schedulerState.id, STATE_ID)).get();
}

function writeState(patch: Partial<typeof schema.schedulerState.$inferInsert>): void {
  const db = getDb();
  const existing = readState();
  if (existing) {
    db.update(schema.schedulerState).set(patch).where(eq(schema.schedulerState.id, STATE_ID)).run();
    return;
  }
  db.insert(schema.schedulerState)
    .values({
      id: STATE_ID,
      lastStartedAt: patch.lastStartedAt ?? null,
      lastFinishedAt: patch.lastFinishedAt ?? null,
      lastStatus: patch.lastStatus ?? null,
      lastMessage: patch.lastMessage ?? null,
      nextRunAt: patch.nextRunAt ?? null,
    })
    .run();
}

export function getSchedulerStatus(): SchedulerStatus {
  const state = readState();
  const intervalHours = scheduleIntervalHours();
  const enabled = scheduleEnabled();
  const next =
    state?.nextRunAt ??
    (enabled
      ? new Date(computeNextRunAt(state?.lastFinishedAt ?? null, scheduleIntervalMs())).toISOString()
      : null);
  return {
    enabled,
    intervalHours,
    running,
    lastStartedAt: state?.lastStartedAt ?? null,
    lastFinishedAt: state?.lastFinishedAt ?? null,
    lastStatus: state?.lastStatus ?? null,
    lastMessage: state?.lastMessage ?? null,
    nextRunAt: enabled ? next : null,
    sources: configuredDailySources(),
  };
}

export async function runScheduledSync(): Promise<SchedulerStatus> {
  return withSyncLock(async () => {
    running = true;
    const startedAt = nowIso();
    writeState({ lastStartedAt: startedAt, lastStatus: "running", lastMessage: null });
    const results: string[] = [];
    let failed = 0;
    try {
      for (const source of configuredDailySources()) {
        try {
          const result = await runSync(source, undefined, { locked: true });
          results.push(`${source}:${result.status}`);
          if (result.status === "failed") failed += 1;
        } catch (error) {
          failed += 1;
          results.push(`${source}:failed`);
          console.error(`Scheduled ${source} sync failed`, error instanceof Error ? error.message : "unknown error");
        }
      }
      const finishedAt = nowIso();
      const status = failed === 0 ? "success" : failed === results.length ? "failed" : "partial";
      writeState({
        lastFinishedAt: finishedAt,
        lastStatus: status,
        lastMessage: results.join(", "),
        nextRunAt: new Date(Date.parse(finishedAt) + scheduleIntervalMs()).toISOString(),
      });
    } catch (error) {
      const finishedAt = nowIso();
      writeState({
        lastFinishedAt: finishedAt,
        lastStatus: "failed",
        lastMessage: error instanceof Error ? error.message : "Scheduled sync failed",
        nextRunAt: new Date(Date.parse(finishedAt) + scheduleIntervalMs()).toISOString(),
      });
    } finally {
      running = false;
    }
    return getSchedulerStatus();
  });
}

function armTimer(delayMs: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    void tick();
  }, Math.max(delayMs, 0));
  timer.unref?.();
}

async function tick(): Promise<void> {
  if (!scheduleEnabled() || isBuildOrTestRuntime()) return;
  const status = getSchedulerStatus();
  const dueAt = computeNextRunAt(status.lastFinishedAt, scheduleIntervalMs());
  const wait = dueAt - Date.now();
  if (wait > 1000) {
    writeState({ nextRunAt: new Date(dueAt).toISOString() });
    armTimer(wait);
    return;
  }
  try {
    await runScheduledSync();
  } catch (error) {
    console.error("Scheduled sync crashed", error instanceof Error ? error.message : "unknown error");
  }
  const next = getSchedulerStatus();
  const nextWait = computeNextRunAt(next.lastFinishedAt, scheduleIntervalMs()) - Date.now();
  armTimer(nextWait);
}

export function startDailyScheduler(): void {
  if (started) return;
  if (!scheduleEnabled()) return;
  if (isBuildOrTestRuntime()) return;
  started = true;
  try {
    const status = getSchedulerStatus();
    const dueAt = computeNextRunAt(status.lastFinishedAt, scheduleIntervalMs());
    const wait = Math.max(dueAt - Date.now(), START_DELAY_MS);
    writeState({ nextRunAt: new Date(Date.now() + wait).toISOString() });
    armTimer(wait);
  } catch (error) {
    started = false;
    console.error("Failed to start daily sync scheduler", error instanceof Error ? error.message : "unknown error");
  }
}

export function resetSchedulerForTests(): void {
  started = false;
  running = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
