import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";

const router = Router();

// ── Fast local optimization rules ─────────────────────────────────────────

function fastOptimize(text: string): string {
  let t = text;

  // Normalize whitespace
  t = t.replace(/[ \t]+/g, " ");
  t = t.replace(/\n{3,}/g, "\n\n");

  // Normalize typographic quotes
  t = t.replace(/[«»„"]/g, '"');
  t = t.replace(/[''‚]/g, "'");

  // Normalize dashes: standalone hyphens surrounded by spaces → em dash
  t = t.replace(/ - /g, " — ");
  // Multiple hyphens → em dash
  t = t.replace(/--+/g, "—");

  // Remove Russian filler words (extended list)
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

  // Remove adjacent duplicate words ("сделай сделай это" → "сделай это")
  t = t.replace(/\b(\w+)\s+\1\b/gi, "$1");

  // Deduplicate paragraphs (same normalized text)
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

  // Deduplicate sentences within each paragraph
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

// ── Complexity heuristic for Smart mode ───────────────────────────────────

function isComplex(text: string): boolean {
  const words = text.trim().split(/\s+/).length;
  const paragraphs = text.split(/\n\n+/).length;
  return words > 200 || paragraphs > 3;
}

// ── DeepSeek call ─────────────────────────────────────────────────────────

const _parsedTimeout = parseInt(process.env.DEEPSEEK_TIMEOUT_MS ?? "20000", 10);
const DEEPSEEK_TIMEOUT_MS = Number.isFinite(_parsedTimeout) && _parsedTimeout > 0 ? _parsedTimeout : 20000;

async function callDeepSeek(text: string, mode: "smart" | "max"): Promise<string> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error("deepseek_not_configured");

  const systemPrompt =
    mode === "max"
      ? "You are an expert prompt engineer and translator. Your task: (1) deeply optimize the following Russian prompt for use with AI systems — eliminate redundancy, filler words, and repetition while preserving every meaningful detail; (2) translate the optimized result to English. Output ONLY the final optimized English text. No commentary."
      : "You are a prompt engineer and translator. Remove obvious redundancy and verbose phrasing from the following Russian text, then translate it to English. Output ONLY the optimized English text. No commentary.";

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
      (controller.signal.aborted)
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

// ── Route ─────────────────────────────────────────────────────────────────

router.post("/optimize", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;
  const { text, mode } = req.body as { text?: string; mode?: string };

  if (!text || typeof text !== "string" || !text.trim()) {
    res.status(400).json({ error: "Текст не передан" });
    return;
  }

  const normalizedMode =
    mode === "smart" || mode === "max" ? mode : "fast";

  const [user] = await db
    .select({
      translationsUsed: usersTable.translationsUsed,
      translationsLimit: usersTable.translationsLimit,
      subscriptionStatus: usersTable.subscriptionStatus,
      subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      emailVerified: usersTable.emailVerified,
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

  const isActiveSubscription =
    user.subscriptionStatus === "active" &&
    (!user.subscriptionExpiresAt || user.subscriptionExpiresAt > new Date());

  if (!isActiveSubscription && user.translationsUsed >= user.translationsLimit) {
    res.status(402).json({
      error: "Лимит переводов исчерпан",
      translationsUsed: user.translationsUsed,
      translationsLimit: user.translationsLimit,
    });
    return;
  }

  // ── Process ──────────────────────────────────────────────────────────────
  let result: string;
  let alreadyTranslated = false;
  let usedAi = false;
  let aiUnavailable = false;

  try {
    if (normalizedMode === "fast") {
      result = fastOptimize(text);
    } else if (normalizedMode === "smart") {
      if (isComplex(text)) {
        result = await callDeepSeek(text, "smart");
        alreadyTranslated = true;
        usedAi = true;
      } else {
        result = fastOptimize(text);
      }
    } else {
      result = await callDeepSeek(text, "max");
      alreadyTranslated = true;
      usedAi = true;
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "deepseek_not_configured") {
      result = fastOptimize(text);
      alreadyTranslated = false;
      usedAi = false;
    } else if (msg === "deepseek_timeout") {
      req.log.warn({ timeoutMs: DEEPSEEK_TIMEOUT_MS }, "DeepSeek timeout in /api/optimize — falling back to fastOptimize");
      result = fastOptimize(text);
      alreadyTranslated = false;
      usedAi = false;
      aiUnavailable = true;
    } else {
      req.log.error({ err }, "DeepSeek error in /api/optimize");
      res.status(502).json({ error: "Ошибка сервиса оптимизации. Попробуйте позже." });
      return;
    }
  }

  // ── Increment quota ───────────────────────────────────────────────────────
  const [updated] = await db
    .update(usersTable)
    .set({ translationsUsed: sql`${usersTable.translationsUsed} + 1` })
    .where(eq(usersTable.id, userId))
    .returning({
      translationsUsed: usersTable.translationsUsed,
      translationsLimit: usersTable.translationsLimit,
    });

  res.json({
    success: true,
    result,
    alreadyTranslated,
    usedAi,
    ...(aiUnavailable ? { aiUnavailable: true } : {}),
    mode: normalizedMode,
    translationsUsed: updated.translationsUsed,
    translationsLimit: updated.translationsLimit,
    remaining: isActiveSubscription
      ? null
      : updated.translationsLimit - updated.translationsUsed,
  });
});

export default router;
