import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import path from "node:path";
import { getDbPath } from "../lib/config";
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

export function getDb(): AtlasDb {
  if (!db) {
    db = drizzle(getSqlite(), { schema });
    getSqlite().pragma("foreign_keys = OFF");
    migrate(db, { migrationsFolder: path.resolve("drizzle") });
    getSqlite().pragma("foreign_keys = ON");
  }
  return db;
}

export function resetDbForTests(): void {
  db = null;
  if (sqlite) {
    sqlite.close();
    sqlite = null;
  }
}

export { schema };
