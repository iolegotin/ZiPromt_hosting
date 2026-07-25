import { Router } from "express";
import crypto from "crypto";
import { db } from "@workspace/db";
import { paymentsTable, usersTable, promoCodesTable, promoCodeUsagesTable } from "@workspace/db/schema";
import { and, desc, eq, gt, gte, inArray, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";
import { getSetting } from "../lib/settings.js";
import { tbankConfigured, tbankToken, verifyTBankSignature, cancelTBankPayment, buildTBankReceipt } from "../lib/tbank.js";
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

  const userId = req.jwtUser!.userId;
  const [user] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      subscriptionStatus: usersTable.subscriptionStatus,
      subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      appliedPromoCode: usersTable.appliedPromoCode,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  // Resolve promo code price (monthly only) — clear applied code after resolving
  let appliedPromoCodeId: string | null = null;
  let promoDiscountPriceRub: number | null = null;

  if (plan === "monthly" && user.appliedPromoCode) {
    const [promoCode] = await db
      .select({ id: promoCodesTable.id, discountPriceRub: promoCodesTable.discountPriceRub, isActive: promoCodesTable.isActive, maxUses: promoCodesTable.maxUses, usesCount: promoCodesTable.usesCount })
      .from(promoCodesTable)
      .where(eq(promoCodesTable.id, user.appliedPromoCode))
      .limit(1);

    if (!promoCode) {
      // Stale reference — clear it and return an error so the user isn't silently charged full price
      await db.update(usersTable).set({ appliedPromoCode: null }).where(eq(usersTable.id, userId));
      res.status(422).json({ error: "Промо-код не найден. Попробуйте применить его заново." });
      return;
    }

    if (!promoCode.isActive) {
      // Code was deactivated after the user applied it — clear the stale reference
      await db.update(usersTable).set({ appliedPromoCode: null }).where(eq(usersTable.id, userId));
      res.status(422).json({ error: "Промо-код деактивирован. Пожалуйста, продолжите оплату без промо-кода или воспользуйтесь другим." });
      return;
    }

    if (promoCode.maxUses !== null && promoCode.usesCount >= promoCode.maxUses) {
      // Code was exhausted after the user applied it — clear the stale reference
      await db.update(usersTable).set({ appliedPromoCode: null }).where(eq(usersTable.id, userId));
      res.status(422).json({ error: "Промо-код исчерпан. Пожалуйста, продолжите оплату без промо-кода или воспользуйтесь другим." });
      return;
    }

    // Guard against re-use: check promo_code_usages (new records) and historical payments (pre-rollout)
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
      // User already used this code — clear the stale applied reference and reject
      await db.update(usersTable).set({ appliedPromoCode: null }).where(eq(usersTable.id, userId));
      res.status(422).json({ error: "Вы уже использовали этот промо-код. Пожалуйста, продолжите оплату без промо-кода или воспользуйтесь другим." });
      return;
    }

    appliedPromoCodeId = promoCode.id;
    promoDiscountPriceRub = promoCode.discountPriceRub;

    // Always clear the applied code from the user — it's a one-shot per payment
    await db.update(usersTable).set({ appliedPromoCode: null }).where(eq(usersTable.id, userId));
  }

  const priceStr = await getSetting("subscription_price_rub");
  const monthlyRub = promoDiscountPriceRub !== null ? promoDiscountPriceRub : parseFloat(priceStr);
  const monthlyKopecks = Math.round(monthlyRub * 100);
  const amountKopecks = plan === "annual" ? Math.round(parseFloat(priceStr) * 100) * 8 : monthlyKopecks;
  const shopName = await getSetting("shop_name");

  // Compute the predicted subscription end date so the frontend can show it immediately
  // after payment redirect, before the webhook arrives.
  // Mirror the same baseDate logic used in the callback handler: if the user has an active
  // trial (or any future expiry), extend from that date rather than from now.
  const subscriptionDaysStr = await getSetting("subscription_days");
  const monthlyDays = Math.min(parseInt(subscriptionDaysStr, 10) || 30, 3650);
  const planDays = plan === "annual" ? monthlyDays * 12 : monthlyDays;
  const baseDate =
    user.subscriptionExpiresAt && user.subscriptionExpiresAt > new Date()
      ? user.subscriptionExpiresAt
      : new Date();
  const predictedExpiresAt = new Date(baseDate);
  predictedExpiresAt.setDate(predictedExpiresAt.getDate() + planDays);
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

    // Always invalidate previously stored payment URLs: they may have been created without
    // SuccessURL/FailURL, so reusing them would break the post-payment redirect. Mark all
    // existing pending rows with a URL as failed and create a fresh T-Bank Init call.
    const withUrl = pendingRows.filter(r => r.paymentUrl != null);
    const tBankIdsToCancel: string[] = [];
    if (withUrl.length > 0) {
      await tx
        .update(paymentsTable)
        .set({ status: "fail" })
        .where(inArray(paymentsTable.id, withUrl.map(r => r.id)));
      // Collect T-Bank payment IDs so we can cancel them after the transaction commits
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
      .values({ userId, orderId, amount: amountKopecks, currency: "RUB", status: "pending", plan, appliedPromoCodeId })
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

  // Cancel invalidated T-Bank sessions after the transaction commits.
  // Fire-and-forget: errors are logged but do not block the new payment.
  _testHooks.lastCancelPromises = [];
  for (const tBankPaymentId of txResult.tBankIdsToCancel) {
    const p = cancelTBankPayment(tBankPaymentId, req.log).catch(() => {});
    _testHooks.lastCancelPromises.push(p);
  }

  // Test hook: pause here so tests can observe DB state after the transaction
  // commits but before the T-Bank fetch is dispatched. Always a no-op in production.
  if (_testHooks.preFetchHook) await _testHooks.preFetchHook();

  const { paymentId, orderId } = txResult;
  const terminalKey = process.env.TBANK_TERMINAL_KEY!;
  const secretKey = process.env.TBANK_SECRET_KEY!;
  const apiUrl = process.env.TBANK_API_URL!;

  const backendUrl = (process.env.BACKEND_URL ?? `https://${process.env.REPLIT_DOMAINS}`).replace(/\/$/, "");

  const signable: Record<string, unknown> = {
    TerminalKey: terminalKey,
    Amount: amountKopecks,
    OrderId: orderId,
    Description: `Подписка ${shopName} ${planLabel}`,
    NotificationURL: `${backendUrl}/api/payments/callback`,
    Recurrent: "Y",
    CustomerKey: user.id,
    ...(successUrl ? { SuccessURL: successUrl } : {}),
    ...(failUrl ? { FailURL: failUrl } : {}),
  };

  const token = tbankToken(signable, secretKey);

  const payload = {
    ...signable,
    Token: token,
    Receipt: buildTBankReceipt({
      email: user.email,
      amountKopecks,
      itemName: `Подписка ${shopName} ${planLabel}`,
    }),
  };

  // Track whether the payment row was resolved (success or fail) by normal code paths.
  // The finally block uses this as a safety net: if something throws between the INSERT
  // and the status UPDATE (e.g. the db.update inside catch itself throws), we make one
  // last best-effort attempt to mark the row fail so it doesn't block the user for the
  // full 2-minute stale in-flight window.
  let rowResolved = false;

  try {
    const tbankRes = await fetch(`${apiUrl.replace(/\/$/, "")}/Init`, {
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

    res.json({ paymentUrl: tbankData.PaymentURL, orderId, predictedExpiresAt: predictedExpiresAt.toISOString() });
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
    // Safety net for any path that left the row unresolved (e.g. db.update in catch threw).
    // Fire-and-forget: if this also fails, the 2-minute stale in-flight cleanup will recover.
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

  req.log.info({ rawBody: req.body }, "TBank callback raw body");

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
    req.log.warn({ orderId: data.OrderId, bodyKeys: Object.keys(req.body) }, "Payment not found for callback");
    res.status(404).json({ error: "Платёж не найден" });
    return;
  }

  req.log.info({ orderId: data.OrderId, status: data.Status, hasRebillId: data.RebillId != null, rebillId: data.RebillId }, "TBank callback received");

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

  if (newStatus === "success" && payment.status === "success") {
    req.log.info(
      { orderId: data.OrderId },
      "CONFIRMED/AUTHORIZED callback ignored — subscription already extended for this payment",
    );
    res.json({ ok: true });
    return;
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
    // Guard against a stale CONFIRMED for an older payment re-activating a subscription
    // that was already downgraded by a newer refund. Check whether a newer "refunded"
    // payment exists AND no even-newer "success" payment supersedes it.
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
    const monthlyDays = Math.min(parseInt(subscriptionDaysStr, 10) || 30, 3650);
    const days = payment.plan === "annual" ? monthlyDays * 12 : monthlyDays;

    // Fetch current subscription expiry to extend from it (not from now) on renewal
    const [currentUser] = await db
      .select({ subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
      .from(usersTable)
      .where(eq(usersTable.id, payment.userId))
      .limit(1);
    const baseDate =
      currentUser?.subscriptionExpiresAt && currentUser.subscriptionExpiresAt > new Date()
        ? currentUser.subscriptionExpiresAt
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

    // Increment promo code usage count and record per-user usage if one was applied
    if (payment.appliedPromoCodeId) {
      const [usedPromo] = await db
        .select({ code: promoCodesTable.code })
        .from(promoCodesTable)
        .where(eq(promoCodesTable.id, payment.appliedPromoCodeId))
        .limit(1);

      await db
        .update(promoCodesTable)
        .set({ usesCount: sql`${promoCodesTable.usesCount} + 1` })
        .where(eq(promoCodesTable.id, payment.appliedPromoCodeId));

      // Record that this user has used the code (ignore if already exists — idempotent)
      await db
        .insert(promoCodeUsagesTable)
        .values({ promoCodeId: payment.appliedPromoCodeId, userId: payment.userId })
        .onConflictDoNothing();

      // Persist the code string permanently on the user record for audit/display
      if (usedPromo) {
        await db
          .update(usersTable)
          .set({ usedPromoCode: usedPromo.code })
          .where(eq(usersTable.id, payment.userId));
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
                autoRenew: false,
                rebillKey: null,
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
