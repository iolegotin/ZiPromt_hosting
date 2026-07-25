import { sql } from "drizzle-orm";
import { boolean, index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, varchar, primaryKey } from "drizzle-orm/pg-core";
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
    tBankPaymentId: varchar("tbank_payment_id"),
    paymentUrl: text("payment_url"),
    appliedPromoCodeId: varchar("applied_promo_code_id"),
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

export const promoCodesTable = pgTable("promo_codes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: varchar("code", { length: 64 }).notNull().unique(),
  discountPriceRub: integer("discount_price_rub"),   // null for grant-type codes
  // null → discount code (uses discountPriceRub)
  // 0   → permanent grant (no expiry)
  // 1/3 → grant N calendar months
  grantMonths: integer("grant_months"),
  maxUses: integer("max_uses"),
  usesCount: integer("uses_count").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const promoCodeUsagesTable = pgTable(
  "promo_code_usages",
  {
    promoCodeId: varchar("promo_code_id")
      .notNull()
      .references(() => promoCodesTable.id, { onDelete: "cascade" }),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.promoCodeId, table.userId] }),
    index("IDX_promo_code_usages_user_id").on(table.userId),
  ],
);

export type PromoCodeUsage = typeof promoCodeUsagesTable.$inferSelect;

export const insertPaymentSchema = createInsertSchema(paymentsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const selectPaymentSchema = createSelectSchema(paymentsTable);

export type InsertPayment = z.infer<typeof insertPaymentSchema>;
export type Payment = typeof paymentsTable.$inferSelect;

export type AppSetting = typeof appSettingsTable.$inferSelect;

export type PromoCode = typeof promoCodesTable.$inferSelect;
