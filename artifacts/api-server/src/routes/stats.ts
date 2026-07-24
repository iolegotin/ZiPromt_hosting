import { Router } from "express";
import { db } from "@workspace/db";
import { userTokenStatsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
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

export default router;
