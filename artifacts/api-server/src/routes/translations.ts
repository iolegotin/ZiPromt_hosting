import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";
import { getSetting } from "../lib/settings.js";

const router = Router();

async function getDailyLimit(): Promise<number> {
  const val = await getSetting("free_daily_limit");
  const n = parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : 10;
}

function getTodayMidnightUTC(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

router.get("/translations/quota", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;

  const [user] = await db.select({
    subscriptionStatus: usersTable.subscriptionStatus,
    subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
    dailyTranslationsUsed: usersTable.dailyTranslationsUsed,
    dailyTranslationsResetAt: usersTable.dailyTranslationsResetAt,
  }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const isActiveSubscription =
    (user.subscriptionStatus === "active" || user.subscriptionStatus === "trial") &&
    (!user.subscriptionExpiresAt || user.subscriptionExpiresAt > new Date());

  const todayMidnight = getTodayMidnightUTC();
  const needsReset = !user.dailyTranslationsResetAt || user.dailyTranslationsResetAt < todayMidnight;
  const dailyUsed = needsReset ? 0 : user.dailyTranslationsUsed;
  const dailyLimit = await getDailyLimit();

  res.json({
    dailyTranslationsUsed: dailyUsed,
    dailyLimit: isActiveSubscription ? null : dailyLimit,
    subscriptionStatus: user.subscriptionStatus,
    unlimited: isActiveSubscription,
  });
});

// Legacy endpoint — kept for backward compatibility with older extension builds.
// New code should use POST /optimize instead.
router.post("/translations/use", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;

  const [user] = await db.select({
    subscriptionStatus: usersTable.subscriptionStatus,
    subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
    emailVerified: usersTable.emailVerified,
    dailyTranslationsUsed: usersTable.dailyTranslationsUsed,
    dailyTranslationsResetAt: usersTable.dailyTranslationsResetAt,
  }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  if (!user.emailVerified) {
    res.status(403).json({ error: "email_not_verified" });
    return;
  }

  const isActiveSub =
    (user.subscriptionStatus === "active" || user.subscriptionStatus === "trial") &&
    (!user.subscriptionExpiresAt || user.subscriptionExpiresAt > new Date());

  const todayMidnight = getTodayMidnightUTC();
  const needsReset = !user.dailyTranslationsResetAt || user.dailyTranslationsResetAt < todayMidnight;
  const dailyUsed = needsReset ? 0 : user.dailyTranslationsUsed;
  const dailyLimit = await getDailyLimit();

  if (!isActiveSub && dailyUsed >= dailyLimit) {
    res.status(402).json({
      error: "limit_reached",
      dailyTranslationsUsed: dailyUsed,
      dailyLimit,
    });
    return;
  }

  const now = new Date();
  const [updated] = await db.update(usersTable)
    .set(needsReset
      ? { dailyTranslationsUsed: 1, dailyTranslationsResetAt: now }
      : { dailyTranslationsUsed: sql`${usersTable.dailyTranslationsUsed} + 1` })
    .where(eq(usersTable.id, userId))
    .returning({ dailyTranslationsUsed: usersTable.dailyTranslationsUsed });

  res.json({
    success: true,
    dailyTranslationsUsed: updated.dailyTranslationsUsed,
    dailyLimit: isActiveSub ? null : dailyLimit,
  });
});

export default router;
