import { integer, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

/**
 * Per-user cumulative token-efficiency statistics.
 * Incremented on each successful /api/optimize call.
 *
 * totalCharsInput  — characters in the original (Russian) text
 * totalCharsOutput — characters in the optimised English output
 *
 * Token estimates used on the frontend:
 *   Russian tokens ≈ totalCharsInput  / 2   (Cyrillic is ~2 chars/token in GPT tokenisers)
 *   English tokens ≈ totalCharsOutput / 4   (Latin is  ~4 chars/token)
 */
export const userTokenStatsTable = pgTable("user_token_stats", {
  userId: varchar("user_id")
    .primaryKey()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  totalCharsInput: integer("total_chars_input").notNull().default(0),
  totalCharsOutput: integer("total_chars_output").notNull().default(0),
  totalTranslations: integer("total_translations").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type UserTokenStats = typeof userTokenStatsTable.$inferSelect;
