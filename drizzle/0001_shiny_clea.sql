CREATE TABLE `migration_receipts` (
	`backup_id` text NOT NULL,
	`table_name` text NOT NULL,
	`chunk_id` text NOT NULL,
	`content_hash` text NOT NULL,
	`row_count` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`backup_id`, `table_name`, `chunk_id`)
);
--> statement-breakpoint
CREATE TABLE `migration_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`backup_id` text NOT NULL,
	`status` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `account_latest_snapshots` ADD `today_video_count` integer;--> statement-breakpoint
ALTER TABLE `account_latest_snapshots` ADD `today_video_validation` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `account_snapshot_history` ADD `today_video_count` integer;--> statement-breakpoint
ALTER TABLE `account_snapshot_history` ADD `today_video_validation` text DEFAULT '' NOT NULL;