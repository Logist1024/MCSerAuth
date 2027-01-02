DROP INDEX `notification_user_id_idx` ON `notification`;--> statement-breakpoint
DROP INDEX `notification_user_read_idx` ON `notification`;--> statement-breakpoint
DROP INDEX `post_category_id_idx` ON `post`;--> statement-breakpoint
DROP INDEX `post_status_idx` ON `post`;--> statement-breakpoint
DROP INDEX `post_pinned_idx` ON `post`;--> statement-breakpoint
DROP INDEX `post_last_activity_at_idx` ON `post`;--> statement-breakpoint
DROP INDEX `reply_post_id_idx` ON `reply`;--> statement-breakpoint
DROP INDEX `skin_is_active_idx` ON `skin`;--> statement-breakpoint
DROP INDEX `user_title_user_idx` ON `user_title`;--> statement-breakpoint
CREATE INDEX `point_transaction_user_created_idx` ON `point_transaction` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `report_status_created_idx` ON `report` (`status`,`created_at`);