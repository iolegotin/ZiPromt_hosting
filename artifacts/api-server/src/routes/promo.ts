import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, promoCodesTable, promoCodeUsagesTable, paymentsTable } from "@workspace/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";
import { getSetting } from "../lib/settings.js";
import { z } from "zod/v4";

const router = Router();

// POST /api/promo/apply — validate and apply promo code for the current user
const applyBodySchema = z.object({
  code: z.string().min(1).max(64).transform((s) => s.trim().toUpperCase()),
});

router.post("/promo/apply", requireAuth, async (req, res) => {
  const parsed = applyBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Укажите промо-код" });
    return;
  }

  const { code } = parsed.data;
  const userId = req.jwtUser!.userId;

  const [promoCode] = await db
    .select()
    .from(promoCodesTable)
    .where(eq(promoCodesTable.code, code))
    .limit(1);

  if (!promoCode) {
    res.status(404).json({ error: "Промо-код не найден" });
    return;
  }

  if (!promoCode.isActive) {
    res.status(409).json({ error: "Промо-код деактивирован" });
    return;
  }

  if (promoCode.maxUses !== null && promoCode.usesCount >= promoCode.maxUses) {
    res.status(409).json({ error: "Промо-код исчерпан" });
    return;
  }

  // Check whether this user has already used this promo code
  const [existingUsage] = await db
    .select({ promoCodeId: promoCodeUsagesTable.promoCodeId })
    .from(promoCodeUsagesTable)
    .where(
      and(
        eq(promoCodeUsagesTable.promoCodeId, promoCode.id),
        eq(promoCodeUsagesTable.userId, userId),
      ),
    )
    .limit(1);

  const [historicalUsage] = existingUsage ? [] : await db
    .select({ id: paymentsTable.id })
    .from(paymentsTable)
    .where(
      and(
        eq(paymentsTable.userId, userId),
        eq(paymentsTable.appliedPromoCodeId, promoCode.id),
        eq(paymentsTable.status, "success"),
      ),
    )
    .limit(1);

  if (existingUsage || historicalUsage) {
    res.status(409).json({ error: "Вы уже использовали этот промо-код" });
    return;
  }

  // ── Grant-type code: activate subscription immediately ──────────────────
  if (promoCode.grantMonths !== null) {
    const subscriptionDaysStr = await getSetting("subscription_days");
    const monthlyDays = Math.min(parseInt(subscriptionDaysStr, 10) || 30, 3650);

    let expiresAt: Date | null = null;
    if (promoCode.grantMonths !== 0) {
      const [currentUser] = await db
        .select({ subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
        .from(usersTable)
        .where(eq(usersTable.id, userId))
        .limit(1);

      // Extend from current expiry if still active, otherwise from now
      const base =
        currentUser?.subscriptionExpiresAt && currentUser.subscriptionExpiresAt > new Date()
          ? currentUser.subscriptionExpiresAt
          : new Date();
      expiresAt = new Date(base);
      if (promoCode.grantMonths === -1) {
        // -1 = 1 week (7 days)
        expiresAt.setDate(expiresAt.getDate() + 7);
      } else {
        expiresAt.setDate(expiresAt.getDate() + monthlyDays * promoCode.grantMonths);
      }
    }
    // grantMonths === 0 → permanent: expiresAt stays null

    await db.update(usersTable)
      .set({
        subscriptionStatus: "active",
        subscriptionExpiresAt: expiresAt,
        autoRenew: false,
        usedPromoCode: promoCode.code,
      })
      .where(eq(usersTable.id, userId));

    await db
      .update(promoCodesTable)
      .set({ usesCount: sql`${promoCodesTable.usesCount} + 1` })
      .where(eq(promoCodesTable.id, promoCode.id));

    await db
      .insert(promoCodeUsagesTable)
      .values({ promoCodeId: promoCode.id, userId })
      .onConflictDoNothing();

    res.json({
      granted: true,
      grantMonths: promoCode.grantMonths,
      subscriptionExpiresAt: expiresAt?.toISOString() ?? null,
    });
    return;
  }

  // ── Discount-type code: store on user for use at checkout ────────────────
  await db
    .update(usersTable)
    .set({ appliedPromoCode: promoCode.id })
    .where(eq(usersTable.id, userId));

  res.json({ discountPriceRub: promoCode.discountPriceRub });
});

// DELETE /api/promo/apply — clear pending discount promo code
router.delete("/promo/apply", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;
  await db
    .update(usersTable)
    .set({ appliedPromoCode: null })
    .where(eq(usersTable.id, userId));
  res.json({ ok: true });
});

export default router;
