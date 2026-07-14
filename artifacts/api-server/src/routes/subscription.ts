import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";

const router = Router();

const TRIAL_DAYS = 7;

router.post("/subscription/trial", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;

  const [user] = await db
    .select({
      subscriptionStatus: usersTable.subscriptionStatus,
      trialUsed: usersTable.trialUsed,
      emailVerified: usersTable.emailVerified,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  if (!user.emailVerified) {
    res.status(403).json({ error: "email_not_verified" });
    return;
  }

  if (user.trialUsed) {
    res.status(409).json({ error: "Пробный период уже был использован" });
    return;
  }

  if (user.subscriptionStatus !== "free") {
    res.status(409).json({ error: "Недоступно для текущего тарифа" });
    return;
  }

  const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);

  const [updated] = await db
    .update(usersTable)
    .set({
      subscriptionStatus: "trial",
      subscriptionExpiresAt: trialEndsAt,
      trialUsed: true,
    })
    .where(eq(usersTable.id, userId))
    .returning({
      subscriptionStatus: usersTable.subscriptionStatus,
      subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      trialUsed: usersTable.trialUsed,
    });

  res.json({ success: true, ...updated, trialEndsAt });
});

export default router;
