CREATE INDEX IF NOT EXISTS `media_items_cover_image_id` ON `media_items` (`cover_image_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `media_items_media_type` ON `media_items` (`media_type`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `media_items_normalized_title` ON `media_items` (`normalized_title`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `source_records_media_item_id` ON `source_records` (`media_item_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `achievement_summaries_media_item_id` ON `achievement_summaries` (`media_item_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `achievement_summaries_normalized_title` ON `achievement_summaries` (`normalized_title`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `media_links_media_item_id` ON `media_links` (`media_item_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `sync_runs_source_id` ON `sync_runs` (`source`,`id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `steam_library_media_item_id` ON `steam_library` (`media_item_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `steam_library_cover_image_id` ON `steam_library` (`cover_image_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `steam_wishlist_cover_image_id` ON `steam_wishlist` (`cover_image_id`);
