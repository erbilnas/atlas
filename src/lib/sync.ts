import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { SyncStatus } from "../db/schema";
import { syncBgg } from "./connectors/bgg";
import { syncExophase } from "./connectors/exophase";
import { importGoodreadsCsv } from "./connectors/goodreads";
import { syncHltb } from "./connectors/hltb";
import { syncSteam } from "./connectors/steam";
import { syncTiyatrolar } from "./connectors/tiyatrolar";
import { syncTrakt } from "./connectors/trakt";
import { nowIso } from "./normalize";

export const syncSources = ["hltb", "exophase", "trakt", "goodreads", "bgg", "tiyatrolar", "steam"] as const;
export type SyncSource = (typeof syncSources)[number];

type SyncResult = {
  processed: number;
  upserted: number;
  skipped?: boolean;
  partial?: boolean;
  message?: string;
};

let syncChain: Promise<unknown> = Promise.resolve();
let syncDepth = 0;

export function isSyncRunning(): boolean {
  return syncDepth > 0;
}

export function withSyncLock<T>(work: () => Promise<T>): Promise<T> {
  syncDepth += 1;
  const run = syncChain.then(work, work).finally(() => {
    syncDepth -= 1;
  });
  syncChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function dailySyncSources(flags: { steam: boolean; bgg: boolean }): SyncSource[] {
  const sources: SyncSource[] = ["hltb", "trakt"];
  if (flags.steam) sources.push("steam");
  if (flags.bgg) sources.push("bgg");
  return sources;
}

async function runSource(source: SyncSource, goodreadsCsv?: string): Promise<SyncResult> {
  switch (source) {
    case "hltb":
      return syncHltb();
    case "exophase":
      return syncExophase();
    case "trakt":
      return syncTrakt();
    case "bgg":
      return syncBgg();
    case "tiyatrolar":
      return syncTiyatrolar();
    case "steam":
      return syncSteam();
    case "goodreads":
      if (!goodreadsCsv) {
        return {
          processed: 0,
          upserted: 0,
          skipped: true,
          message: "Upload a Goodreads CSV export to import books.",
        };
      }
      return importGoodreadsCsv(goodreadsCsv);
    default: {
      const exhaustive: never = source;
      throw new Error(`Unhandled source: ${exhaustive}`);
    }
  }
}

async function runSyncUnlocked(source: SyncSource, goodreadsCsv?: string) {
  return runRecordedJob(source, () => runSource(source, goodreadsCsv));
}

export async function runSync(
  source: SyncSource,
  goodreadsCsv?: string,
  options?: { locked?: boolean },
): Promise<{
  id: number;
  status: SyncStatus;
  processed: number;
  upserted: number;
  message: string | null;
}> {
  if (options?.locked) return runSyncUnlocked(source, goodreadsCsv);
  return withSyncLock(() => runSyncUnlocked(source, goodreadsCsv));
}

export async function runAllSyncs(): Promise<Array<Awaited<ReturnType<typeof runSync>>>> {
  return withSyncLock(async () => {
    const results = [];
    for (const source of syncSources) {
      if (source === "goodreads") continue;
      results.push(await runSyncUnlocked(source));
    }
    return results;
  });
}

export async function runRecordedJob(
  source: SyncSource,
  work: () => Promise<SyncResult>,
): Promise<{
  id: number;
  status: SyncStatus;
  processed: number;
  upserted: number;
  message: string | null;
}> {
  const db = getDb();
  const inserted = db
    .insert(schema.syncRuns)
    .values({
      source,
      status: "running",
      itemsProcessed: 0,
      itemsUpserted: 0,
      startedAt: nowIso(),
    })
    .returning({ id: schema.syncRuns.id })
    .get();

  try {
    const result = await work();
    const status: SyncStatus = result.skipped ? "skipped" : result.partial ? "partial" : "success";
    const message = result.message ?? null;
    db.update(schema.syncRuns)
      .set({
        status,
        itemsProcessed: result.processed,
        itemsUpserted: result.upserted,
        message,
        finishedAt: nowIso(),
      })
      .where(eq(schema.syncRuns.id, inserted.id))
      .run();
    return { id: inserted.id, status, processed: result.processed, upserted: result.upserted, message };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync failed";
    db.update(schema.syncRuns)
      .set({
        status: "failed",
        message,
        finishedAt: nowIso(),
      })
      .where(eq(schema.syncRuns.id, inserted.id))
      .run();
    return { id: inserted.id, status: "failed", processed: 0, upserted: 0, message };
  }
}

export function latestSyncRuns() {
  return getDb().select().from(schema.syncRuns).orderBy(desc(schema.syncRuns.id)).limit(20).all();
}
