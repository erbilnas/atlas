CREATE TABLE `media_items_new` (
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
INSERT INTO `media_items_new` (
	`id`, `slug`, `media_type`, `title`, `normalized_title`, `subtitle`, `release_year`, `status`, `rating`, `playtime_minutes`, `started_at`, `completed_at`, `added_at`, `cover_image_id`, `primary_source`, `created_at`, `updated_at`
)
SELECT
	`id`, `slug`, `media_type`, `title`, `normalized_title`, `subtitle`, `release_year`, `status`, `rating`, `playtime_minutes`, `started_at`, `completed_at`, `added_at`, `cover_image_id`, `primary_source`, `created_at`, `updated_at`
FROM `media_items`;
--> statement-breakpoint
DROP TABLE `media_items`;
--> statement-breakpoint
ALTER TABLE `media_items_new` RENAME TO `media_items`;
--> statement-breakpoint
CREATE UNIQUE INDEX `media_items_slug_unique` ON `media_items` (`slug`);
