CREATE TABLE `oauth_tokens` (
	`provider` text PRIMARY KEY NOT NULL,
	`ciphertext` text NOT NULL,
	`iv` text NOT NULL,
	`tag` text NOT NULL,
	`username` text,
	`expires_at` text,
	`updated_at` text NOT NULL
);
