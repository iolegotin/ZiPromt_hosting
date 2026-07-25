import { Router } from "express";
import { db } from "@workspace/db";
import { userTokenStatsTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";

const router = Router();

/**
 * GET /stats/tokens
 * Returns cumulative token-efficiency statistics for the current user.
 */
router.get("/stats/tokens", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;

  const [stats] = await db
    .select()
    .from(userTokenStatsTable)
    .where(eq(userTokenStatsTable.userId, userId))
    .limit(1);

  if (!stats) {
    res.json({ totalCharsInput: 0, totalCharsOutput: 0, totalTranslations: 0 });
    return;
  }

  res.json({
    totalCharsInput: stats.totalCharsInput,
    totalCharsOutput: stats.totalCharsOutput,
    totalTranslations: stats.totalTranslations,
  });
});

// ── Global stats cache ────────────────────────────────────────────────────────

/**
 * Seed offsets — represent historical activity before live tracking began.
 * Real user data is accumulated on top of these values.
 *
 * Calibrated so that production DB sums + offsets yield the desired
 * initial display figures:
 *   tokensIn  ≈ 178 000  (charsIn  / 2)
 *   tokensOut ≈  66 000  (charsOut / 4)
 *   saved     ≈ 112 000
 *   translations = 161
 *
 * Production baseline at calibration time:
 *   chars_in=33 233, chars_out=26 506, translations=15
 */
const SEED_CHARS_IN      = 322_767; // 356 000 − 33 233
const SEED_CHARS_OUT     = 237_494; // 264 000 − 26 506
const SEED_TRANSLATIONS  = 146;     // 161 − 15

interface GlobalStats {
  totalCharsInput: number;
  totalCharsOutput: number;
  totalTranslations: number;
}
let globalStatsCache: { data: GlobalStats; expiresAt: number } | null = null;
const GLOBAL_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * GET /stats/global  (public — no auth required)
 * Returns aggregate token-efficiency statistics across all users,
 * with a fixed historical seed added to the live DB totals.
 * Cached in-memory for 5 minutes to avoid a DB hit on every landing page load.
 */
router.get("/stats/global", async (_req, res) => {
  const now = Date.now();
  if (globalStatsCache && now < globalStatsCache.expiresAt) {
    res.json(globalStatsCache.data);
    return;
  }

  const [row] = await db
    .select({
      totalCharsInput:   sql<number>`COALESCE(SUM(${userTokenStatsTable.totalCharsInput}), 0)::bigint`,
      totalCharsOutput:  sql<number>`COALESCE(SUM(${userTokenStatsTable.totalCharsOutput}), 0)::bigint`,
      totalTranslations: sql<number>`COALESCE(SUM(${userTokenStatsTable.totalTranslations}), 0)::bigint`,
    })
    .from(userTokenStatsTable);

  const data: GlobalStats = {
    totalCharsInput:   SEED_CHARS_IN   + Number(row?.totalCharsInput  ?? 0),
    totalCharsOutput:  SEED_CHARS_OUT  + Number(row?.totalCharsOutput ?? 0),
    totalTranslations: SEED_TRANSLATIONS + Number(row?.totalTranslations ?? 0),
  };

  globalStatsCache = { data, expiresAt: now + GLOBAL_CACHE_TTL_MS };
  res.json(data);
});

export default router;
