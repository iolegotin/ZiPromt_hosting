import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";
import { getSetting } from "../lib/settings.js";

const router = Router();

async function getDailyLimit(): Promise<number> {
  const val = await getSetting("free_daily_limit");
  const n = parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : 10;
}

// ── Fast local optimization rules ─────────────────────────────────────────

function fastOptimize(text: string): string {
  let t = text;

  t = t.replace(/[ \t]+/g, " ");
  t = t.replace(/\n{3,}/g, "\n\n");

  t = t.replace(/[«»„"]/g, '"');
  t = t.replace(/[''‚]/g, "'");

  t = t.replace(/ - /g, " — ");
  t = t.replace(/--+/g, "—");

  const fillers: RegExp[] = [
    /\bну[,]?\s+/gi,
    /\bвот[,]?\s+/gi,
    /\bкак бы[,]?\s+/gi,
    /\bкороче[,]?\s+/gi,
    /\bзначит[,]?\s+/gi,
    /\bв общем[,]?\s+/gi,
    /\bтипа[,]?\s+/gi,
    /\bладно[,]?\s+/gi,
    /\bпо сути[,]?\s+/gi,
    /\bсобственно[,]?\s+/gi,
    /\bчестно говоря[,]?\s+/gi,
    /\bна самом деле[,]?\s+/gi,
    /\bвообще-то[,]?\s+/gi,
    /\bтак сказать[,]?\s+/gi,
    /\bбуквально[,]?\s+/gi,
    /\bкак-то так[,]?\s+/gi,
    /\bв принципе[,]?\s+/gi,
    /\bпо идее[,]?\s+/gi,
  ];
  for (const r of fillers) t = t.replace(r, "");

  t = t.replace(/\b(\w+)\s+\1\b/gi, "$1");

  const paragraphs = t.split(/\n\n+/);
  const seenParas = new Set<string>();
  const dedupedParas: string[] = [];
  for (const p of paragraphs) {
    const key = p.trim().toLowerCase().replace(/\s+/g, " ");
    if (key && !seenParas.has(key)) {
      seenParas.add(key);
      dedupedParas.push(p.trim());
    }
  }
  t = dedupedParas.join("\n\n");

  const result = t
    .split(/\n\n/)
    .map((para) => {
      const sentences = para.split(/(?<=[.!?…])\s+/);
      const seenSents = new Set<string>();
      const dedupedSents: string[] = [];
      for (const s of sentences) {
        const key = s.trim().toLowerCase().replace(/\s+/g, " ");
        if (key && !seenSents.has(key)) {
          seenSents.add(key);
          dedupedSents.push(s.trim());
        }
      }
      return dedupedSents.join(" ");
    })
    .join("\n\n");

  return result.trim();
}

// ── DeepSeek call ─────────────────────────────────────────────────────────

const _parsedTimeout = parseInt(process.env.DEEPSEEK_TIMEOUT_MS ?? "20000", 10);
const DEEPSEEK_TIMEOUT_MS = Number.isFinite(_parsedTimeout) && _parsedTimeout > 0 ? _parsedTimeout : 20000;

async function callDeepSeek(text: string): Promise<string> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error("deepseek_not_configured");

  const systemPrompt =
    "You are an expert prompt engineer and translator. Your task: (1) deeply optimize the following Russian prompt for use with AI systems — eliminate redundancy, filler words, and repetition while preserving every meaningful detail; (2) translate the optimized result to English. Output ONLY the final optimized English text. No commentary.";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEEPSEEK_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch("https://api.deepseek.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "deepseek-chat",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: text },
        ],
        temperature: 0.3,
        max_tokens: 2048,
      }),
      signal: controller.signal,
    });
  } catch (err: unknown) {
    clearTimeout(timer);
    if (
      (err instanceof Error && err.name === "AbortError") ||
      controller.signal.aborted
    ) {
      throw new Error("deepseek_timeout");
    }
    throw err;
  }
  clearTimeout(timer);

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`DeepSeek ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices: { message: { content: string } }[];
  };
  return (data.choices[0]?.message?.content ?? "").trim();
}

// ── Helpers ───────────────────────────────────────────────────────────────

function getTodayMidnightUTC(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

// ── Route ─────────────────────────────────────────────────────────────────

router.post("/optimize", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;
  const { text } = req.body as { text?: string };

  if (!text || typeof text !== "string" || !text.trim()) {
    res.status(400).json({ error: "Текст не передан" });
    return;
  }

  const [user] = await db
    .select({
      translationsUsed: usersTable.translationsUsed,
      subscriptionStatus: usersTable.subscriptionStatus,
      subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      emailVerified: usersTable.emailVerified,
      dailyTranslationsUsed: usersTable.dailyTranslationsUsed,
      dailyTranslationsResetAt: usersTable.dailyTranslationsResetAt,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  if (!user.emailVerified) {
    res.status(403).json({ error: "email_not_verified" });
    return;
  }

  // ── Determine subscription tier ───────────────────────────────────────────
  const now = new Date();
  const isActiveSub =
    user.subscriptionStatus === "active" &&
    (!user.subscriptionExpiresAt || user.subscriptionExpiresAt > now);
  const isActiveTrial =
    user.subscriptionStatus === "trial" &&
    !!user.subscriptionExpiresAt &&
    user.subscriptionExpiresAt > now;
  const isPro = isActiveSub || isActiveTrial;

  // ── Daily quota check for free users ─────────────────────────────────────
  const todayMidnight = getTodayMidnightUTC();
  const needsDailyReset =
    !user.dailyTranslationsResetAt || user.dailyTranslationsResetAt < todayMidnight;
  const dailyUsed = needsDailyReset ? 0 : user.dailyTranslationsUsed;

  const dailyLimit = await getDailyLimit();

  if (!isPro && dailyUsed >= dailyLimit) {
    res.status(402).json({
      error: "Дневной лимит переводов исчерпан",
      dailyTranslationsUsed: dailyUsed,
      dailyLimit,
    });
    return;
  }

  // ── Expire trial → update status in background ────────────────────────────
  if (user.subscriptionStatus === "trial" && !isActiveTrial) {
    db.update(usersTable)
      .set({ subscriptionStatus: "expired" })
      .where(eq(usersTable.id, userId))
      .catch(() => {});
  }

  // ── Process ───────────────────────────────────────────────────────────────
  // Both free and pro users get AI optimization via DeepSeek.
  // Free users are already gated by the dailyLimit check above.
  let result: string;
  let alreadyTranslated = false;
  let usedAi = false;
  let aiUnavailable = false;

  try {
    result = await callDeepSeek(text);
    alreadyTranslated = true;
    usedAi = true;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "deepseek_not_configured") {
      result = fastOptimize(text);
      aiUnavailable = true;
    } else if (msg === "deepseek_timeout") {
      req.log.warn({ timeoutMs: DEEPSEEK_TIMEOUT_MS }, "DeepSeek timeout — falling back to fastOptimize");
      result = fastOptimize(text);
      aiUnavailable = true;
    } else {
      req.log.error({ err }, "DeepSeek error in /api/optimize");
      res.status(502).json({ error: "Ошибка сервиса оптимизации. Попробуйте позже." });
      return;
    }
  }

  // ── Increment counters ────────────────────────────────────────────────────
  const [updated] = await db
    .update(usersTable)
    .set(
      needsDailyReset
        ? {
            dailyTranslationsUsed: 1,
            dailyTranslationsResetAt: now,
            translationsUsed: sql`${usersTable.translationsUsed} + 1`,
          }
        : {
            dailyTranslationsUsed: sql`${usersTable.dailyTranslationsUsed} + 1`,
            translationsUsed: sql`${usersTable.translationsUsed} + 1`,
          }
    )
    .where(eq(usersTable.id, userId))
    .returning({
      translationsUsed: usersTable.translationsUsed,
      dailyTranslationsUsed: usersTable.dailyTranslationsUsed,
    });

  res.json({
    success: true,
    result,
    alreadyTranslated,
    usedAi,
    ...(aiUnavailable ? { aiUnavailable: true } : {}),
    tier: isPro ? "pro" : "free",
    dailyTranslationsUsed: updated.dailyTranslationsUsed,
    dailyLimit: isPro ? null : dailyLimit,
    translationsUsed: updated.translationsUsed,
  });
});

export default router;
