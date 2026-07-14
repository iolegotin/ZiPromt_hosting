import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, paymentsTable, appSettingsTable } from "@workspace/db/schema";
import { eq, ilike, or, desc, count, sql } from "drizzle-orm";
import { requireAdmin } from "../middlewares/jwtMiddleware.js";
import { getSettings, setSetting } from "../lib/settings.js";
import { z } from "zod/v4";

const router = Router();

router.use(requireAdmin);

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

  const [{ totalTranslations }] = await db
    .select({ totalTranslations: sql<number>`COALESCE(SUM(${usersTable.translationsUsed}), 0)` })
    .from(usersTable);

  res.json({ total, activeCount, todayCount, totalTranslations });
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

  const [users, [{ total }]] = await Promise.all([
    db
      .select({
        id: usersTable.id,
        email: usersTable.email,
        firstName: usersTable.firstName,
        translationsUsed: usersTable.translationsUsed,
        translationsLimit: usersTable.translationsLimit,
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
  ]);

  res.json({ users, total, page, limit, pages: Math.ceil(Number(total) / limit) });
});

// ── Update user ───────────────────────────────────────────────────────────

const updateUserSchema = z.object({
  subscriptionStatus: z.enum(["free", "active", "expired"]).optional(),
  translationsLimit: z.number().int().min(0).max(1_000_000).optional(),
  translationsUsed: z.number().int().min(0).optional(),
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

  const { subscriptionStatus, translationsLimit, translationsUsed, subscriptionExpiresAt, isAdmin, emailVerified } = parsed.data;

  const updates: Record<string, unknown> = {};
  if (subscriptionStatus !== undefined) updates.subscriptionStatus = subscriptionStatus;
  if (translationsLimit !== undefined) updates.translationsLimit = translationsLimit;
  if (translationsUsed !== undefined) updates.translationsUsed = translationsUsed;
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
      translationsUsed: usersTable.translationsUsed,
      translationsLimit: usersTable.translationsLimit,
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

router.get("/admin/settings/tbank-status", (_req, res) => {
  res.json({
    TBANK_TERMINAL_KEY: !!process.env.TBANK_TERMINAL_KEY,
    TBANK_SECRET_KEY: !!process.env.TBANK_SECRET_KEY,
    TBANK_API_URL: !!process.env.TBANK_API_URL,
  });
});

export default router;
