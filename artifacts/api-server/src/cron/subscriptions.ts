import crypto from "crypto";
import { and, eq, gte, isNotNull, lt, lte, or } from "drizzle-orm";
import { db } from "@workspace/db";
import { paymentsTable, usersTable } from "@workspace/db/schema";
import { logger } from "../lib/logger.js";
import { tbankConfigured, tbankToken } from "../lib/tbank.js";
import { getSetting } from "../lib/settings.js";

const RENEWAL_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEDUP_WINDOW_MS = 25 * 60 * 60 * 1000;
const CRON_INTERVAL_MS = 60 * 60 * 1000;
const STALE_PAYMENT_WINDOW_MS = 30 * 60 * 1000;
const STALE_PAYMENT_INTERVAL_MS = 10 * 60 * 1000;

function generateOrderId(): string {
  return `auto_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
}

/**
 * Mark subscriptions as expired when subscriptionExpiresAt has passed.
 * Runs regardless of autoRenew — if autoRenew was true but the charge failed,
 * chargeAutoRenewals will have already logged the failure and left the status
 * as "active". This job is the final safety net.
 */
export async function expireSubscriptions(): Promise<void> {
  try {
    const now = new Date();
    const expired = await db
      .update(usersTable)
      .set({ subscriptionStatus: "expired" })
      .where(
        and(
          eq(usersTable.subscriptionStatus, "active"),
          lt(usersTable.subscriptionExpiresAt, now),
        ),
      )
      .returning({ id: usersTable.id });

    if (expired.length > 0) {
      logger.info({ count: expired.length }, "Cron: subscriptions expired");
    }
  } catch (err) {
    logger.error({ err }, "Cron: expireSubscriptions failed");
  }
}

/**
 * Automatically charge users whose subscription expires within the next 24 hours
 * and have autoRenew = true with a saved rebillKey.
 *
 * Flow:
 * 1. Find candidates
 * 2. Dedup: skip if a recent success/pending payment already exists
 * 3. Call T-Bank /Init to get a PaymentId (server-side, no redirect)
 * 4. Call T-Bank /Charge with RebillId — synchronous, returns final status
 * 5. On CONFIRMED: extend subscription by configured days
 * 6. On failure: mark payment as fail and log; expireSubscriptions will clean up later
 */
export async function chargeAutoRenewals(): Promise<void> {
  if (!tbankConfigured()) {
    logger.warn("Cron: T-Bank not configured — skipping auto-renewals");
    return;
  }

  const now = new Date();
  const renewalWindowEnd = new Date(now.getTime() + RENEWAL_WINDOW_MS);

  let candidates: Array<{
    id: string;
    email: string;
    rebillKey: string | null;
    subscriptionExpiresAt: Date | null;
    subscriptionPlan: "monthly" | "annual" | null;
  }>;

  try {
    candidates = await db
      .select({
        id: usersTable.id,
        email: usersTable.email,
        rebillKey: usersTable.rebillKey,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        subscriptionPlan: usersTable.subscriptionPlan,
      })
      .from(usersTable)
      .where(
        and(
          eq(usersTable.subscriptionStatus, "active"),
          eq(usersTable.autoRenew, true),
          isNotNull(usersTable.rebillKey),
          lte(usersTable.subscriptionExpiresAt, renewalWindowEnd),
        ),
      );
  } catch (err) {
    logger.error({ err }, "Cron: failed to query renewal candidates");
    return;
  }

  if (candidates.length === 0) return;

  logger.info({ count: candidates.length }, "Cron: auto-renewal candidates found");

  for (const user of candidates) {
    await chargeUser(user);
  }
}

async function chargeUser(user: {
  id: string;
  email: string;
  rebillKey: string | null;
  subscriptionExpiresAt: Date | null;
  subscriptionPlan: "monthly" | "annual" | null;
}): Promise<void> {
  if (!user.rebillKey || !user.subscriptionExpiresAt) return;

  const dedupFrom = new Date(user.subscriptionExpiresAt.getTime() - DEDUP_WINDOW_MS);

  try {
    const [recentPayment] = await db
      .select({ id: paymentsTable.id, status: paymentsTable.status })
      .from(paymentsTable)
      .where(
        and(
          eq(paymentsTable.userId, user.id),
          or(
            eq(paymentsTable.status, "success"),
            eq(paymentsTable.status, "pending"),
          ),
          gte(paymentsTable.createdAt, dedupFrom),
        ),
      )
      .limit(1);

    if (recentPayment) {
      logger.info(
        { userId: user.id, existingPaymentId: recentPayment.id, status: recentPayment.status },
        "Cron: skipping auto-renewal — recent payment already exists",
      );
      return;
    }
  } catch (err) {
    logger.error({ err, userId: user.id }, "Cron: dedup check failed, skipping user");
    return;
  }

  const terminalKey = process.env.TBANK_TERMINAL_KEY!;
  const secretKey = process.env.TBANK_SECRET_KEY!;
  const apiUrl = process.env.TBANK_API_URL!;

  let priceStr: string;
  let subscriptionDaysStr: string;
  let shopName: string;

  try {
    [priceStr, subscriptionDaysStr, shopName] = await Promise.all([
      getSetting("subscription_price_rub"),
      getSetting("subscription_days"),
      getSetting("shop_name"),
    ]);
  } catch (err) {
    logger.error({ err, userId: user.id }, "Cron: failed to load settings, skipping user");
    return;
  }

  const plan = user.subscriptionPlan ?? "monthly";
  const monthlyKopecks = Math.round(parseFloat(priceStr) * 100);
  const amountKopecks = plan === "annual" ? monthlyKopecks * 10 : monthlyKopecks;
  const monthlyDays = Math.min(parseInt(subscriptionDaysStr, 10) || 30, 3650);
  const days = plan === "annual" ? monthlyDays * 16 : monthlyDays;
  const orderId = generateOrderId();

  let paymentRowId: string;

  try {
    const [row] = await db
      .insert(paymentsTable)
      .values({ userId: user.id, orderId, amount: amountKopecks, currency: "RUB", status: "pending", plan })
      .returning({ id: paymentsTable.id });
    paymentRowId = row.id;
  } catch (err) {
    logger.error({ err, userId: user.id }, "Cron: failed to insert payment row, skipping user");
    return;
  }

  let tBankPaymentId: string;

  try {
    const initParams: Record<string, unknown> = {
      TerminalKey: terminalKey,
      Amount: amountKopecks,
      OrderId: orderId,
      Description: `Подписка ${shopName} (автопродление)`,
      CustomerKey: user.id,
      DATA: { OperationInitiatorType: "R" },
    };
    const initToken = tbankToken(initParams, secretKey);
    const initRes = await fetch(`${apiUrl}/Init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...initParams, EMAIL: user.email, Token: initToken }),
    });
    const initData = await initRes.json() as Record<string, unknown>;

    if (!initData.Success || !initData.PaymentId) {
      logger.error({ userId: user.id, initData }, "Cron: T-Bank Init failed for auto-renewal");
      await db.update(paymentsTable).set({ status: "fail" }).where(eq(paymentsTable.id, paymentRowId));
      return;
    }

    tBankPaymentId = String(initData.PaymentId);
    await db
      .update(paymentsTable)
      .set({ tBankPaymentId })
      .where(eq(paymentsTable.id, paymentRowId));
  } catch (err) {
    logger.error({ err, userId: user.id }, "Cron: T-Bank Init request failed for auto-renewal");
    await db.update(paymentsTable).set({ status: "fail" }).where(eq(paymentsTable.id, paymentRowId)).catch(() => {});
    return;
  }

  try {
    const chargeParams: Record<string, unknown> = {
      TerminalKey: terminalKey,
      PaymentId: tBankPaymentId,
      RebillId: user.rebillKey,
    };
    const chargeToken = tbankToken(chargeParams, secretKey);
    const chargeRes = await fetch(`${apiUrl}/Charge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...chargeParams, Token: chargeToken }),
    });
    const chargeData = await chargeRes.json() as Record<string, unknown>;
    const status = typeof chargeData.Status === "string" ? chargeData.Status.toUpperCase() : "";

    if (chargeData.Success && (status === "CONFIRMED" || status === "AUTHORIZED")) {
      const now = new Date();
      const expiresAt = new Date(now);
      expiresAt.setDate(expiresAt.getDate() + days);

      await db
        .update(paymentsTable)
        .set({ status: "success" })
        .where(eq(paymentsTable.id, paymentRowId));

      await db
        .update(usersTable)
        .set({
          subscriptionStatus: "active",
          subscriptionExpiresAt: expiresAt,
        })
        .where(eq(usersTable.id, user.id));

      logger.info(
        { userId: user.id, orderId, expiresAt },
        "Cron: auto-renewal charged successfully",
      );
    } else {
      logger.warn(
        { userId: user.id, orderId, chargeData },
        "Cron: T-Bank Charge rejected for auto-renewal",
      );
      await db
        .update(paymentsTable)
        .set({ status: "fail" })
        .where(eq(paymentsTable.id, paymentRowId));
    }
  } catch (err) {
    logger.error({ err, userId: user.id, orderId }, "Cron: T-Bank Charge request failed");
    await db.update(paymentsTable).set({ status: "fail" }).where(eq(paymentsTable.id, paymentRowId)).catch(() => {});
  }
}

/**
 * Mark pending payments older than 30 minutes as failed.
 * These are payments where the user never completed the redirect flow
 * or where something went wrong before the webhook arrived.
 */
export async function cancelStalePendingPayments(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - STALE_PAYMENT_WINDOW_MS);
    const cancelled = await db
      .update(paymentsTable)
      .set({ status: "fail" })
      .where(
        and(
          eq(paymentsTable.status, "pending"),
          lt(paymentsTable.createdAt, cutoff),
        ),
      )
      .returning({ id: paymentsTable.id });

    if (cancelled.length > 0) {
      logger.info({ count: cancelled.length }, "Cron: stale pending payments cancelled");
    }
  } catch (err) {
    logger.error({ err }, "Cron: cancelStalePendingPayments failed");
  }
}

/**
 * Run both cron tasks immediately, then on an hourly interval.
 */
export function startSubscriptionCron(): void {
  async function tick() {
    await expireSubscriptions();
    chargeAutoRenewals()
  }

  tick().catch((err: unknown) => logger.error({ err }, "Cron: initial tick failed"));

  setInterval(() => {
    tick().catch((err: unknown) => logger.error({ err }, "Cron: tick failed"));
  }, CRON_INTERVAL_MS);

  cancelStalePendingPayments().catch((err: unknown) =>
    logger.error({ err }, "Cron: initial stale-payment sweep failed"),
  );

  setInterval(() => {
    cancelStalePendingPayments().catch((err: unknown) =>
      logger.error({ err }, "Cron: stale-payment sweep failed"),
    );
  }, STALE_PAYMENT_INTERVAL_MS);

  logger.info(
    { subscriptionIntervalMs: CRON_INTERVAL_MS, stalePaymentIntervalMs: STALE_PAYMENT_INTERVAL_MS },
    "Cron: subscription cron started",
  );
}
