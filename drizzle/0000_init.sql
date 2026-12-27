CREATE TABLE `cached_images` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_url` text NOT NULL,
	`source` text NOT NULL,
	`hash` text NOT NULL,
	`width` integer,
	`height` integer,
	`mime_type` text NOT NULL,
	`status` text NOT NULL,
	`fetched_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cached_images_source_url_unique` ON `cached_images` (`source_url`);
--> statement-breakpoint
CREATE TABLE `media_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`media_type` text NOT NULL,
	`title` text NOT NULL,
	`normalized_title` text NOT NULL,
	`subtitle` text,
	`release_year` integer,
	`status` text NOT NULL,
	`rating` integer,
	`playtime_minutes` integer,
	`started_at` text,
	`completed_at` text,
	`added_at` text,
	`cover_image_id` integer,
	`primary_source` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`cover_image_id`) REFERENCES `cached_images`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_items_slug_unique` ON `media_items` (`slug`);
--> statement-breakpoint
CREATE TABLE `source_records` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_item_id` integer NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`external_url` text,
	`status` text,
	`rating_raw` text,
	`platform` text,
	`storefront` text,
	`raw_json` text,
	`synced_at` text NOT NULL,
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_records_source_external_id` ON `source_records` (`source`,`external_id`);
--> statement-breakpoint
CREATE TABLE `achievement_summaries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_item_id` integer,
	`exophase_master_id` text NOT NULL,
	`title` text NOT NULL,
	`normalized_title` text NOT NULL,
	`platform` text,
	`environment_slug` text,
	`earned_awards` integer DEFAULT 0 NOT NULL,
	`total_awards` integer DEFAULT 0 NOT NULL,
	`percent` integer DEFAULT 0 NOT NULL,
	`earned_bronze` integer DEFAULT 0 NOT NULL,
	`earned_silver` integer DEFAULT 0 NOT NULL,
	`earned_gold` integer DEFAULT 0 NOT NULL,
	`earned_platinum` integer DEFAULT 0 NOT NULL,
	`playtime_minutes` integer,
	`last_played_at` text,
	`awards_url` text,
	`raw_json` text,
	`synced_at` text NOT NULL,
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `achievement_summaries_exophase_master_id_unique` ON `achievement_summaries` (`exophase_master_id`);
--> statement-breakpoint
CREATE TABLE `media_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_item_id` integer NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`match_confidence` integer NOT NULL,
	`is_manual` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `user_extensions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_item_id` integer NOT NULL,
	`custom_notes` text,
	`tags_json` text,
	`custom_rating` integer,
	`extra_playtime_minutes` integer,
	`custom_watched_date` text,
	`is_favorite` integer DEFAULT false NOT NULL,
	`is_hidden` integer DEFAULT false NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_extensions_media_item_id_unique` ON `user_extensions` (`media_item_id`);
--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source` text NOT NULL,
	`status` text NOT NULL,
	`items_processed` integer DEFAULT 0 NOT NULL,
	`items_upserted` integer DEFAULT 0 NOT NULL,
	`message` text,
	`started_at` text NOT NULL,
	`finished_at` text
);
