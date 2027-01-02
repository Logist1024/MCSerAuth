DROP INDEX "notification_user_id_idx";--> statement-breakpoint
DROP INDEX "notification_user_read_idx";--> statement-breakpoint
DROP INDEX "post_category_id_idx";--> statement-breakpoint
DROP INDEX "post_status_idx";--> statement-breakpoint
DROP INDEX "post_pinned_idx";--> statement-breakpoint
DROP INDEX "post_last_activity_at_idx";--> statement-breakpoint
DROP INDEX "reply_post_id_idx";--> statement-breakpoint
DROP INDEX "skin_is_active_idx";--> statement-breakpoint
DROP INDEX "user_title_user_idx";--> statement-breakpoint
CREATE INDEX "point_transaction_user_created_idx" ON "point_transaction" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "report_status_created_idx" ON "report" USING btree ("status","created_at");