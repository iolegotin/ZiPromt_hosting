import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";

const router = Router();

router.post("/translations/use", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;

  const [user] = await db.select({
    translationsUsed: usersTable.translationsUsed,
    translationsLimit: usersTable.translationsLimit,
    subscriptionStatus: usersTable.subscriptionStatus,
    subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
    emailVerified: usersTable.emailVerified,
  }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  if (!user.emailVerified) {
    res.status(403).json({ error: "email_not_verified" });
    return;
  }

  const isActiveSubscription =
    user.subscriptionStatus === "active" &&
    (!user.subscriptionExpiresAt || user.subscriptionExpiresAt > new Date());

  if (!isActiveSubscription && user.translationsUsed >= user.translationsLimit) {
    res.status(402).json({
      error: "Лимит переводов исчерпан",
      translationsUsed: user.translationsUsed,
      translationsLimit: user.translationsLimit,
    });
    return;
  }

  const [updated] = await db.update(usersTable)
    .set({ translationsUsed: sql`${usersTable.translationsUsed} + 1` })
    .where(eq(usersTable.id, userId))
    .returning({
      translationsUsed: usersTable.translationsUsed,
      translationsLimit: usersTable.translationsLimit,
    });

  res.json({
    success: true,
    translationsUsed: updated.translationsUsed,
    translationsLimit: updated.translationsLimit,
    remaining: isActiveSubscription ? null : updated.translationsLimit - updated.translationsUsed,
  });
});

router.get("/translations/quota", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;

  const [user] = await db.select({
    translationsUsed: usersTable.translationsUsed,
    translationsLimit: usersTable.translationsLimit,
    subscriptionStatus: usersTable.subscriptionStatus,
    subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
  }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const isActiveSubscription =
    user.subscriptionStatus === "active" &&
    (!user.subscriptionExpiresAt || user.subscriptionExpiresAt > new Date());

  res.json({
    translationsUsed: user.translationsUsed,
    translationsLimit: user.translationsLimit,
    remaining: isActiveSubscription ? null : user.translationsLimit - user.translationsUsed,
    subscriptionStatus: user.subscriptionStatus,
    unlimited: isActiveSubscription,
  });
});

export default router;
