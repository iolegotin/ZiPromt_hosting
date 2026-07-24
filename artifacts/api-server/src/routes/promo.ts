import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, promoCodesTable } from "@workspace/db/schema";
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
