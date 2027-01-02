import { describe, expect, it } from "vitest";
import { getDb, getSqlite, schema } from "../src/db";

describe("database schema and migrations", () => {
  it("runs migrations and enables WAL", () => {
    const db = getDb();
    const sqlite = getSqlite();
    const journal = sqlite.pragma("journal_mode", { simple: true });
    expect(String(journal).toLowerCase()).toBe("wal");

    const tables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as Array<{ name: string }>;
    const names = tables.map((table) => table.name);
    for (const table of [
      "media_items",
      "source_records",
      "achievement_summaries",
      "media_links",
      "user_extensions",
      "cached_images",
      "sync_runs",
      "oauth_tokens",
      "steam_library",
      "steam_wishlist",
      "scheduler_state",
      "steam_prune_guard",
      "cover_backfill_attempts",
    ]) {
      expect(names).toContain(table);
    }

    db.insert(schema.mediaItems)
      .values({
        slug: "game-schema-check",
        mediaType: "game",
        title: "Schema Check",
        normalizedTitle: "schema check",
        status: "backlog",
        primarySource: "manual",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .run();

    const row = db.select().from(schema.mediaItems).all().find((item) => item.slug === "game-schema-check");
    expect(row?.title).toBe("Schema Check");

    const columns = sqlite.prepare("PRAGMA table_info(media_items)").all() as Array<{ name: string }>;
    expect(columns.map((column) => column.name)).toContain("details_json");

    const foreignKeys = sqlite.prepare("PRAGMA foreign_key_list(media_items)").all() as Array<{
      table: string;
      from: string;
      to: string;
      on_delete: string;
    }>;
    expect(foreignKeys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "cached_images",
          from: "cover_image_id",
          to: "id",
          on_delete: "SET NULL",
        }),
      ]),
    );

    const indexes = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
      .all() as Array<{ name: string }>;
    const indexNames = indexes.map((index) => index.name);
    for (const name of [
      "media_items_cover_image_id",
      "media_items_media_type",
      "media_items_normalized_title",
      "source_records_media_item_id",
      "achievement_summaries_media_item_id",
      "achievement_summaries_normalized_title",
      "media_links_media_item_id",
      "sync_runs_source_id",
      "steam_library_media_item_id",
      "steam_library_cover_image_id",
      "steam_wishlist_cover_image_id",
    ]) {
      expect(indexNames).toContain(name);
    }
  });
});
