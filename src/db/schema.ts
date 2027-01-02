import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const mediaTypes = ["game", "book", "movie", "show", "boardgame", "theater"] as const;
export const mediaStatuses = [
  "playing",
  "watching",
  "reading",
  "completed",
  "backlog",
  "retired",
  "watchlist",
] as const;
export const sourceNames = [
  "hltb",
  "exophase",
  "trakt",
  "goodreads",
  "bgg",
  "tiyatrolar",
  "manual",
] as const;
export const syncStatuses = ["running", "success", "partial", "failed", "skipped"] as const;

export type MediaType = (typeof mediaTypes)[number];
export type MediaStatus = (typeof mediaStatuses)[number];
export type SourceName = (typeof sourceNames)[number];
export type SyncStatus = (typeof syncStatuses)[number];

export const cachedImages = sqliteTable("cached_images", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sourceUrl: text("source_url").notNull().unique(),
  source: text("source").notNull(),
  hash: text("hash").notNull(),
  width: integer("width"),
  height: integer("height"),
  mimeType: text("mime_type").notNull(),
  status: text("status").notNull(),
  fetchedAt: text("fetched_at").notNull(),
});

export const mediaItems = sqliteTable("media_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  mediaType: text("media_type", { enum: mediaTypes }).notNull(),
  title: text("title").notNull(),
  normalizedTitle: text("normalized_title").notNull(),
  subtitle: text("subtitle"),
  releaseYear: integer("release_year"),
  status: text("status", { enum: mediaStatuses }).notNull(),
  rating: integer("rating"),
  playtimeMinutes: integer("playtime_minutes"),
  startedAt: text("started_at"),
  completedAt: text("completed_at"),
  addedAt: text("added_at"),
  coverImageId: integer("cover_image_id").references(() => cachedImages.id, { onDelete: "set null" }),
  detailsJson: text("details_json"),
  primarySource: text("primary_source", { enum: sourceNames }).notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("media_items_cover_image_id").on(table.coverImageId),
  index("media_items_media_type").on(table.mediaType),
  index("media_items_normalized_title").on(table.normalizedTitle),
]);

export const sourceRecords = sqliteTable(
  "source_records",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    mediaItemId: integer("media_item_id")
      .notNull()
      .references(() => mediaItems.id),
    source: text("source", { enum: sourceNames }).notNull(),
    externalId: text("external_id").notNull(),
    externalUrl: text("external_url"),
    status: text("status"),
    ratingRaw: text("rating_raw"),
    platform: text("platform"),
    storefront: text("storefront"),
    rawJson: text("raw_json"),
    syncedAt: text("synced_at").notNull(),
  },
  (table) => [
    uniqueIndex("source_records_source_external_id").on(table.source, table.externalId),
    index("source_records_media_item_id").on(table.mediaItemId),
  ],
);

export const achievementSummaries = sqliteTable("achievement_summaries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  mediaItemId: integer("media_item_id").references(() => mediaItems.id),
  exophaseMasterId: text("exophase_master_id").notNull().unique(),
  title: text("title").notNull(),
  normalizedTitle: text("normalized_title").notNull(),
  platform: text("platform"),
  environmentSlug: text("environment_slug"),
  earnedAwards: integer("earned_awards").notNull().default(0),
  totalAwards: integer("total_awards").notNull().default(0),
  percent: integer("percent").notNull().default(0),
  earnedBronze: integer("earned_bronze").notNull().default(0),
  earnedSilver: integer("earned_silver").notNull().default(0),
  earnedGold: integer("earned_gold").notNull().default(0),
  earnedPlatinum: integer("earned_platinum").notNull().default(0),
  playtimeMinutes: integer("playtime_minutes"),
  lastPlayedAt: text("last_played_at"),
  awardsUrl: text("awards_url"),
  rawJson: text("raw_json"),
  syncedAt: text("synced_at").notNull(),
}, (table) => [
  index("achievement_summaries_media_item_id").on(table.mediaItemId),
  index("achievement_summaries_normalized_title").on(table.normalizedTitle),
]);

export const mediaLinks = sqliteTable("media_links", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  mediaItemId: integer("media_item_id")
    .notNull()
    .references(() => mediaItems.id),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  matchConfidence: integer("match_confidence").notNull(),
  isManual: integer("is_manual", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
}, (table) => [index("media_links_media_item_id").on(table.mediaItemId)]);

export const userExtensions = sqliteTable("user_extensions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  mediaItemId: integer("media_item_id")
    .notNull()
    .unique()
    .references(() => mediaItems.id),
  customNotes: text("custom_notes"),
  tagsJson: text("tags_json"),
  customRating: integer("custom_rating"),
  extraPlaytimeMinutes: integer("extra_playtime_minutes"),
  customWatchedDate: text("custom_watched_date"),
  isFavorite: integer("is_favorite", { mode: "boolean" }).notNull().default(false),
  isHidden: integer("is_hidden", { mode: "boolean" }).notNull().default(false),
  updatedAt: text("updated_at").notNull(),
});

export const syncRuns = sqliteTable("sync_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  source: text("source").notNull(),
  status: text("status", { enum: syncStatuses }).notNull(),
  itemsProcessed: integer("items_processed").notNull().default(0),
  itemsUpserted: integer("items_upserted").notNull().default(0),
  message: text("message"),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
}, (table) => [index("sync_runs_source_id").on(table.source, table.id)]);

export const oauthTokens = sqliteTable("oauth_tokens", {
  provider: text("provider").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  tag: text("tag").notNull(),
  username: text("username"),
  expiresAt: text("expires_at"),
  updatedAt: text("updated_at").notNull(),
});

export const steamLibrary = sqliteTable("steam_library", {
  appId: integer("app_id").primaryKey(),
  name: text("name").notNull(),
  playtimeMinutes: integer("playtime_minutes").notNull().default(0),
  playtime2WeeksMinutes: integer("playtime_2weeks_minutes"),
  lastPlayedAt: text("last_played_at"),
  coverImageId: integer("cover_image_id").references(() => cachedImages.id, { onDelete: "set null" }),
  mediaItemId: integer("media_item_id").references(() => mediaItems.id, { onDelete: "set null" }),
  matchConfidence: integer("match_confidence"),
  headerImageUrl: text("header_image_url"),
  storeUrl: text("store_url"),
  rawJson: text("raw_json"),
  syncedAt: text("synced_at").notNull(),
}, (table) => [
  index("steam_library_media_item_id").on(table.mediaItemId),
  index("steam_library_cover_image_id").on(table.coverImageId),
]);

export const steamWishlist = sqliteTable("steam_wishlist", {
  appId: integer("app_id").primaryKey(),
  name: text("name").notNull(),
  priority: integer("priority"),
  addedAt: text("added_at"),
  comingSoon: integer("coming_soon", { mode: "boolean" }).notNull().default(false),
  releaseAt: text("release_at"),
  releaseLabel: text("release_label"),
  releaseSort: integer("release_sort"),
  coverImageId: integer("cover_image_id").references(() => cachedImages.id, { onDelete: "set null" }),
  headerImageUrl: text("header_image_url"),
  storeUrl: text("store_url"),
  rawJson: text("raw_json"),
  syncedAt: text("synced_at").notNull(),
}, (table) => [index("steam_wishlist_cover_image_id").on(table.coverImageId)]);

export const schedulerState = sqliteTable("scheduler_state", {
  id: text("id").primaryKey(),
  lastStartedAt: text("last_started_at"),
  lastFinishedAt: text("last_finished_at"),
  lastStatus: text("last_status"),
  lastMessage: text("last_message"),
  nextRunAt: text("next_run_at"),
});

export const steamPruneGuard = sqliteTable("steam_prune_guard", {
  scope: text("scope").primaryKey(),
  pendingCount: integer("pending_count"),
  pendingFingerprint: text("pending_fingerprint"),
});

export const coverBackfillAttempts = sqliteTable("cover_backfill_attempts", {
  mediaItemId: integer("media_item_id")
    .primaryKey()
    .references(() => mediaItems.id, { onDelete: "cascade" }),
  attempts: integer("attempts").notNull().default(0),
  lastAttemptAt: text("last_attempt_at"),
  nextRetryAt: text("next_retry_at"),
  lastResult: text("last_result"),
  lastSource: text("last_source"),
  chosenUrl: text("chosen_url"),
});
