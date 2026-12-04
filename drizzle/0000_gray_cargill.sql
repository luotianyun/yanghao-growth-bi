CREATE TABLE `account_latest_snapshots` (
	`username` text PRIMARY KEY NOT NULL,
	`snapshot_date` text NOT NULL,
	`creator_uid` text DEFAULT '' NOT NULL,
	`display_name` text DEFAULT '' NOT NULL,
	`follower_count` integer,
	`like_count` integer,
	`following_count` integer,
	`query_status` text DEFAULT '未刷新' NOT NULL,
	`data_source` text DEFAULT '' NOT NULL,
	`profile_url` text DEFAULT '' NOT NULL,
	`fastmoss_validation` text DEFAULT '' NOT NULL,
	`captured_at` integer NOT NULL,
	`refresh_error` text DEFAULT '' NOT NULL,
	`raw_response_json` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_account_latest_snapshots_date` ON `account_latest_snapshots` (`snapshot_date`);--> statement-breakpoint
CREATE INDEX `idx_account_latest_snapshots_captured_at` ON `account_latest_snapshots` (`captured_at`);--> statement-breakpoint
CREATE INDEX `idx_account_latest_snapshots_query_status` ON `account_latest_snapshots` (`query_status`);--> statement-breakpoint
CREATE TABLE `account_profiles` (
	`username` text PRIMARY KEY NOT NULL,
	`owner_name` text DEFAULT '' NOT NULL,
	`login_phone` text DEFAULT '' NOT NULL,
	`registered_at` text DEFAULT '' NOT NULL,
	`storefront_status` text DEFAULT '' NOT NULL,
	`cart_status` text DEFAULT '' NOT NULL,
	`operation_notes` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_account_profiles_owner` ON `account_profiles` (`owner_name`);--> statement-breakpoint
CREATE INDEX `idx_account_profiles_registered_at` ON `account_profiles` (`registered_at`);--> statement-breakpoint
CREATE TABLE `account_snapshot_history` (
	`username` text NOT NULL,
	`snapshot_date` text NOT NULL,
	`creator_uid` text DEFAULT '' NOT NULL,
	`display_name` text DEFAULT '' NOT NULL,
	`follower_count` integer,
	`like_count` integer,
	`following_count` integer,
	`query_status` text DEFAULT '未刷新' NOT NULL,
	`data_source` text DEFAULT '' NOT NULL,
	`profile_url` text DEFAULT '' NOT NULL,
	`fastmoss_validation` text DEFAULT '' NOT NULL,
	`captured_at` integer NOT NULL,
	`refresh_error` text DEFAULT '' NOT NULL,
	`raw_response_json` text DEFAULT '{}' NOT NULL,
	PRIMARY KEY(`username`, `snapshot_date`)
);
--> statement-breakpoint
CREATE INDEX `idx_account_snapshot_history_date` ON `account_snapshot_history` (`snapshot_date`);--> statement-breakpoint
CREATE INDEX `idx_account_snapshot_history_lookup` ON `account_snapshot_history` (`username`,`snapshot_date`);--> statement-breakpoint
CREATE INDEX `idx_account_snapshot_history_query_status` ON `account_snapshot_history` (`query_status`);--> statement-breakpoint
CREATE TABLE `app_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`seed_version` text NOT NULL,
	`updated_at` integer NOT NULL
);
