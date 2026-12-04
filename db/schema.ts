import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
export { migrationReceipts, migrationState } from "./migration-schema";

export const appState = sqliteTable("app_state", {
  id: integer("id").primaryKey().notNull(),
  seedVersion: text("seed_version").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const accountProfiles = sqliteTable(
  "account_profiles",
  {
    username: text("username").primaryKey().notNull(),
    ownerName: text("owner_name").notNull().default(""),
    loginPhone: text("login_phone").notNull().default(""),
    registeredAt: text("registered_at").notNull().default(""),
    storefrontStatus: text("storefront_status").notNull().default(""),
    cartStatus: text("cart_status").notNull().default(""),
    operationNotes: text("operation_notes").notNull().default(""),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_account_profiles_owner").on(table.ownerName),
    index("idx_account_profiles_registered_at").on(table.registeredAt),
  ],
);

export const accountLatestSnapshots = sqliteTable(
  "account_latest_snapshots",
  {
    username: text("username").primaryKey().notNull(),
    snapshotDate: text("snapshot_date").notNull(),
    creatorUid: text("creator_uid").notNull().default(""),
    displayName: text("display_name").notNull().default(""),
    followerCount: integer("follower_count"),
    likeCount: integer("like_count"),
    followingCount: integer("following_count"),
    todayVideoCount: integer("today_video_count"),
    todayVideoValidation: text("today_video_validation").notNull().default(""),
    queryStatus: text("query_status").notNull().default("未刷新"),
    dataSource: text("data_source").notNull().default(""),
    profileUrl: text("profile_url").notNull().default(""),
    fastMossValidation: text("fastmoss_validation").notNull().default(""),
    capturedAt: integer("captured_at").notNull(),
    refreshError: text("refresh_error").notNull().default(""),
    rawResponseJson: text("raw_response_json").notNull().default("{}"),
  },
  (table) => [
    index("idx_account_latest_snapshots_date").on(table.snapshotDate),
    index("idx_account_latest_snapshots_captured_at").on(table.capturedAt),
    index("idx_account_latest_snapshots_query_status").on(table.queryStatus),
  ],
);

export const accountSnapshotHistory = sqliteTable(
  "account_snapshot_history",
  {
    username: text("username").notNull(),
    snapshotDate: text("snapshot_date").notNull(),
    creatorUid: text("creator_uid").notNull().default(""),
    displayName: text("display_name").notNull().default(""),
    followerCount: integer("follower_count"),
    likeCount: integer("like_count"),
    followingCount: integer("following_count"),
    todayVideoCount: integer("today_video_count"),
    todayVideoValidation: text("today_video_validation").notNull().default(""),
    queryStatus: text("query_status").notNull().default("未刷新"),
    dataSource: text("data_source").notNull().default(""),
    profileUrl: text("profile_url").notNull().default(""),
    fastMossValidation: text("fastmoss_validation").notNull().default(""),
    capturedAt: integer("captured_at").notNull(),
    refreshError: text("refresh_error").notNull().default(""),
    rawResponseJson: text("raw_response_json").notNull().default("{}"),
  },
  (table) => [
    primaryKey({ columns: [table.username, table.snapshotDate] }),
    index("idx_account_snapshot_history_date").on(table.snapshotDate),
    index("idx_account_snapshot_history_lookup").on(table.username, table.snapshotDate),
    index("idx_account_snapshot_history_query_status").on(table.queryStatus),
  ],
);
