import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const migrationState = sqliteTable("migration_state", {
  id: integer("id").primaryKey().notNull(),
  backupId: text("backup_id").notNull(),
  status: text("status").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const migrationReceipts = sqliteTable("migration_receipts", {
  backupId: text("backup_id").notNull(),
  tableName: text("table_name").notNull(),
  chunkId: text("chunk_id").notNull(),
  contentHash: text("content_hash").notNull(),
  rowCount: integer("row_count").notNull(),
  createdAt: integer("created_at").notNull(),
}, (table) => [primaryKey({ columns: [table.backupId, table.tableName, table.chunkId] })]);
