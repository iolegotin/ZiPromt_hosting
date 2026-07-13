import { sql } from "drizzle-orm";
import { index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./auth";

export const paymentStatusEnum = pgEnum("payment_status", [
  "pending",
  "success",
  "fail",
  "refunded",
]);

export const paymentsTable = pgTable(
  "payments",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    orderId: varchar("order_id").notNull().unique(),
    amount: integer("amount").notNull(),
    currency: varchar("currency").notNull().default("RUB"),
    status: paymentStatusEnum("status").notNull().default("pending"),
    plan: varchar("plan").$type<"monthly" | "annual">().notNull().default("monthly"),
    pointsUsed: integer("points_used").notNull().default(0),
    tBankPaymentId: varchar("tbank_payment_id"),
    paymentUrl: text("payment_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    index("IDX_payments_user_id").on(table.userId),
    index("IDX_payments_order_id").on(table.orderId),
    index("IDX_payments_status").on(table.status),
    uniqueIndex("IDX_payments_user_inflight")
      .on(table.userId)
      .where(sql`status = 'pending' AND payment_url IS NULL`),
  ],
);

export const appSettingsTable = pgTable("app_settings", {
  key: varchar("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const pointsTransactionTypeEnum = pgEnum("points_transaction_type", [
  "earned",
  "spent",
]);

export const pointsTransactionsTable = pgTable(
  "points_transactions",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    type: pointsTransactionTypeEnum("type").notNull(),
    description: text("description").notNull(),
    relatedPaymentId: varchar("related_payment_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("IDX_points_transactions_user_id").on(table.userId),
  ],
);

export const insertPaymentSchema = createInsertSchema(paymentsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const selectPaymentSchema = createSelectSchema(paymentsTable);

export type InsertPayment = z.infer<typeof insertPaymentSchema>;
export type Payment = typeof paymentsTable.$inferSelect;

export type AppSetting = typeof appSettingsTable.$inferSelect;
export type PointsTransaction = typeof pointsTransactionsTable.$inferSelect;
