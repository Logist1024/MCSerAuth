ALTER TABLE `token` ADD `previous_refresh_token_hash` text;--> statement-breakpoint
CREATE INDEX `token_previous_refresh_hash_idx` ON `token` (`previous_refresh_token_hash`);