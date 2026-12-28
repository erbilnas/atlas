CREATE TABLE `steam_prune_guard` (
	`scope` text PRIMARY KEY NOT NULL,
	`pending_count` integer,
	`pending_fingerprint` text
);
