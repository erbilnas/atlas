CREATE TABLE `cover_backfill_attempts` (
	`media_item_id` integer PRIMARY KEY NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_attempt_at` text,
	`next_retry_at` text,
	`last_result` text,
	`last_source` text,
	`chosen_url` text,
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
