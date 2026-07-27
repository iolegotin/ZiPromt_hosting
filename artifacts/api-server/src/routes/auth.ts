import { Router } from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";
import { requireAuth, revokeUserTokens, signToken } from "../middlewares/jwtMiddleware.js";
import { sendVerificationEmail, sendPasswordResetEmail } from "../lib/email.js";
import { z } from "zod/v4";
import { PostgresRateLimitStore, checkAndSetCooldown } from "../lib/pgRateLimitStore.js";

const router = Router();

// ── Rate limiters ─────────────────────────────────────────────────────────────
//
// All three limiters use a shared PostgreSQL store so that counters are
// consistent across every instance in an autoscale deployment.  The previous
// default MemoryStore was per-process only, allowing an attacker to multiply
// their attempt budget by the number of running instances.

/** Login: 10 attempts per 15 minutes per IP */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  store: new PostgresRateLimitStore("rl:login:"),
  message: { error: "Слишком много попыток входа. Попробуйте через 15 минут." },
});

/** Register: 5 registrations per hour per IP */
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  store: new PostgresRateLimitStore("rl:register:"),
  message: { error: "Слишком много регистраций с этого IP. Попробуйте через час." },
});

/** Password reset: 5 requests per hour per IP (per-email cooldown also enforced separately) */
const resetPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  store: new PostgresRateLimitStore("rl:reset:"),
  message: { error: "Слишком много запросов на сброс пароля. Попробуйте через час." },
});

const registerSchema = z.object({
  email: z.string().email("Некорректный email"),
  password: z.string().min(8, "Пароль должен быть не менее 8 символов"),
  firstName: z.string().min(1).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function generateVerificationToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

router.post("/auth/register", registerLimiter, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ошибка валидации" });
    return;
  }
  const { email, password, firstName } = parsed.data;

  const existing = await db.select({ id: usersTable.id }).from(usersTable)
    .where(eq(usersTable.email, email.toLowerCase())).limit(1);
  if (existing.length > 0) {
    res.status(409).json({ error: "Пользователь с таким email уже существует" });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const verificationToken = generateVerificationToken();
  const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

  const [user] = await db.insert(usersTable).values({
    email: email.toLowerCase(),
    passwordHash,
    firstName: firstName ?? null,
    emailVerified: false,
    emailVerificationToken: verificationToken,
    emailVerificationExpires: verificationExpires,
  }).returning({
    id: usersTable.id,
    email: usersTable.email,
    firstName: usersTable.firstName,
    subscriptionStatus: usersTable.subscriptionStatus,
    subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
    trialUsed: usersTable.trialUsed,
    dailyTranslationsUsed: usersTable.dailyTranslationsUsed,
    dailyTranslationsResetAt: usersTable.dailyTranslationsResetAt,
    emailVerified: usersTable.emailVerified,
    tokenVersion: usersTable.tokenVersion,
  });

  // Send verification email (non-blocking — don't fail registration if email fails)
  if (process.env.RESEND_API_KEY) {
    sendVerificationEmail(user.email, verificationToken).catch((err: unknown) => {
      req.log.error({ err, to: user.email }, "sendVerificationEmail on register failed");
    });
  }

  const token = signToken({ userId: user.id, email: user.email, tokenVersion: user.tokenVersion });
  res.status(201).json({ token, user: { ...user, dailyTranslationsResetAt: undefined } });
});

router.post("/auth/login", loginLimiter, async (req, res) => {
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

  const todayMidnightUTC = (() => {
    const n = new Date();
    return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
  })();
  const effectiveDailyUsed =
    !user.dailyTranslationsResetAt || user.dailyTranslationsResetAt < todayMidnightUTC
      ? 0
      : user.dailyTranslationsUsed;

  const token = signToken({ userId: user.id, email: user.email, tokenVersion: user.tokenVersion });
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      subscriptionStatus: user.subscriptionStatus,
      subscriptionExpiresAt: user.subscriptionExpiresAt,
      trialUsed: user.trialUsed,
      dailyTranslationsUsed: effectiveDailyUsed,
      emailVerified: user.emailVerified,
    },
  });
});

router.get("/auth/me", requireAuth, async (req, res) => {
  const [user] = await db.select({
    id: usersTable.id,
    email: usersTable.email,
    firstName: usersTable.firstName,
    lastName: usersTable.lastName,
    subscriptionStatus: usersTable.subscriptionStatus,
    subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
    autoRenew: usersTable.autoRenew,
    isAdmin: usersTable.isAdmin,
    emailVerified: usersTable.emailVerified,
    trialUsed: usersTable.trialUsed,
    dailyTranslationsUsed: usersTable.dailyTranslationsUsed,
    dailyTranslationsResetAt: usersTable.dailyTranslationsResetAt,
    createdAt: usersTable.createdAt,
  }).from(usersTable).where(eq(usersTable.id, req.jwtUser!.userId)).limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const todayMidnightUTC = (() => {
    const n = new Date();
    return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
  })();
  const effectiveDailyUsed =
    !user.dailyTranslationsResetAt || user.dailyTranslationsResetAt < todayMidnightUTC
      ? 0
      : user.dailyTranslationsUsed;

  const adminEmail = process.env.ADMIN_EMAIL;
  const isAdmin = user.isAdmin || (!!adminEmail && user.email === adminEmail);

  res.json({
    user: {
      ...user,
      isAdmin,
      dailyTranslationsUsed: effectiveDailyUsed,
      dailyTranslationsResetAt: undefined,
    },
  });
});

// ── User snippets (cross-device sync) ───────────────────────────────────

router.get("/user/snippets", requireAuth, async (req, res) => {
  const [user] = await db
    .select({ customSnippets: usersTable.customSnippets })
    .from(usersTable)
    .where(eq(usersTable.id, req.jwtUser!.userId))
    .limit(1);
  res.json({ snippets: user?.customSnippets ?? [] });
});

router.put("/user/snippets", requireAuth, async (req, res) => {
  const raw = req.body?.snippets;
  if (!Array.isArray(raw)) {
    res.status(400).json({ error: "snippets must be an array" });
    return;
  }
  const VALID_MODES = ['off', 'on', 'auto'];
  const clean = (raw as unknown[]).slice(0, 50).map((s: any) => ({
    id: String(s?.id ?? Date.now()),
    name: String(s?.name ?? "").slice(0, 100),
    text: String(s?.text ?? "").slice(0, 2000),
    mode: VALID_MODES.includes(s?.mode) ? s.mode : (s?.enabled ? 'on' : 'off'),
  }));
  await db
    .update(usersTable)
    .set({ customSnippets: clean })
    .where(eq(usersTable.id, req.jwtUser!.userId));
  res.json({ ok: true });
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
  const userId = req.jwtUser!.userId;

  // Per-user cooldown stored in the shared DB so it is enforced consistently
  // across all running instances.
  const cooldown = await checkAndSetCooldown(`cd:verify:${userId}`, RESET_COOLDOWN_MS);
  if (cooldown.active) {
    res.status(429).json({
      error: `Пожалуйста, подождите ${cooldown.secondsLeft} сек. перед повторным запросом`,
    });
    return;
  }

  const [user] = await db.select({
    id: usersTable.id,
    email: usersTable.email,
    emailVerified: usersTable.emailVerified,
  }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);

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
    void msg; // logged above — don't expose internals to the client
    res.status(502).json({ error: "Ошибка отправки письма. Попробуйте позже." });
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

const RESET_COOLDOWN_MS = 60 * 1000; // 60 seconds

// Forgot password — send reset link
router.post("/auth/forgot-password", resetPasswordLimiter, async (req, res) => {
  const parsed = z.object({ email: z.string().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Некорректный email" });
    return;
  }
  const email = parsed.data.email.toLowerCase();

  // Per-email cooldown checked against the shared DB store so all instances
  // agree on whether the window is still active.  Applied to every email
  // (existing or not) to avoid an account-enumeration side channel.
  const cooldown = await checkAndSetCooldown(`cd:reset:${email}`, RESET_COOLDOWN_MS);
  if (cooldown.active) {
    res.status(429).json({
      error: `Пожалуйста, подождите ${cooldown.secondsLeft} сек. перед повторным запросом`,
    });
    return;
  }

  // Always respond 200 to avoid leaking account existence
  const [user] = await db.select({
    id: usersTable.id,
    email: usersTable.email,
  }).from(usersTable).where(eq(usersTable.email, email)).limit(1);

  if (user && process.env.RESEND_API_KEY) {
    const token = generateVerificationToken();
    const requestedAt = Date.now();
    const expiresAt = new Date(requestedAt + 60 * 60 * 1000); // 1 hour

    await db.update(usersTable)
      .set({
        passwordResetToken: token,
        passwordResetTokenExpiresAt: expiresAt,
        lastPasswordResetRequestAt: new Date(requestedAt),
      })
      .where(eq(usersTable.id, user.id));

    sendPasswordResetEmail(user.email, token).catch((err: unknown) => {
      req.log.error({ err, to: user.email }, "sendPasswordResetEmail failed");
    });
  }

  res.json({ success: true });
});

// Reset password — validate token and set new password
router.post("/auth/reset-password", resetPasswordLimiter, async (req, res) => {
  const parsed = z.object({
    token: z.string().min(1),
    password: z.string().min(8, "Пароль должен быть не менее 8 символов"),
  }).safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ошибка валидации" });
    return;
  }

  const { token, password } = parsed.data;

  const [user] = await db.select({
    id: usersTable.id,
    passwordResetToken: usersTable.passwordResetToken,
    passwordResetTokenExpiresAt: usersTable.passwordResetTokenExpiresAt,
  }).from(usersTable)
    .where(eq(usersTable.passwordResetToken, token))
    .limit(1);

  if (!user) {
    res.status(400).json({ error: "Недействительный или устаревший токен" });
    return;
  }

  if (!user.passwordResetTokenExpiresAt || user.passwordResetTokenExpiresAt < new Date()) {
    res.status(400).json({ error: "Ссылка для сброса пароля устарела. Запросите новую." });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);

  // Increment tokenVersion to revoke all previously issued tokens.
  await db.update(usersTable)
    .set({
      passwordHash,
      passwordResetToken: null,
      passwordResetTokenExpiresAt: null,
      tokenVersion: sql`token_version + 1`,
    })
    .where(eq(usersTable.id, user.id));

  res.json({ success: true });
});

// Change password (authenticated)
router.post("/auth/change-password", requireAuth, async (req, res) => {
  const parsed = z.object({
    currentPassword: z.string().min(1, "Введите текущий пароль"),
    newPassword: z.string().min(8, "Новый пароль должен быть не менее 8 символов"),
  }).safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ошибка валидации" });
    return;
  }

  const { currentPassword, newPassword } = parsed.data;

  const [user] = await db.select({
    id: usersTable.id,
    passwordHash: usersTable.passwordHash,
  }).from(usersTable).where(eq(usersTable.id, req.jwtUser!.userId)).limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Текущий пароль неверен" });
    return;
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);

  // Increment tokenVersion to revoke all previously issued tokens for this user.
  // This prevents an attacker who obtained a JWT from retaining access after the
  // user has changed their password.
  await db.update(usersTable)
    .set({ passwordHash, tokenVersion: sql`token_version + 1` })
    .where(eq(usersTable.id, user.id));

  res.json({ success: true });
});

router.post("/auth/logout", requireAuth, async (req, res) => {
  // Increment tokenVersion so the current token (and any other active tokens)
  // are immediately invalidated server-side, even if the client retains the JWT.
  await revokeUserTokens(req.jwtUser!.userId);
  res.json({ success: true });
});

export default router;
