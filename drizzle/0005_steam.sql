CREATE TABLE `steam_library` (
	`app_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`playtime_minutes` integer DEFAULT 0 NOT NULL,
	`playtime_2weeks_minutes` integer,
	`last_played_at` text,
	`cover_image_id` integer,
	`media_item_id` integer,
	`match_confidence` integer,
	`header_image_url` text,
	`store_url` text,
	`raw_json` text,
	`synced_at` text NOT NULL,
	FOREIGN KEY (`cover_image_id`) REFERENCES `cached_images`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `steam_library_media_item_id` ON `steam_library` (`media_item_id`);
--> statement-breakpoint
CREATE TABLE `steam_wishlist` (
	`app_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`priority` integer,
	`added_at` text,
	`coming_soon` integer DEFAULT 0 NOT NULL,
	`release_at` text,
	`release_label` text,
	`release_sort` integer,
	`cover_image_id` integer,
	`header_image_url` text,
	`store_url` text,
	`raw_json` text,
	`synced_at` text NOT NULL,
	FOREIGN KEY (`cover_image_id`) REFERENCES `cached_images`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `scheduler_state` (
	`id` text PRIMARY KEY NOT NULL,
	`last_started_at` text,
	`last_finished_at` text,
	`last_status` text,
	`last_message` text,
	`next_run_at` text
);
--> statement-breakpoint
CREATE TABLE `steam_prune_guard` (
	`scope` text PRIMARY KEY NOT NULL,
	`pending_count` integer,
	`pending_fingerprint` text
);
