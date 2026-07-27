import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, varchar } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const sessionsTable = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: jsonb("sess").notNull(),
    expire: timestamp("expire").notNull(),
  },
  (table) => [index("IDX_session_expire").on(table.expire)],
);

export const subscriptionStatusEnum = pgEnum("subscription_status", [
  "free",
  "trial",
  "active",
  "expired",
]);

export const usersTable = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email").unique().notNull(),
  passwordHash: varchar("password_hash").notNull(),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  subscriptionStatus: subscriptionStatusEnum("subscription_status").notNull().default("free"),
  subscriptionExpiresAt: timestamp("subscription_expires_at", { withTimezone: true }),
  isAdmin: boolean("is_admin").notNull().default(false),
  emailVerified: boolean("email_verified").notNull().default(false),
  autoRenew: boolean("auto_renew").notNull().default(false),
  subscriptionPlan: varchar("subscription_plan").$type<"monthly" | "annual">(),
  rebillKey: varchar("rebill_key"),
  trialUsed: boolean("trial_used").notNull().default(false),
  dailyTranslationsUsed: integer("daily_translations_used").notNull().default(0),
  dailyTranslationsResetAt: timestamp("daily_translations_reset_at", { withTimezone: true }),
  emailVerificationToken: varchar("email_verification_token"),
  emailVerificationExpires: timestamp("email_verification_expires", { withTimezone: true }),
  passwordResetToken: varchar("password_reset_token"),
  passwordResetTokenExpiresAt: timestamp("password_reset_token_expires_at", { withTimezone: true }),
  lastPasswordResetRequestAt: timestamp("last_password_reset_request_at", { withTimezone: true }),
  tokenVersion: integer("token_version").notNull().default(0),
  appliedPromoCode: varchar("applied_promo_code"),
  usedPromoCode: varchar("used_promo_code"),
  customSnippets: jsonb("custom_snippets").$type<Array<{id:string;name:string;text:string;enabled:boolean}>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

/**
 * Shared rate-limit store — used by all server instances so counters are
 * consistent across an autoscale deployment.  Replaces the default per-process
 * MemoryStore supplied by express-rate-limit and the in-process Map objects
 * used for per-email / per-user cooldowns.
 */
export const rateLimitStoreTable = pgTable(
  "rate_limit_store",
  {
    key: text("key").primaryKey(),
    hits: integer("hits").notNull().default(1),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("IDX_rate_limit_expires").on(table.expiresAt)],
);

export const insertUserSchema = createInsertSchema(usersTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const selectUserSchema = createSelectSchema(usersTable);

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
export type UpsertUser = typeof usersTable.$inferInsert;
