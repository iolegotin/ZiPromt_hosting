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
interface GlobalStats {
  totalCharsInput: number;
  totalCharsOutput: number;
  totalTranslations: number;
}
let globalStatsCache: { data: GlobalStats; expiresAt: number } | null = null;
const GLOBAL_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * GET /stats/global  (public — no auth required)
 * Returns aggregate token-efficiency statistics across all users.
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
    totalCharsInput:   Number(row?.totalCharsInput  ?? 0),
    totalCharsOutput:  Number(row?.totalCharsOutput ?? 0),
    totalTranslations: Number(row?.totalTranslations ?? 0),
  };

  globalStatsCache = { data, expiresAt: now + GLOBAL_CACHE_TTL_MS };
  res.json(data);
});

export default router;
