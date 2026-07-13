import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { requireAuth, signToken } from "../middlewares/jwtMiddleware.js";
import { sendVerificationEmail } from "../lib/email.js";
import { z } from "zod/v4";

const router = Router();

const registerSchema = z.object({
  email: z.string().email("Некорректный email"),
  password: z.string().min(8, "Пароль должен быть не менее 8 символов"),
  firstName: z.string().min(1).optional(),
  ref: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function generateVerificationToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

function generateReferralCode(): string {
  return crypto.randomBytes(4).toString("hex").toUpperCase();
}

async function ensureUniqueReferralCode(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = generateReferralCode();
    const existing = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.referralCode, code))
      .limit(1);
    if (existing.length === 0) return code;
  }
  // Fallback: longer code to avoid collision
  return crypto.randomBytes(6).toString("hex").toUpperCase();
}

router.post("/auth/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ошибка валидации" });
    return;
  }
  const { email, password, firstName, ref } = parsed.data;

  const existing = await db.select({ id: usersTable.id }).from(usersTable)
    .where(eq(usersTable.email, email.toLowerCase())).limit(1);
  if (existing.length > 0) {
    res.status(409).json({ error: "Пользователь с таким email уже существует" });
    return;
  }

  // Resolve referredBy from referral code
  let referredById: string | null = null;
  if (ref) {
    const [refUser] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.referralCode, ref.toUpperCase()))
      .limit(1);
    if (refUser) referredById = refUser.id;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const verificationToken = generateVerificationToken();
  const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const referralCode = await ensureUniqueReferralCode();

  const [user] = await db.insert(usersTable).values({
    email: email.toLowerCase(),
    passwordHash,
    firstName: firstName ?? null,
    emailVerified: false,
    emailVerificationToken: verificationToken,
    emailVerificationExpires: verificationExpires,
    referralCode,
    referredBy: referredById,
  }).returning({
    id: usersTable.id,
    email: usersTable.email,
    firstName: usersTable.firstName,
    translationsUsed: usersTable.translationsUsed,
    translationsLimit: usersTable.translationsLimit,
    subscriptionStatus: usersTable.subscriptionStatus,
    emailVerified: usersTable.emailVerified,
    referralCode: usersTable.referralCode,
    pointsBalance: usersTable.pointsBalance,
  });

  if (process.env.RESEND_API_KEY) {
    sendVerificationEmail(user.email, verificationToken).catch((err: unknown) => {
      req.log.error({ err, to: user.email }, "sendVerificationEmail on register failed");
    });
  }

  const token = signToken({ userId: user.id, email: user.email });
  res.status(201).json({ token, user });
});

router.post("/auth/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Некорректные данные" });
    return;
  }
  const { email, password } = parsed.data;

  const [user] = await db.select().from(usersTable)
    .where(eq(usersTable.email, email.toLowerCase())).limit(1);
  if (!user) {
    res.status(401).json({ error: "Неверный email или пароль" });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Неверный email или пароль" });
    return;
  }

  const token = signToken({ userId: user.id, email: user.email });
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      translationsUsed: user.translationsUsed,
      translationsLimit: user.translationsLimit,
      subscriptionStatus: user.subscriptionStatus,
      subscriptionExpiresAt: user.subscriptionExpiresAt,
      emailVerified: user.emailVerified,
      referralCode: user.referralCode,
      pointsBalance: user.pointsBalance,
    },
  });
});

router.get("/auth/me", requireAuth, async (req, res) => {
  const [user] = await db.select({
    id: usersTable.id,
    email: usersTable.email,
    firstName: usersTable.firstName,
    lastName: usersTable.lastName,
    translationsUsed: usersTable.translationsUsed,
    translationsLimit: usersTable.translationsLimit,
    subscriptionStatus: usersTable.subscriptionStatus,
    subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
    autoRenew: usersTable.autoRenew,
    isAdmin: usersTable.isAdmin,
    emailVerified: usersTable.emailVerified,
    referralCode: usersTable.referralCode,
    pointsBalance: usersTable.pointsBalance,
    createdAt: usersTable.createdAt,
  }).from(usersTable).where(eq(usersTable.id, req.jwtUser!.userId)).limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  // Lazily generate referral code for existing users who don't have one
  let referralCode = user.referralCode;
  if (!referralCode) {
    try {
      const code = await ensureUniqueReferralCode();
      await db.update(usersTable).set({ referralCode: code }).where(eq(usersTable.id, user.id));
      referralCode = code;
    } catch {
      // Non-critical: leave null if this fails
    }
  }

  const adminEmail = process.env.ADMIN_EMAIL;
  const isAdmin = user.isAdmin || (!!adminEmail && user.email === adminEmail);

  res.json({ user: { ...user, referralCode, isAdmin } });
});

// Verify email by token
router.get("/auth/verify-email", async (req, res) => {
  const { token } = req.query;
  if (!token || typeof token !== "string") {
    res.status(400).json({ error: "Токен не указан" });
    return;
  }

  const [user] = await db.select({
    id: usersTable.id,
    emailVerified: usersTable.emailVerified,
    emailVerificationToken: usersTable.emailVerificationToken,
    emailVerificationExpires: usersTable.emailVerificationExpires,
  }).from(usersTable)
    .where(eq(usersTable.emailVerificationToken, token))
    .limit(1);

  if (!user) {
    res.status(400).json({ error: "Недействительный токен" });
    return;
  }

  if (user.emailVerified) {
    res.json({ success: true, alreadyVerified: true });
    return;
  }

  if (user.emailVerificationExpires && user.emailVerificationExpires < new Date()) {
    res.status(400).json({ error: "Срок действия ссылки истёк. Запросите новое письмо." });
    return;
  }

  await db.update(usersTable)
    .set({
      emailVerified: true,
      emailVerificationToken: null,
      emailVerificationExpires: null,
    })
    .where(eq(usersTable.id, user.id));

  res.json({ success: true });
});

// Resend verification email
router.post("/auth/resend-verification", requireAuth, async (req, res) => {
  const [user] = await db.select({
    id: usersTable.id,
    email: usersTable.email,
    emailVerified: usersTable.emailVerified,
  }).from(usersTable).where(eq(usersTable.id, req.jwtUser!.userId)).limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  if (user.emailVerified) {
    res.json({ success: true, alreadyVerified: true });
    return;
  }

  if (!process.env.RESEND_API_KEY) {
    res.status(503).json({ error: "Отправка писем временно недоступна" });
    return;
  }

  const verificationToken = generateVerificationToken();
  const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

  await db.update(usersTable)
    .set({ emailVerificationToken: verificationToken, emailVerificationExpires: verificationExpires })
    .where(eq(usersTable.id, user.id));

  try {
    await sendVerificationEmail(user.email, verificationToken);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    req.log.error({ err, to: user.email }, "sendVerificationEmail failed");
    res.status(502).json({ error: "Ошибка отправки письма", detail: msg });
    return;
  }

  res.json({ success: true });
});

// Toggle auto-renewal
router.patch("/auth/auto-renew", requireAuth, async (req, res) => {
  const parsed = z.object({ autoRenew: z.boolean() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Некорректные данные" });
    return;
  }
  await db.update(usersTable)
    .set({ autoRenew: parsed.data.autoRenew })
    .where(eq(usersTable.id, req.jwtUser!.userId));
  res.json({ success: true, autoRenew: parsed.data.autoRenew });
});

router.post("/auth/logout", (_req, res) => {
  res.json({ success: true });
});

export default router;
