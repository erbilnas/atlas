import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getDataDir, getDbPath } from "../lib/config";
import { MATCHER_VERSION, linkAchievementsToGames } from "../lib/matching";
import * as schema from "./schema";

export type AtlasDb = BetterSQLite3Database<typeof schema>;

let sqlite: Database.Database | null = null;
let db: AtlasDb | null = null;

export function getSqlite(): Database.Database {
  if (!sqlite) {
    sqlite = new Database(getDbPath());
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 5000");
  }
  return sqlite;
}

let achievementLinksReady = false;

export function getDb(): AtlasDb {
  if (!db) {
    db = drizzle(getSqlite(), { schema });
    getSqlite().pragma("foreign_keys = OFF");
    migrate(db, { migrationsFolder: path.resolve("drizzle") });
    getSqlite().pragma("foreign_keys = ON");
    achievementLinksReady = false;
  }
  if (!achievementLinksReady) {
    achievementLinksReady = true;
    recomputeAchievementLinksIfNeeded();
  }
  return db;
}

function matcherVersionPath(): string {
  return path.join(getDataDir(), "exophase-matcher-version");
}

function recomputeAchievementLinksIfNeeded(): void {
  try {
    let stored = "";
    try {
      stored = readFileSync(matcherVersionPath(), "utf8").trim();
    } catch {
      stored = "";
    }
    if (stored === String(MATCHER_VERSION)) return;
    linkAchievementsToGames();
    writeFileSync(matcherVersionPath(), String(MATCHER_VERSION));
  } catch (error) {
    console.error("Failed to recompute Exophase achievement links", error);
  }
}

export function closeDb(): void {
  db = null;
  achievementLinksReady = false;
  if (sqlite) {
    sqlite.close();
    sqlite = null;
  }
}

export function resetDbForTests(): void {
  closeDb();
}

export { schema };
