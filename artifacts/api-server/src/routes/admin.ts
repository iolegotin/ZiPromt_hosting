import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, paymentsTable, appSettingsTable, promoCodesTable } from "@workspace/db/schema";
import { eq, ilike, or, desc, count, sql, and, inArray } from "drizzle-orm";
import { requireAdmin } from "../middlewares/jwtMiddleware.js";
import { getSettings, setSetting } from "../lib/settings.js";
import { tbankToken, buildTBankReceipt } from "../lib/tbank.js";
import { sendBroadcastEmail } from "../lib/email.js";
import { z } from "zod/v4";
import { getCacheStats, getLastOptimizeStatus } from "./optimize.js";

const router = Router();

router.use(requireAdmin);

// ── Cache stats ───────────────────────────────────────────────────────────

router.get("/admin/cache-stats", (_req, res) => {
  res.json(getCacheStats());
});

// ── Stats ─────────────────────────────────────────────────────────────────

router.get("/admin/stats", async (req, res) => {
  const [{ total }] = await db
    .select({ total: count() })
    .from(usersTable);

  const [{ activeCount }] = await db
    .select({ activeCount: count() })
    .from(usersTable)
    .where(eq(usersTable.subscriptionStatus, "active"));

  const [{ todayCount }] = await db
    .select({ todayCount: count() })
    .from(usersTable)
    .where(sql`${usersTable.createdAt} >= NOW() - INTERVAL '24 hours'`);

  res.json({ total, activeCount, todayCount });
});

// ── Users list ────────────────────────────────────────────────────────────

router.get("/admin/users", async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const search = String(req.query.search || "").trim();
  const offset = (page - 1) * limit;

  const where = search
    ? or(
        ilike(usersTable.email, `%${search}%`),
        ilike(usersTable.firstName, `%${search}%`),
      )
    : undefined;

  const lastPaymentSubq = db
    .selectDistinctOn([paymentsTable.userId], {
      userId: paymentsTable.userId,
      amount: paymentsTable.amount,
      createdAt: paymentsTable.createdAt,
    })
    .from(paymentsTable)
    .where(eq(paymentsTable.status, "success"))
    .orderBy(paymentsTable.userId, desc(paymentsTable.createdAt))
    .as("last_payment");

  const [users, [{ total }], revenueRows] = await Promise.all([
    db
      .select({
        id: usersTable.id,
        email: usersTable.email,
        firstName: usersTable.firstName,
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        autoRenew: usersTable.autoRenew,
        isAdmin: usersTable.isAdmin,
        emailVerified: usersTable.emailVerified,
        createdAt: usersTable.createdAt,
        lastPaymentAmount: lastPaymentSubq.amount,
        lastPaymentDate: lastPaymentSubq.createdAt,
      })
      .from(usersTable)
      .leftJoin(lastPaymentSubq, eq(usersTable.id, lastPaymentSubq.userId))
      .where(where)
      .orderBy(desc(usersTable.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(usersTable).where(where),
    db
      .select({
        userId: paymentsTable.userId,
        totalRevenue: sql<number>`SUM(${paymentsTable.amount})`,
      })
      .from(paymentsTable)
      .where(eq(paymentsTable.status, "success"))
      .groupBy(paymentsTable.userId),
  ]);

  const revenueMap = new Map(revenueRows.map((r) => [r.userId, r.totalRevenue]));
  const usersWithRevenue = users.map((u) => ({
    ...u,
    totalRevenue: revenueMap.get(u.id) ?? 0,
  }));

  res.json({ users: usersWithRevenue, total, page, limit, pages: Math.ceil(Number(total) / limit) });
});

// ── User detail (with payments) ───────────────────────────────────────────

router.get("/admin/users/:userId", async (req, res) => {
  const { userId } = req.params;

  const [user] = await db.select({
    id: usersTable.id,
    email: usersTable.email,
    firstName: usersTable.firstName,
    lastName: usersTable.lastName,
    dailyTranslationsUsed: usersTable.dailyTranslationsUsed,
    dailyTranslationsResetAt: usersTable.dailyTranslationsResetAt,
    subscriptionStatus: usersTable.subscriptionStatus,
    subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
    subscriptionPlan: usersTable.subscriptionPlan,
    autoRenew: usersTable.autoRenew,
    rebillKey: usersTable.rebillKey,
    isAdmin: usersTable.isAdmin,
    emailVerified: usersTable.emailVerified,
    trialUsed: usersTable.trialUsed,
    usedPromoCode: usersTable.usedPromoCode,
    createdAt: usersTable.createdAt,
    updatedAt: usersTable.updatedAt,
  }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const payments = await db.select({
    id: paymentsTable.id,
    orderId: paymentsTable.orderId,
    amount: paymentsTable.amount,
    currency: paymentsTable.currency,
    status: paymentsTable.status,
    plan: paymentsTable.plan,
    tBankPaymentId: paymentsTable.tBankPaymentId,
    createdAt: paymentsTable.createdAt,
    promoCode: promoCodesTable.code,
  }).from(paymentsTable)
    .leftJoin(promoCodesTable, eq(paymentsTable.appliedPromoCodeId, promoCodesTable.id))
    .where(eq(paymentsTable.userId, userId))
    .orderBy(desc(paymentsTable.createdAt));

  res.json({ user, payments });
});

// ── Update user ───────────────────────────────────────────────────────────

const updateUserSchema = z.object({
  subscriptionStatus: z.enum(["free", "active", "expired"]).optional(),
  dailyTranslationsUsed: z.number().int().min(0).optional(),
  subscriptionExpiresAt: z.string().nullable().optional(),
  isAdmin: z.boolean().optional(),
  emailVerified: z.boolean().optional(),
});

router.patch("/admin/users/:id", async (req, res) => {
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ошибка валидации" });
    return;
  }

  const { subscriptionStatus, dailyTranslationsUsed, subscriptionExpiresAt, isAdmin, emailVerified } = parsed.data;

  const updates: Record<string, unknown> = {};
  if (subscriptionStatus !== undefined) updates.subscriptionStatus = subscriptionStatus;
  if (dailyTranslationsUsed !== undefined) updates.dailyTranslationsUsed = dailyTranslationsUsed;
  if (isAdmin !== undefined) updates.isAdmin = isAdmin;
  if (emailVerified !== undefined) updates.emailVerified = emailVerified;
  if (subscriptionExpiresAt !== undefined) {
    updates.subscriptionExpiresAt = subscriptionExpiresAt ? new Date(subscriptionExpiresAt) : null;
  }

  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "Нет данных для обновления" });
    return;
  }

  const [user] = await db
    .update(usersTable)
    .set(updates)
    .where(eq(usersTable.id, req.params.id))
    .returning({
      id: usersTable.id,
      email: usersTable.email,
      firstName: usersTable.firstName,
      subscriptionStatus: usersTable.subscriptionStatus,
      subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      autoRenew: usersTable.autoRenew,
      isAdmin: usersTable.isAdmin,
      emailVerified: usersTable.emailVerified,
      createdAt: usersTable.createdAt,
    });

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  res.json({ user });
});

// ── Delete user ───────────────────────────────────────────────────────────

router.delete("/admin/users/:id", async (req, res) => {
  if (req.jwtUser!.userId === req.params.id) {
    res.status(400).json({ error: "Нельзя удалить собственную учётную запись" });
    return;
  }

  const [user] = await db
    .select({ id: usersTable.id, email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.id, req.params.id))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  await db.delete(usersTable).where(eq(usersTable.id, req.params.id));

  req.log.info({ deletedUserId: req.params.id, email: user.email }, "admin deleted user");
  res.json({ success: true, deletedEmail: user.email });
});

// ── Payments list ─────────────────────────────────────────────────────────

router.get("/admin/payments", async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const statusFilter = req.query.status ? String(req.query.status) : null;
  const offset = (page - 1) * limit;

  const where = statusFilter
    ? eq(paymentsTable.status, statusFilter as "pending" | "success" | "fail" | "refunded")
    : undefined;

  const [payments, [{ total }]] = await Promise.all([
    db
      .select({
        id: paymentsTable.id,
        orderId: paymentsTable.orderId,
        amount: paymentsTable.amount,
        currency: paymentsTable.currency,
        status: paymentsTable.status,
        tBankPaymentId: paymentsTable.tBankPaymentId,
        createdAt: paymentsTable.createdAt,
        userId: paymentsTable.userId,
        userEmail: usersTable.email,
        subscriptionStatus: usersTable.subscriptionStatus,
      })
      .from(paymentsTable)
      .leftJoin(usersTable, eq(paymentsTable.userId, usersTable.id))
      .where(where)
      .orderBy(desc(paymentsTable.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(paymentsTable).where(where),
  ]);

  res.json({ payments, total, page, limit, pages: Math.ceil(Number(total) / limit) });
});

// ── Settings ──────────────────────────────────────────────────────────────

router.get("/admin/settings", async (_req, res) => {
  const settings = await getSettings();
  res.json({ settings });
});

const settingsUpdateSchema = z.object({
  subscription_price_rub: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  subscription_days: z.string().regex(/^\d+$/).optional(),
  shop_name: z.string().min(1).max(100).optional(),
  free_daily_limit: z.string().regex(/^\d+$/).optional(),
  ai_provider: z.enum(["deepseek", "qwen3"]).optional(),
});

router.patch("/admin/settings", async (req, res) => {
  const parsed = settingsUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ошибка валидации" });
    return;
  }

  for (const [key, value] of Object.entries(parsed.data)) {
    if (value !== undefined) {
      await setSetting(key, value);
    }
  }

  const settings = await getSettings();
  res.json({ settings });
});

// ── Promo codes ───────────────────────────────────────────────────────────

router.get("/admin/promo-codes", async (_req, res) => {
  const codes = await db
    .select()
    .from(promoCodesTable)
    .orderBy(desc(promoCodesTable.createdAt));
  res.json({ codes });
});

const createPromoSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("discount"),
    code: z.string().min(1).max(64).transform((s) => s.trim().toUpperCase()),
    discountPriceRub: z.number().int().min(1),
    maxUses: z.number().int().min(1).nullable().optional(),
  }),
  z.object({
    type: z.literal("grant"),
    code: z.string().min(1).max(64).transform((s) => s.trim().toUpperCase()),
    // -1 = 1 week, 0 = permanent, 1 = 1 month, 3 = 3 months
    grantMonths: z.number().int().min(-1),
    maxUses: z.number().int().min(1).nullable().optional(),
  }),
]);

router.post("/admin/promo-codes", async (req, res) => {
  const parsed = createPromoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ошибка валидации" });
    return;
  }

  const data = parsed.data;
  const values =
    data.type === "discount"
      ? { code: data.code, discountPriceRub: data.discountPriceRub, grantMonths: null, maxUses: data.maxUses ?? null }
      : { code: data.code, discountPriceRub: null, grantMonths: data.grantMonths, maxUses: data.maxUses ?? null };

  try {
    const [promo] = await db
      .insert(promoCodesTable)
      .values(values)
      .returning();
    res.json({ promo });
  } catch (err: unknown) {
    const isUnique =
      typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === "23505";
    if (isUnique) {
      res.status(409).json({ error: "Промо-код с таким именем уже существует" });
    } else {
      throw err;
    }
  }
});

router.delete("/admin/promo-codes/:id", async (req, res) => {
  const { id } = req.params;
  const deleted = await db
    .delete(promoCodesTable)
    .where(eq(promoCodesTable.id, id))
    .returning({ id: promoCodesTable.id });

  if (!deleted.length) {
    res.status(404).json({ error: "Промо-код не найден" });
    return;
  }

  res.json({ success: true });
});

router.patch("/admin/promo-codes/:id", async (req, res) => {
  const { id } = req.params;
  const { isActive } = req.body as { isActive?: boolean };

  if (typeof isActive !== "boolean") {
    res.status(400).json({ error: "isActive обязателен (boolean)" });
    return;
  }

  const [promo] = await db
    .update(promoCodesTable)
    .set({ isActive })
    .where(eq(promoCodesTable.id, id))
    .returning();

  if (!promo) {
    res.status(404).json({ error: "Промо-код не найден" });
    return;
  }

  res.json({ promo });
});

router.get("/admin/settings/tbank-status", (_req, res) => {
  res.json({
    TBANK_TERMINAL_KEY: !!process.env.TBANK_TERMINAL_KEY,
    TBANK_SECRET_KEY: !!process.env.TBANK_SECRET_KEY,
    TBANK_API_URL: !!process.env.TBANK_API_URL,
  });
});

// ── Optimize status ───────────────────────────────────────────────────────

router.get("/admin/optimize-status", async (_req, res) => {
  const settings = await getSettings();
  const last = getLastOptimizeStatus();
  const configured = (settings.ai_provider as string | undefined) ?? "deepseek";
  res.json({
    configured,
    lastUsed: last?.provider ?? null,
    lastUsedAt: last?.at ?? null,
    isFallback: last != null ? last.provider !== configured : null,
  });
});

// ── T-Bank certification helpers ───────────────────────────────────────────

/**
 * Step 1: Create Init with Recurrent=Y and return PaymentURL.
 * Pay with the test card on that URL to get a fresh RebillId stored in DB.
 */
router.post("/admin/tbank-cert-init", async (req, res) => {
  const terminalKey = process.env.TBANK_TERMINAL_KEY;
  const secretKey   = process.env.TBANK_SECRET_KEY;
  const apiUrl      = (process.env.TBANK_API_URL ?? "").replace(/\/$/, "");
  const backendUrl  = process.env.BACKEND_URL ?? "https://www.zipromt.ru";

  if (!terminalKey || !secretKey || !apiUrl) {
    res.status(500).json({ error: "T-Bank не настроен" });
    return;
  }

  const userId: string = req.body.userId ?? "";
  if (!userId) {
    res.status(400).json({ error: "userId обязателен" });
    return;
  }

  const [user] = await db
    .select({ id: usersTable.id, email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const orderId = `cert5-${Date.now()}`;
  const amount  = 100;

  const [paymentRow] = await db
    .insert(paymentsTable)
    .values({ userId, orderId, amount, currency: "RUB", status: "pending", plan: "monthly" })
    .returning({ id: paymentsTable.id });

  const initParams: Record<string, unknown> = {
    TerminalKey: terminalKey,
    Amount: amount,
    OrderId: orderId,
    Description: "Тест сертификации T-Bank #5",
    Recurrent: "Y",
    CustomerKey: user.id,
    NotificationURL: `${backendUrl}/api/payments/callback`,
  };
  const token = tbankToken(initParams, secretKey);

  const initRes = await fetch(`${apiUrl}/Init`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...initParams,
      Token: token,
      Receipt: buildTBankReceipt({
        email: user.email,
        amountKopecks: amount,
        itemName: "Тест сертификации T-Bank #5",
      }),
    }),
  });
  const initData = await initRes.json() as Record<string, unknown>;

  if (!initData.Success || !initData.PaymentId) {
    res.status(502).json({ error: "Init не удался", initData });
    return;
  }

  await db
    .update(paymentsTable)
    .set({ tBankPaymentId: String(initData.PaymentId) })
    .where(eq(paymentsTable.id, paymentRow.id));

  req.log.info({ orderId, paymentId: initData.PaymentId }, "admin: cert Init created");
  res.json({
    orderId,
    paymentId: initData.PaymentId,
    paymentUrl: initData.PaymentURL,
    instruction: "Откройте paymentUrl, введите тестовую карту и оплатите. Сервер получит RebillId в нотификации.",
  });
});

/**
 * Step 2: Init (NEW payment) + Charge with the stored RebillId.
 * Call this after the card has been saved (rebillKey is in DB).
 */
router.post("/admin/tbank-cert-charge", async (req, res) => {
  const terminalKey = process.env.TBANK_TERMINAL_KEY;
  const secretKey   = process.env.TBANK_SECRET_KEY;
  const apiUrl      = (process.env.TBANK_API_URL ?? "").replace(/\/$/, "");

  if (!terminalKey || !secretKey || !apiUrl) {
    res.status(500).json({ error: "T-Bank не настроен" });
    return;
  }

  const userId: string = req.body.userId ?? "";
  if (!userId) {
    res.status(400).json({ error: "userId обязателен" });
    return;
  }

  const [user] = await db
    .select({ id: usersTable.id, email: usersTable.email, rebillKey: usersTable.rebillKey })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) { res.status(404).json({ error: "Пользователь не найден" }); return; }
  if (!user.rebillKey) { res.status(400).json({ error: "RebillId не найден у пользователя" }); return; }

  const orderId = `cert6-${Date.now()}`;
  const amount  = 100;

  const [paymentRow] = await db
    .insert(paymentsTable)
    .values({ userId, orderId, amount, currency: "RUB", status: "pending", plan: "monthly" })
    .returning({ id: paymentsTable.id });

  const initParams: Record<string, unknown> = {
    TerminalKey: terminalKey,
    Amount: amount,
    OrderId: orderId,
    Description: "Тест сертификации T-Bank #6",
    CustomerKey: user.id,
    DATA: { OperationInitiatorType: "R" },
  };
  const initToken = tbankToken(initParams, secretKey);
  const initBody = JSON.stringify({
    ...initParams,
    Token: initToken,
    Receipt: buildTBankReceipt({
      email: user.email,
      amountKopecks: amount,
      itemName: "Тест сертификации T-Bank #6",
    }),
  });
  const initUrl = `${apiUrl}/Init`;
  const initHeaders = { "Content-Type": "application/json" };
  req.log.info({ initUrl, initHeaders, initBody }, "admin: cert #6 Init request");

  const initRes = await fetch(initUrl, {
    method: "POST",
    headers: initHeaders,
    body: initBody,
  });
  const initData = await initRes.json() as Record<string, unknown>;
  req.log.info({ initStatus: initRes.status, initData }, "admin: cert #6 Init response");

  if (!initData.Success || !initData.PaymentId) {
    await db.update(paymentsTable).set({ status: "fail" }).where(eq(paymentsTable.id, paymentRow.id));
    res.status(502).json({ error: "Init не удался", initData, requestBody: initBody });
    return;
  }

  const tBankPaymentId = String(initData.PaymentId);
  await db.update(paymentsTable).set({ tBankPaymentId }).where(eq(paymentsTable.id, paymentRow.id));

  const chargeParams: Record<string, unknown> = {
    TerminalKey: terminalKey,
    PaymentId: tBankPaymentId,
    RebillId: user.rebillKey,
  };
  const chargeToken = tbankToken(chargeParams, secretKey);
  const chargeBody = JSON.stringify({ ...chargeParams, Token: chargeToken });
  const chargeUrl = `${apiUrl}/Charge`;
  const chargeHeaders = { "Content-Type": "application/json" };
  req.log.info({ chargeUrl, chargeHeaders, chargeBody }, "admin: cert #6 Charge request");

  const chargeRes = await fetch(chargeUrl, {
    method: "POST",
    headers: chargeHeaders,
    body: chargeBody,
  });
  const chargeData = await chargeRes.json() as Record<string, unknown>;
  req.log.info({ chargeStatus: chargeRes.status, chargeData }, "admin: cert #6 Charge response");

  const chargeOk = chargeData.Success === true;
  await db
    .update(paymentsTable)
    .set({ status: chargeOk ? "success" : "fail" })
    .where(eq(paymentsTable.id, paymentRow.id));

  req.log.info({ orderId, tBankPaymentId, rebillId: user.rebillKey, chargeOk }, "admin: cert Charge done");
  res.json({
    initData,
    tBankPaymentId,
    rebillId: user.rebillKey,
    chargeData,
    fullRequest: {
      init: {
        url: initUrl,
        headers: initHeaders,
        body: JSON.parse(initBody),
      },
      charge: {
        url: chargeUrl,
        headers: chargeHeaders,
        body: JSON.parse(chargeBody),
      },
    },
    note: chargeData.Success === false && chargeData.ErrorCode === "3"
      ? "T-Bank DEMO: ErrorCode 3 'карта не найдена' — это ожидаемое ограничение DEMO-режима, где нет реальных данных карты. Charge работает только в продакшене."
      : undefined,
  });
});

// ── Broadcast emails ──────────────────────────────────────────────────────

const BROADCAST_MAX = 200; // hard cap per send

/** Build a WHERE clause from broadcast filter params */
function buildBroadcastWhere(
  status: string,
  emailVerified: string,
  search: string,
) {
  const conditions: ReturnType<typeof eq>[] = [];

  if (status && status !== "all") {
    conditions.push(eq(usersTable.subscriptionStatus, status as any));
  }
  if (emailVerified === "true") {
    conditions.push(eq(usersTable.emailVerified, true));
  } else if (emailVerified === "false") {
    conditions.push(eq(usersTable.emailVerified, false));
  }
  if (search) {
    conditions.push(
      or(
        ilike(usersTable.email, `%${search}%`),
        ilike(usersTable.firstName, `%${search}%`),
      ) as any,
    );
  }
  return conditions.length > 0 ? and(...(conditions as [any, ...any[]])) : undefined;
}

/**
 * GET /admin/broadcast/preview
 * Query params: status, emailVerified, search, specificEmails (comma-separated)
 * Returns the recipient list (up to BROADCAST_MAX) and total count.
 */
router.get("/admin/broadcast/preview", async (req, res) => {
  const status        = String(req.query.status        ?? "").trim();
  const emailVerified = String(req.query.emailVerified ?? "").trim();
  const search        = String(req.query.search        ?? "").trim();
  const specificRaw   = String(req.query.specificEmails ?? "").trim();

  let rows: { id: string; email: string; firstName: string | null; subscriptionStatus: string }[];

  if (specificRaw) {
    const emails = specificRaw.split(",").map((e) => e.trim()).filter(Boolean);
    rows = await db
      .select({
        id: usersTable.id,
        email: usersTable.email,
        firstName: usersTable.firstName,
        subscriptionStatus: usersTable.subscriptionStatus,
      })
      .from(usersTable)
      .where(inArray(usersTable.email, emails))
      .limit(BROADCAST_MAX);
  } else {
    const where = buildBroadcastWhere(status, emailVerified, search);
    rows = await db
      .select({
        id: usersTable.id,
        email: usersTable.email,
        firstName: usersTable.firstName,
        subscriptionStatus: usersTable.subscriptionStatus,
      })
      .from(usersTable)
      .where(where)
      .orderBy(desc(usersTable.createdAt))
      .limit(BROADCAST_MAX);
  }

  res.json({ count: rows.length, recipients: rows, capped: rows.length === BROADCAST_MAX });
});

/**
 * POST /admin/broadcast/send
 * Body: { status?, emailVerified?, search?, specificEmails?: string[], subject, body }
 * Sends to all matching recipients, returns { sent, failed, errors }.
 */
router.post("/admin/broadcast/send", async (req, res) => {
  const {
    status        = "",
    emailVerified = "",
    search        = "",
    specificEmails,
    subject,
    body,
  } = req.body as {
    status?: string;
    emailVerified?: string;
    search?: string;
    specificEmails?: string[];
    subject: string;
    body: string;
  };

  if (!subject?.trim() || !body?.trim()) {
    res.status(400).json({ error: "subject и body обязательны" });
    return;
  }

  let rows: { id: string; email: string; firstName: string | null }[];

  if (Array.isArray(specificEmails) && specificEmails.length > 0) {
    const emails = specificEmails.map((e) => e.trim()).filter(Boolean);
    rows = await db
      .select({ id: usersTable.id, email: usersTable.email, firstName: usersTable.firstName })
      .from(usersTable)
      .where(inArray(usersTable.email, emails))
      .limit(BROADCAST_MAX);
  } else {
    const where = buildBroadcastWhere(status, emailVerified, search);
    rows = await db
      .select({ id: usersTable.id, email: usersTable.email, firstName: usersTable.firstName })
      .from(usersTable)
      .where(where)
      .orderBy(desc(usersTable.createdAt))
      .limit(BROADCAST_MAX);
  }

  if (rows.length === 0) {
    res.status(400).json({ error: "Нет получателей по заданным фильтрам" });
    return;
  }

  let sent = 0;
  const errors: { email: string; error: string }[] = [];

  for (const recipient of rows) {
    try {
      await sendBroadcastEmail(recipient.email, subject.trim(), body.trim(), recipient.firstName);
      sent++;
    } catch (err: any) {
      errors.push({ email: recipient.email, error: err.message ?? "Ошибка отправки" });
      req.log.warn({ email: recipient.email, err: err.message }, "broadcast send error");
    }
    // Respect Resend rate limit (~2 req/s on free, ~10 req/s on paid)
    await new Promise((r) => setTimeout(r, 120));
  }

  req.log.info({ sent, failed: errors.length, subject }, "admin: broadcast send complete");
  res.json({ sent, failed: errors.length, errors });
});

export default router;
