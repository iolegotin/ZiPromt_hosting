import { Router } from "express";
import crypto from "crypto";
import { db } from "@workspace/db";
import { paymentsTable, pointsTransactionsTable, usersTable } from "@workspace/db/schema";
import { and, desc, eq, gt, gte, inArray, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";
import { getSetting } from "../lib/settings.js";
import { tbankConfigured, tbankToken, verifyTBankSignature, cancelTBankPayment } from "../lib/tbank.js";
import { z } from "zod/v4";

const router = Router();

/**
 * Mutable container for test-only hooks injected by unit tests.
 * All fields are null/empty in production and must never be set in application code.
 *
 * preFetchHook – awaited inside /payments/init after the DB transaction commits
 * but before the T-Bank fetch call is dispatched. Tests can use this to pause
 * the winning request at the exact "committed, not yet fetched" state in order
 * to observe DB state and fetchCallCount before any T-Bank network activity.
 *
 * lastCancelPromises – populated with the settled promises of every fire-and-forget
 * cancelTBankPayment call so tests can await them before asserting logger calls.
 */
export const _testHooks: {
  preFetchHook: (() => Promise<void>) | null;
  lastCancelPromises: Promise<void>[];
} = {
  preFetchHook: null,
  lastCancelPromises: [],
};

function generateOrderId(): string {
  return `order_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: unknown }).code === "23505"
  );
}

const initBodySchema = z.object({
  plan: z.enum(["monthly", "annual"]).default("monthly"),
  pointsToUse: z.number().int().min(0).default(0),
  successUrl: z.string().url().optional(),
  failUrl: z.string().url().optional(),
});

router.post("/payments/init", requireAuth, async (req, res) => {
  if (!tbankConfigured()) {
    res.status(503).json({ error: "Эквайринг не настроен. Пожалуйста, добавьте TBANK_TERMINAL_KEY, TBANK_SECRET_KEY и TBANK_API_URL." });
    return;
  }

  const parsedBody = initBodySchema.safeParse(req.body);
  const plan: "monthly" | "annual" = parsedBody.success ? parsedBody.data.plan : "monthly";
  const successUrl = parsedBody.success ? parsedBody.data.successUrl : undefined;
  const failUrl = parsedBody.success ? parsedBody.data.failUrl : undefined;
  const pointsToUse = parsedBody.success ? parsedBody.data.pointsToUse : 0;

  const userId = req.jwtUser!.userId;
  const [user] = await db
    .select({ id: usersTable.id, email: usersTable.email, pointsBalance: usersTable.pointsBalance })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const priceStr = await getSetting("subscription_price_rub");
  const monthlyKopecks = Math.round(parseFloat(priceStr) * 100);
  const fullAmountKopecks = plan === "annual" ? monthlyKopecks * 10 : monthlyKopecks;
  const planCostRub = fullAmountKopecks / 100;

  // Validate pointsToUse
  if (pointsToUse > user.pointsBalance) {
    res.status(400).json({ error: "Недостаточно баллов" });
    return;
  }
  if (pointsToUse >= planCostRub) {
    res.status(400).json({ error: "Для полной оплаты баллами используйте /payments/activate-with-points" });
    return;
  }

  const amountKopecks = fullAmountKopecks - pointsToUse * 100;
  const shopName = await getSetting("shop_name");
  const planLabel = plan === "annual" ? "на год" : "на месяц";

  const DEDUP_WINDOW_MS = 30 * 60 * 1000;
  const IN_FLIGHT_TIMEOUT_MS = 2 * 60 * 1000;
  const now = Date.now();
  const windowStart = new Date(now - DEDUP_WINDOW_MS);
  const inFlightCutoff = new Date(now - IN_FLIGHT_TIMEOUT_MS);

  type TxResult =
    | { kind: "in_flight" }
    | { kind: "new"; paymentId: string; orderId: string; tBankIdsToCancel: string[] };

  const txResult = await db.transaction(async (tx): Promise<TxResult> => {
    await tx.execute(sql`SELECT id FROM ${usersTable} WHERE id = ${userId} FOR UPDATE`);

    const pendingRows = await tx
      .select({ id: paymentsTable.id, orderId: paymentsTable.orderId, paymentUrl: paymentsTable.paymentUrl, tBankPaymentId: paymentsTable.tBankPaymentId, createdAt: paymentsTable.createdAt })
      .from(paymentsTable)
      .where(
        and(
          eq(paymentsTable.userId, userId),
          eq(paymentsTable.status, "pending"),
          gte(paymentsTable.createdAt, windowStart),
        ),
      )
      .orderBy(desc(paymentsTable.createdAt));

    const withUrl = pendingRows.filter(r => r.paymentUrl != null);
    const tBankIdsToCancel: string[] = [];
    if (withUrl.length > 0) {
      await tx
        .update(paymentsTable)
        .set({ status: "fail" })
        .where(inArray(paymentsTable.id, withUrl.map(r => r.id)));
      for (const r of withUrl) {
        if (r.tBankPaymentId) tBankIdsToCancel.push(r.tBankPaymentId);
      }
    }

    const freshInFlight = pendingRows.find(r => r.paymentUrl == null && r.createdAt >= inFlightCutoff);
    if (freshInFlight) {
      return { kind: "in_flight" };
    }

    const staleIds = pendingRows.filter(r => r.paymentUrl == null && r.createdAt < inFlightCutoff).map(r => r.id);
    if (staleIds.length > 0) {
      await tx
        .update(paymentsTable)
        .set({ status: "fail" })
        .where(inArray(paymentsTable.id, staleIds));
    }

    const orderId = generateOrderId();
    const [newPayment] = await tx
      .insert(paymentsTable)
      .values({ userId, orderId, amount: amountKopecks, currency: "RUB", status: "pending", plan, pointsUsed: pointsToUse })
      .returning({ id: paymentsTable.id, orderId: paymentsTable.orderId });

    return { kind: "new", paymentId: newPayment.id, orderId: newPayment.orderId, tBankIdsToCancel };
  }).catch((err: unknown) => {
    if (isUniqueViolation(err)) {
      return { kind: "in_flight" } as TxResult;
    }
    throw err;
  });

  if (txResult.kind === "in_flight") {
    res.status(409).json({ error: "Платёж уже создаётся. Попробуйте через несколько секунд." });
    return;
  }

  _testHooks.lastCancelPromises = [];
  for (const tBankPaymentId of txResult.tBankIdsToCancel) {
    const p = cancelTBankPayment(tBankPaymentId, req.log).catch(() => {});
    _testHooks.lastCancelPromises.push(p);
  }

  if (_testHooks.preFetchHook) await _testHooks.preFetchHook();

  const { paymentId, orderId } = txResult;
  const terminalKey = process.env.TBANK_TERMINAL_KEY!;
  const secretKey = process.env.TBANK_SECRET_KEY!;
  const apiUrl = process.env.TBANK_API_URL!;

  const description = pointsToUse > 0
    ? `Подписка ${shopName} ${planLabel} (-${pointsToUse} баллов)`
    : `Подписка ${shopName} ${planLabel}`;

  const signable: Record<string, unknown> = {
    TerminalKey: terminalKey,
    Amount: amountKopecks,
    OrderId: orderId,
    Description: description,
    Recurrent: "Y",
    ...(successUrl ? { SuccessURL: successUrl } : {}),
    ...(failUrl ? { FailURL: failUrl } : {}),
  };

  const token = tbankToken(signable, secretKey);

  const payload = {
    ...signable,
    EMAIL: user.email,
    Token: token,
  };

  let rowResolved = false;

  try {
    const tbankRes = await fetch(`${apiUrl}/Init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const tbankData = await tbankRes.json() as Record<string, unknown>;

    if (!tbankData.Success || !tbankData.PaymentURL) {
      req.log.error({ tbankData }, "TBank Init failed");
      await db.update(paymentsTable).set({ status: "fail" }).where(eq(paymentsTable.id, paymentId));
      rowResolved = true;
      res.status(502).json({ error: "Ошибка инициализации платежа" });
      return;
    }

    await db
      .update(paymentsTable)
      .set({ tBankPaymentId: String(tbankData.PaymentId), paymentUrl: String(tbankData.PaymentURL) })
      .where(eq(paymentsTable.id, paymentId));
    rowResolved = true;

    res.json({ paymentUrl: tbankData.PaymentURL, orderId });
  } catch (err) {
    req.log.error({ err }, "TBank Init request failed");
    try {
      await db.update(paymentsTable).set({ status: "fail" }).where(eq(paymentsTable.id, paymentId));
      rowResolved = true;
    } catch (dbErr) {
      req.log.error({ dbErr, paymentId }, "Failed to mark payment as fail; finally block will retry");
    }
    if (!res.headersSent) {
      res.status(502).json({ error: "Ошибка соединения с платёжным шлюзом" });
    }
  } finally {
    if (!rowResolved) {
      db.update(paymentsTable)
        .set({ status: "fail" })
        .where(eq(paymentsTable.id, paymentId))
        .catch((err: unknown) => {
          req.log.error({ err, paymentId }, "Finally: could not resolve ghost pending payment; stale cleanup will handle it");
        });
    }
  }
});

// GET /payments/points — balance + referral stats for current user
router.get("/payments/points", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;

  const [user] = await db
    .select({ pointsBalance: usersTable.pointsBalance })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(usersTable)
    .where(eq(usersTable.referredBy, userId));

  const [earnedRow] = await db
    .select({ total: sql<number>`coalesce(sum(${pointsTransactionsTable.amount}), 0)::int` })
    .from(pointsTransactionsTable)
    .where(
      and(
        eq(pointsTransactionsTable.userId, userId),
        eq(pointsTransactionsTable.type, "earned"),
      ),
    );

  res.json({
    balance: user.pointsBalance,
    totalEarned: earnedRow?.total ?? 0,
    referralCount: countRow?.count ?? 0,
  });
});

// POST /payments/activate-with-points — full subscription activation using points only
router.post("/payments/activate-with-points", requireAuth, async (req, res) => {
  const parsed = z.object({ plan: z.enum(["monthly", "annual"]) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Некорректные данные" });
    return;
  }
  const { plan } = parsed.data;
  const userId = req.jwtUser!.userId;

  const priceStr = await getSetting("subscription_price_rub");
  const subscriptionDaysStr = await getSetting("subscription_days");
  const monthlyRub = Math.round(parseFloat(priceStr));
  const planCost = plan === "annual" ? monthlyRub * 10 : monthlyRub;
  const monthlyDays = parseInt(subscriptionDaysStr, 10) || 30;
  const days = plan === "annual" ? 365 : monthlyDays;

  const [user] = await db
    .select({ id: usersTable.id, pointsBalance: usersTable.pointsBalance, referredBy: usersTable.referredBy, subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  if (user.pointsBalance < planCost) {
    res.status(400).json({ error: "Недостаточно баллов для оплаты подписки" });
    return;
  }

  // Calculate new expiry: extend from current expiry if active, otherwise from now
  const baseDate = user.subscriptionExpiresAt && user.subscriptionExpiresAt > new Date()
    ? new Date(user.subscriptionExpiresAt)
    : new Date();
  const expiresAt = new Date(baseDate);
  expiresAt.setDate(expiresAt.getDate() + days);

  await db.transaction(async (tx) => {
    await tx
      .update(usersTable)
      .set({
        pointsBalance: sql`GREATEST(0, ${usersTable.pointsBalance} - ${planCost})`,
        subscriptionStatus: "active",
        subscriptionExpiresAt: expiresAt,
        subscriptionPlan: plan,
        autoRenew: true,
      })
      .where(eq(usersTable.id, userId));

    await tx.insert(pointsTransactionsTable).values({
      userId,
      amount: planCost,
      type: "spent",
      description: `Оплата подписки баллами (${plan === "annual" ? "на год" : "на месяц"})`,
    });

    // Credit referrer 20% of plan cost
    if (user.referredBy) {
      const reward = Math.floor(planCost * 0.20);
      if (reward > 0) {
        await tx
          .update(usersTable)
          .set({ pointsBalance: sql`${usersTable.pointsBalance} + ${reward}` })
          .where(eq(usersTable.id, user.referredBy));

        await tx.insert(pointsTransactionsTable).values({
          userId: user.referredBy,
          amount: reward,
          type: "earned",
          description: `Реферальный бонус 20% за оплату подписки баллами`,
        });
      }
    }
  });

  res.json({ success: true, expiresAt });
});

const callbackBodySchema = z.object({
  TerminalKey: z.string(),
  OrderId: z.string(),
  Success: z.boolean(),
  Status: z.string(),
  PaymentId: z.union([z.string(), z.number()]),
  Token: z.string().optional(),
}).passthrough();

router.post("/payments/callback", async (req, res) => {
  if (!tbankConfigured()) {
    res.status(503).json({ error: "Эквайринг не настроен. Пожалуйста, добавьте TBANK_TERMINAL_KEY, TBANK_SECRET_KEY и TBANK_API_URL." });
    return;
  }

  const parsed = callbackBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Некорректный запрос" });
    return;
  }

  const data = parsed.data;

  const valid = verifyTBankSignature(req.body as Record<string, unknown>, process.env.TBANK_SECRET_KEY!);
  if (!valid) {
    req.log.warn({ orderId: data.OrderId }, "TBank callback signature mismatch");
    res.status(400).json({ error: "Неверная подпись" });
    return;
  }

  const [payment] = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.orderId, data.OrderId))
    .limit(1);

  if (!payment) {
    req.log.warn({ orderId: data.OrderId }, "Payment not found for callback");
    res.status(404).json({ error: "Платёж не найден" });
    return;
  }

  const tbankStatus = data.Status.toUpperCase();
  let newStatus: "pending" | "success" | "fail" | "refunded" = "pending";
  let isFullRefund = false;

  if (tbankStatus === "CONFIRMED" || tbankStatus === "AUTHORIZED") {
    newStatus = "success";
  } else if (tbankStatus === "REJECTED" || tbankStatus === "CANCELED" || tbankStatus === "DEADLINE_EXPIRED") {
    newStatus = "fail";
  } else if (tbankStatus === "REFUNDED" || tbankStatus === "REVERSED") {
    newStatus = "refunded";
    isFullRefund = true;
  } else if (tbankStatus === "PARTIAL_REFUNDED") {
    newStatus = "refunded";
  }

  if (newStatus === "success" && payment.status === "refunded") {
    req.log.warn(
      { orderId: data.OrderId, existingStatus: payment.status },
      "CONFIRMED/AUTHORIZED callback ignored — payment already refunded",
    );
    res.json({ ok: true });
    return;
  }

  await db
    .update(paymentsTable)
    .set({
      status: newStatus,
      tBankPaymentId: String(data.PaymentId),
    })
    .where(eq(paymentsTable.orderId, data.OrderId));

  if (newStatus === "success") {
    const [newerRefund] = await db
      .select({ id: paymentsTable.id, createdAt: paymentsTable.createdAt })
      .from(paymentsTable)
      .where(
        and(
          eq(paymentsTable.userId, payment.userId),
          eq(paymentsTable.status, "refunded"),
          gt(paymentsTable.createdAt, payment.createdAt),
        ),
      )
      .orderBy(desc(paymentsTable.createdAt))
      .limit(1);

    if (newerRefund) {
      const [newerSuccessAfterRefund] = await db
        .select({ id: paymentsTable.id })
        .from(paymentsTable)
        .where(
          and(
            eq(paymentsTable.userId, payment.userId),
            eq(paymentsTable.status, "success"),
            gt(paymentsTable.createdAt, newerRefund.createdAt),
          ),
        )
        .limit(1);

      if (!newerSuccessAfterRefund) {
        req.log.warn(
          { orderId: data.OrderId, newerRefundId: newerRefund.id },
          "CONFIRMED/AUTHORIZED callback ignored — newer refund already downgraded the subscription",
        );
        res.json({ ok: true });
        return;
      }
    }

    const subscriptionDaysStr = await getSetting("subscription_days");
    const monthlyDays = parseInt(subscriptionDaysStr, 10) || 30;
    const days = payment.plan === "annual" ? 365 : monthlyDays;

    // Fetch payer to get referredBy and current subscription expiry
    const [payerUser] = await db
      .select({ referredBy: usersTable.referredBy, subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
      .from(usersTable)
      .where(eq(usersTable.id, payment.userId))
      .limit(1);

    const baseDate = payerUser?.subscriptionExpiresAt && payerUser.subscriptionExpiresAt > new Date()
      ? new Date(payerUser.subscriptionExpiresAt)
      : new Date();
    const expiresAt = new Date(baseDate);
    expiresAt.setDate(expiresAt.getDate() + days);

    const updateFields: Partial<typeof usersTable.$inferInsert> = {
      subscriptionStatus: "active",
      subscriptionExpiresAt: expiresAt,
      subscriptionPlan: payment.plan ?? "monthly",
      autoRenew: true,
    };

    if (data.RebillId != null) {
      updateFields.rebillKey = String(data.RebillId);
    }

    await db
      .update(usersTable)
      .set(updateFields)
      .where(eq(usersTable.id, payment.userId));

    // Deduct pre-applied points if any
    if (payment.pointsUsed > 0) {
      await db
        .update(usersTable)
        .set({ pointsBalance: sql`GREATEST(0, ${usersTable.pointsBalance} - ${payment.pointsUsed})` })
        .where(eq(usersTable.id, payment.userId));

      await db.insert(pointsTransactionsTable).values({
        userId: payment.userId,
        amount: payment.pointsUsed,
        type: "spent",
        description: `Частичная оплата подписки баллами`,
        relatedPaymentId: payment.id,
      });
    }

    // Credit referrer 20% of the T-Bank payment amount
    if (payerUser?.referredBy) {
      const reward = Math.floor((payment.amount / 100) * 0.20);
      if (reward > 0) {
        await db
          .update(usersTable)
          .set({ pointsBalance: sql`${usersTable.pointsBalance} + ${reward}` })
          .where(eq(usersTable.id, payerUser.referredBy));

        await db.insert(pointsTransactionsTable).values({
          userId: payerUser.referredBy,
          amount: reward,
          type: "earned",
          description: `Реферальный бонус 20% за платёж`,
          relatedPaymentId: payment.id,
        });
      }
    }

    res.json({ ok: true });
    return;
  }

  if (isFullRefund) {
    res.json({ ok: true });

    const downgradeDelayMs = process.env.REFUND_DOWNGRADE_DELAY_MS !== undefined
      ? parseInt(process.env.REFUND_DOWNGRADE_DELAY_MS, 10)
      : 5_000;

    setTimeout(
      async () => {
        try {
          const [newerSuccess] = await db
            .select({ id: paymentsTable.id })
            .from(paymentsTable)
            .where(
              and(
                eq(paymentsTable.userId, payment.userId),
                eq(paymentsTable.status, "success"),
                gt(paymentsTable.createdAt, payment.createdAt),
              ),
            )
            .limit(1);

          if (!newerSuccess) {
            await db
              .update(usersTable)
              .set({
                subscriptionStatus: "free",
                subscriptionExpiresAt: null,
              })
              .where(eq(usersTable.id, payment.userId));
          }
        } catch (err) {
          req.log.error({ err, orderId: data.OrderId }, "Deferred refund downgrade failed");
        }
      },
      downgradeDelayMs,
    );
    return;
  }

  res.json({ ok: true });
});

export default router;
