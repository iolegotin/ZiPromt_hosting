import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, promoCodesTable, promoCodeUsagesTable, paymentsTable } from "@workspace/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";
import { z } from "zod/v4";

const router = Router();

// POST /api/promo/apply — validate and store promo code for the current user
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
  // Check both promo_code_usages (new records) and historical payments (pre-rollout)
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

  await db
    .update(usersTable)
    .set({ appliedPromoCode: promoCode.id })
    .where(eq(usersTable.id, userId));

  res.json({ discountPriceRub: promoCode.discountPriceRub });
});

// DELETE /api/promo/apply — clear applied promo code
router.delete("/promo/apply", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;
  await db
    .update(usersTable)
    .set({ appliedPromoCode: null })
    .where(eq(usersTable.id, userId));
  res.json({ ok: true });
});

export default router;
