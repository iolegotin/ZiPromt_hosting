import { createHash } from "node:crypto";
import { Router } from "express";
import { z } from "zod/v4";
import { db } from "@workspace/db";
import { paymentsTable, usersTable, userTokenStatsTable } from "@workspace/db/schema";
import { and, eq, gte, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/jwtMiddleware.js";
import { getSetting, setSetting } from "../lib/settings.js";
import { selectQwenModel, type QwenModel } from "../lib/qwenRouter.js";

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

// ── Input normalisation ───────────────────────────────────────────────────
// Applied before caching and before LLM calls to reduce token count on dirty
// inputs and ensure identical prompts share a cache entry regardless of
// incidental whitespace differences.

function normalizeInput(text: string): string {
  let t = text.trim();
  // Collapse runs of spaces/tabs to a single space
  t = t.replace(/[ \t]+/g, " ");
  // Collapse runs of 3+ newlines to two
  t = t.replace(/\n{3,}/g, "\n\n");
  // Collapse 3+ repeated punctuation chars to 2 (e.g. "!!!!" → "!!")
  t = t.replace(/([!?.,;:~*=#@^&])\1{2,}/g, "$1$1");
  return t;
}

// ── Translation cache ─────────────────────────────────────────────────────
// Simple in-memory exact-match cache. Key = sha256(provider + normalizedText).
// Entries expire after CACHE_TTL_MS; stale entries are purged lazily on read
// and periodically by a background interval.

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CACHE_SIZE = 1_000; // hard cap — evict oldest entry when exceeded

interface CacheEntry { value: string; expiresAt: number }
const translationCache = new Map<string, CacheEntry>();

function cacheKey(provider: string, text: string): string {
  return createHash("sha256").update(provider + "\x00" + text).digest("hex");
}

let cacheHits = 0;
let cacheTotalRequests = 0;

// ── Cache-stats persistence ───────────────────────────────────────────────
// Counters are saved to app_settings periodically and on SIGTERM so cumulative
// hit history survives server restarts and deploys.

const STATS_SAVE_INTERVAL_MS = 60_000; // flush every 60 s

export async function loadCacheStats(): Promise<void> {
  try {
    const [hitsStr, reqsStr] = await Promise.all([
      getSetting("cache_hits"),
      getSetting("cache_total_requests"),
    ]);
    const savedHits = parseInt(hitsStr, 10);
    const savedReqs = parseInt(reqsStr, 10);
    if (Number.isFinite(savedHits) && savedHits > 0) cacheHits = savedHits;
    if (Number.isFinite(savedReqs) && savedReqs > 0) cacheTotalRequests = savedReqs;
  } catch {
    // Non-fatal — start from zero if DB is unavailable
  }
}

export async function saveCacheStats(): Promise<void> {
  try {
    await Promise.all([
      setSetting("cache_hits", String(cacheHits)),
      setSetting("cache_total_requests", String(cacheTotalRequests)),
    ]);
  } catch {
    // Non-fatal — loss of a single periodic flush is acceptable
  }
}

// Periodic background flush so stats survive unclean shutdowns too
setInterval(() => { saveCacheStats().catch(() => {}); }, STATS_SAVE_INTERVAL_MS).unref();

// ── Hit-rate trend buckets ─────────────────────────────────────────────────
// Track hits and requests in 5-minute buckets over a 2-hour rolling window
// so operators can see how cache efficiency changes over time.

const TREND_BUCKET_MS = 5 * 60 * 1000;  // 5 minutes per bucket
const TREND_BUCKET_COUNT = 24;           // 2 hours of history

interface TrendBucket { timestamp: number; hits: number; requests: number }
const trendBuckets: TrendBucket[] = [];

function getOrCreateBucket(): TrendBucket {
  const bucketStart = Math.floor(Date.now() / TREND_BUCKET_MS) * TREND_BUCKET_MS;
  let bucket = trendBuckets.find(b => b.timestamp === bucketStart);
  if (!bucket) {
    bucket = { timestamp: bucketStart, hits: 0, requests: 0 };
    trendBuckets.push(bucket);
    // Evict buckets outside the rolling window
    if (trendBuckets.length > TREND_BUCKET_COUNT) {
      trendBuckets.splice(0, trendBuckets.length - TREND_BUCKET_COUNT);
    }
  }
  return bucket;
}

export function getCacheStats(): {
  entries: number;
  hits: number;
  totalRequests: number;
  trend: { timestamp: number; hits: number; requests: number; hitRate: number | null }[];
} {
  const trend = trendBuckets.map(b => ({
    timestamp: b.timestamp,
    hits: b.hits,
    requests: b.requests,
    hitRate: b.requests > 0 ? Math.round((b.hits / b.requests) * 100) : null,
  }));
  return { entries: translationCache.size, hits: cacheHits, totalRequests: cacheTotalRequests, trend };
}

function cacheGet(key: string): string | undefined {
  cacheTotalRequests++;
  const bucket = getOrCreateBucket();
  bucket.requests++;
  const entry = translationCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) { translationCache.delete(key); return undefined; }
  cacheHits++;
  bucket.hits++;
  return entry.value;
}

function cacheSet(key: string, value: string): void {
  // Enforce the size cap: evict the oldest entry before inserting a new one so
  // the map never exceeds MAX_CACHE_SIZE entries.
  //
  // All entries share the same fixed TTL (CACHE_TTL_MS), so insertion order and
  // expiry order are identical.  JavaScript Maps iterate in insertion order,
  // meaning the very first key returned by the iterator is always the entry with
  // the earliest expiresAt.  Grabbing that key via iterator.next() is O(1) —
  // no full-map scan required.
  if (translationCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = translationCache.keys().next().value as string | undefined;
    if (oldestKey !== undefined) translationCache.delete(oldestKey);
  }
  translationCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

// Purge expired entries every 10 minutes to avoid unbounded growth
setInterval(() => {
  const now = Date.now();
  for (const [k, e] of translationCache) {
    if (now > e.expiresAt) translationCache.delete(k);
  }
}, 10 * 60 * 1000).unref();

// ── DeepSeek call ─────────────────────────────────────────────────────────

const _parsedTimeout = parseInt(process.env.DEEPSEEK_TIMEOUT_MS ?? "6000", 10);
const DEEPSEEK_TIMEOUT_MS = Number.isFinite(_parsedTimeout) && _parsedTimeout > 0 ? _parsedTimeout : 6000;

async function callDeepSeek(text: string): Promise<string> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error("deepseek_not_configured");

  const systemPrompt =
    "You are an expert prompt engineer and translator. Your task: (1) deeply optimize the following Russian prompt for use with AI systems — eliminate redundancy, filler words, and repetition while preserving every meaningful detail; (2) translate the optimized result to English. Apply these sharpening rules: cut throat-clearing openers (\"Here's the thing\", \"Let me be clear\", \"I'll be honest\" and their Russian equivalents); use active voice; replace weak verb phrases with direct verbs (\"made a decision\" → \"decided\", \"has the ability to\" → \"can\"); collapse \"not X, it's Y\" into just Y; replace vague abstractions with concrete specifics already present in the text; cut importance puffery (\"plays a vital role\", \"marks a pivotal moment\"); cut rhetorical setups (\"What if I told you\", \"Think about it:\"); cut summary-recap endings (\"In conclusion\", \"Overall\", \"Ultimately\"). Output ONLY the final optimized English text. No commentary.";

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
    const err = new Error(`DeepSeek ${res.status}: ${body.slice(0, 200)}`);
    (err as Error & { deepseekStatus: number }).deepseekStatus = res.status;
    throw err;
  }

  const data = (await res.json()) as {
    choices: { message: { content: string } }[];
  };
  return (data.choices[0]?.message?.content ?? "").trim();
}

// ── Qwen3 call ────────────────────────────────────────────────────────────

const _parsedQwenTimeout = parseInt(process.env.QWEN3_TIMEOUT_MS ?? "8000", 10);
const QWEN3_TIMEOUT_MS = Number.isFinite(_parsedQwenTimeout) && _parsedQwenTimeout > 0 ? _parsedQwenTimeout : 8000;

async function callQwen3(text: string, model: QwenModel): Promise<string> {
  const apiKey = process.env.QWEN3_API_KEY;
  if (!apiKey) throw new Error("qwen3_not_configured");

  // qwen-mt-turbo does NOT support the "system" role — it only accepts
  // "user" and "assistant" messages.  Embed the instruction in the user turn.
  // qwen3.5-flash supports "system" normally.
  const messages =
    model === "qwen-mt-turbo"
      ? [
          {
            role: "user" as const,
            content:
              "Translate the following Russian text to English. Output ONLY the translated text, no commentary.\n\n" +
              text,
          },
        ]
      : [
          {
            role: "system" as const,
            content:
              "You are an expert prompt engineer and translator. Your task: (1) deeply optimize the following Russian prompt for use with AI systems — eliminate redundancy, filler words, and repetition while preserving every meaningful detail; (2) translate the optimized result to English. Apply these sharpening rules: cut throat-clearing openers (\"Here's the thing\", \"Let me be clear\", \"I'll be honest\" and their Russian equivalents); use active voice; replace weak verb phrases with direct verbs (\"made a decision\" → \"decided\", \"has the ability to\" → \"can\"); collapse \"not X, it's Y\" into just Y; replace vague abstractions with concrete specifics already present in the text; cut importance puffery (\"plays a vital role\", \"marks a pivotal moment\"); cut rhetorical setups (\"What if I told you\", \"Think about it:\"); cut summary-recap endings (\"In conclusion\", \"Overall\", \"Ultimately\"). Output ONLY the final optimized English text. No commentary. /no_think",
          },
          { role: "user" as const, content: text },
        ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QWEN3_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.3,
        max_tokens: 2048,
        ...(model !== "qwen-mt-turbo" ? { enable_thinking: false } : {}),
      }),
      signal: controller.signal,
    });
  } catch (err: unknown) {
    clearTimeout(timer);
    if (
      (err instanceof Error && err.name === "AbortError") ||
      controller.signal.aborted
    ) {
      throw new Error("qwen3_timeout");
    }
    throw err;
  }
  clearTimeout(timer);

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const err = new Error(`Qwen ${res.status}: ${body.slice(0, 200)}`);
    (err as Error & { qwen3Status: number }).qwen3Status = res.status;
    throw err;
  }

  const data = (await res.json()) as {
    choices: { message: { content: string } }[];
  };
  return (data.choices[0]?.message?.content ?? "").trim();
}

// ── AI failover ───────────────────────────────────────────────────────────
// Tries the configured primary provider first. On any recoverable failure
// (timeout, rate-limit, quota exhausted, 5xx, not-configured) automatically
// retries with the other provider before giving up. Non-recoverable errors
// (e.g. 400 Bad Request, 401 Unauthorised) are re-thrown immediately so the
// caller can decide whether to fall back to fastOptimize.

type ProviderName = "qwen3" | "deepseek";

function isRecoverableError(err: unknown): boolean {
  const msg   = err instanceof Error ? err.message : String(err);
  const dsStatus = (err as Error & { deepseekStatus?: number }).deepseekStatus;
  const qwStatus = (err as Error & { qwen3Status?: number  }).qwen3Status;
  const httpStatus = dsStatus ?? qwStatus;

  if (msg === "deepseek_timeout"       || msg === "qwen3_timeout")       return true;
  if (msg === "deepseek_not_configured"|| msg === "qwen3_not_configured") return true;
  if (httpStatus === 402 || httpStatus === 429) return true;
  if (httpStatus !== undefined && httpStatus >= 500)                      return true;
  return false;
}

async function callProvider(provider: ProviderName, text: string): Promise<string> {
  if (provider === "qwen3") {
    const { model: qwenModel } = selectQwenModel(text);
    return callQwen3(text, qwenModel);
  }
  return callDeepSeek(text);
}

async function callAIWithFallback(
  text: string,
  primaryProvider: string,
  logWarn: (msg: string, data: object) => void,
): Promise<{ result: string; usedProvider: ProviderName; didFallover: boolean }> {
  // Determine order: primary first, then the other one.
  const primary: ProviderName   = primaryProvider === "qwen3" ? "qwen3" : "deepseek";
  const secondary: ProviderName = primary === "qwen3" ? "deepseek" : "qwen3";

  // ── Try primary ───────────────────────────────────────────────────────────
  try {
    const result = await callProvider(primary, text);
    return { result, usedProvider: primary, didFallover: false };
  } catch (primaryErr) {
    if (!isRecoverableError(primaryErr)) throw primaryErr;
    logWarn(`${primary} failed — trying ${secondary}`, {
      primary,
      secondary,
      error: primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
    });
  }

  // ── Try secondary ─────────────────────────────────────────────────────────
  const result = await callProvider(secondary, text);   // let non-recoverable bubble up
  return { result, usedProvider: secondary, didFallover: true };
}

// ── Google Translate fallback ─────────────────────────────────────────────
// Used as a third-level fallback when both AI providers are exhausted.
// Only translates (ru → en); does not apply prompt optimisation or sharpening.

const GOOGLE_TRANSLATE_TIMEOUT_MS = 5_000;

async function callGoogleTranslate(text: string): Promise<string> {
  const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY;
  if (!apiKey) throw new Error("google_translate_not_configured");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GOOGLE_TRANSLATE_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(
      `https://translation.googleapis.com/language/translate/v2?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q: text, source: "ru", target: "en", format: "text" }),
        signal: controller.signal,
      },
    );
  } catch (err: unknown) {
    clearTimeout(timer);
    if (
      (err instanceof Error && err.name === "AbortError") ||
      controller.signal.aborted
    ) {
      throw new Error("google_translate_timeout");
    }
    throw err;
  }
  clearTimeout(timer);

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const e = new Error(`GoogleTranslate ${res.status}: ${body.slice(0, 200)}`);
    (e as Error & { gtStatus: number }).gtStatus = res.status;
    throw e;
  }

  const data = (await res.json()) as {
    data: { translations: { translatedText: string }[] };
  };
  return (data.data.translations[0]?.translatedText ?? "").trim();
}

// ── Optimize status tracking ──────────────────────────────────────────────
// Records which provider handled the most recent /optimize request so the
// admin panel can surface real-time fallback activity without polling the AI.

export type ActiveProvider = "deepseek" | "qwen3" | "google_translate" | "fast_optimize";

interface OptimizeStatus { provider: ActiveProvider; at: number }
let lastOptimizeStatus: OptimizeStatus | null = null;

export function getLastOptimizeStatus(): OptimizeStatus | null {
  return lastOptimizeStatus;
}

function recordOptimizeStatus(provider: ActiveProvider): void {
  lastOptimizeStatus = { provider, at: Date.now() };
}

// ── Helpers ───────────────────────────────────────────────────────────────

function getTodayMidnightUTC(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

// ── Route ─────────────────────────────────────────────────────────────────

const optimizeSchema = z.object({
  text: z.string().min(1, "Текст не передан").max(50_000, "Текст слишком длинный (макс. 50 000 символов)"),
});

router.post("/optimize", requireAuth, async (req, res) => {
  const userId = req.jwtUser!.userId;
  const parsed = optimizeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" });
    return;
  }
  // Normalise input first — both for cache key stability and token reduction
  const text = normalizeInput(parsed.data.text);

  if (!text) {
    res.status(400).json({ error: "Текст не передан" });
    return;
  }

  // Run user lookup and daily limit fetch in parallel — they're independent.
  const [[user], dailyLimit] = await Promise.all([
    db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        emailVerified: usersTable.emailVerified,
        dailyTranslationsUsed: usersTable.dailyTranslationsUsed,
        dailyTranslationsResetAt: usersTable.dailyTranslationsResetAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1),
    getDailyLimit(),
  ]);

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
  let isPro = isActiveSub || isActiveTrial;

  // ── Pending-payment bridge ─────────────────────────────────────────────────
  // If a user's trial just expired but their T-Bank payment has not yet been
  // confirmed via webhook, do not drop their Pro access.
  //
  // Safety constraints — BOTH must hold to activate the bridge:
  //   1. Trial expired RECENTLY (subscriptionExpiresAt within the last 30 min).
  //      Users who expired long ago are never bridged regardless of payment state.
  //   2. A pending payment exists created within the last 30 min (same window as
  //      the /payments/init deduplication guard).
  //
  // This tightly scopes the bridge to the genuine trial-expiry / webhook-arrival
  // race condition and prevents an expired user from looping /payments/init to
  // manufacture indefinite Pro access.
  const BRIDGE_WINDOW_MS = 30 * 60 * 1000;
  let trialExpiredWithPendingPayment = false;
  if (
    !isPro &&
    (user.subscriptionStatus === "trial" || user.subscriptionStatus === "expired") &&
    user.subscriptionExpiresAt &&
    user.subscriptionExpiresAt.getTime() >= now.getTime() - BRIDGE_WINDOW_MS
  ) {
    const bridgeWindowStart = new Date(now.getTime() - BRIDGE_WINDOW_MS);
    const [recentPending] = await db
      .select({ id: paymentsTable.id })
      .from(paymentsTable)
      .where(
        and(
          eq(paymentsTable.userId, userId),
          eq(paymentsTable.status, "pending"),
          gte(paymentsTable.createdAt, bridgeWindowStart),
        ),
      )
      .limit(1);
    if (recentPending) {
      isPro = true;
      trialExpiredWithPendingPayment = true;
    }
  }

  // ── Daily quota check for free users ─────────────────────────────────────
  const todayMidnight = getTodayMidnightUTC();
  const needsDailyReset =
    !user.dailyTranslationsResetAt || user.dailyTranslationsResetAt < todayMidnight;
  const dailyUsed = needsDailyReset ? 0 : user.dailyTranslationsUsed;

  if (!isPro && dailyUsed >= dailyLimit) {
    res.status(402).json({
      error: "Дневной лимит переводов исчерпан",
      dailyTranslationsUsed: dailyUsed,
      dailyLimit,
    });
    return;
  }

  // ── Expire trial → update status in background ────────────────────────────
  // Skip the "expired" write while the pending-payment bridge is active so the
  // webhook's subsequent update to "active" can still fire without conflict.
  if (user.subscriptionStatus === "trial" && !isActiveTrial && !trialExpiredWithPendingPayment) {
    db.update(usersTable)
      .set({ subscriptionStatus: "expired" })
      .where(eq(usersTable.id, userId))
      .catch(() => {});
  }

  // ── Process ───────────────────────────────────────────────────────────────
  // Both free and pro users get AI optimization via the configured provider.
  // Free users are already gated by the dailyLimit check above.
  const aiProvider = await getSetting("ai_provider");

  // ── Cache check ───────────────────────────────────────────────────────────
  // Only cache successful AI translations, not fastOptimize fallbacks.
  const ck = cacheKey(aiProvider, text);
  const cached = cacheGet(ck);
  if (cached !== undefined) {
    req.log.info({ cache_hit: true, provider: aiProvider }, "Translation cache hit");
    // Daily counter still increments (the quota slot was consumed), but token
    // stats are skipped because no LLM tokens were spent.
    const [updated] = await db
      .update(usersTable)
      .set(
        needsDailyReset
          ? { dailyTranslationsUsed: 1, dailyTranslationsResetAt: now }
          : { dailyTranslationsUsed: sql`${usersTable.dailyTranslationsUsed} + 1` }
      )
      .where(eq(usersTable.id, userId))
      .returning({ dailyTranslationsUsed: usersTable.dailyTranslationsUsed });

    res.json({
      success: true,
      result: cached,
      alreadyTranslated: true,
      usedAi: true,
      tier: isPro ? "pro" : "free",
      dailyTranslationsUsed: updated!.dailyTranslationsUsed,
      dailyLimit: isPro ? null : dailyLimit,
    });
    return;
  }

  let result: string;
  let alreadyTranslated = false;
  let usedAi = false;
  let aiUnavailable = false;
  let usedProvider: ProviderName | undefined;

  try {
    const ai = await callAIWithFallback(
      text,
      aiProvider,
      (msg, data) => req.log.warn(data, msg),
    );
    result        = ai.result;
    usedProvider  = ai.usedProvider;
    if (ai.didFallover) {
      req.log.warn(
        { configured: aiProvider, used: ai.usedProvider },
        "AI provider failover — serving result from secondary provider",
      );
    }
    alreadyTranslated = true;
    usedAi = true;
    // Store in cache; key is bound to the configured provider, not the one
    // that actually answered — so cache entries survive transient failovers.
    cacheSet(ck, result);
    recordOptimizeStatus(ai.usedProvider as ActiveProvider);
  } catch (err: unknown) {
    // Both providers failed (or a non-recoverable error occurred).
    // Use fastOptimize as the final fallback so the user still gets a result.
    const msg = err instanceof Error ? err.message : String(err);
    const dsStatus = (err as Error & { deepseekStatus?: number }).deepseekStatus;
    const qwStatus = (err as Error & { qwen3Status?: number  }).qwen3Status;
    const httpStatus = dsStatus ?? qwStatus;

    if (isRecoverableError(err)) {
      req.log.warn(
        { aiProvider, err: msg, httpStatus },
        "All AI providers exhausted — trying Google Translate",
      );
      try {
        result = await callGoogleTranslate(text);
        alreadyTranslated = true;
        aiUnavailable = true;
        recordOptimizeStatus("google_translate");
        req.log.info({ aiProvider }, "Google Translate fallback succeeded");
      } catch (gtErr: unknown) {
        const gtMsg = gtErr instanceof Error ? gtErr.message : String(gtErr);
        req.log.warn(
          { err: gtMsg },
          "Google Translate fallback failed — falling back to fastOptimize",
        );
        result = fastOptimize(text);
        aiUnavailable = true;
        recordOptimizeStatus("fast_optimize");
      }
    } else {
      req.log.error({ aiProvider, err }, "Non-recoverable AI error in /api/optimize");
      res.status(502).json({ error: "Ошибка сервиса оптимизации. Попробуйте позже." });
      return;
    }
  }

  // ── Increment counters ────────────────────────────────────────────────────
  const inputLen  = text.length;
  const outputLen = result.length;

  const [[updated]] = await Promise.all([
    db
      .update(usersTable)
      .set(
        needsDailyReset
          ? {
              dailyTranslationsUsed: 1,
              dailyTranslationsResetAt: now,
            }
          : {
              dailyTranslationsUsed: sql`${usersTable.dailyTranslationsUsed} + 1`,
            }
      )
      .where(eq(usersTable.id, userId))
      .returning({
        dailyTranslationsUsed: usersTable.dailyTranslationsUsed,
      }),

    // Upsert token-efficiency stats for this user
    db
      .insert(userTokenStatsTable)
      .values({
        userId,
        totalCharsInput:  inputLen,
        totalCharsOutput: outputLen,
        totalTranslations: 1,
      })
      .onConflictDoUpdate({
        target: userTokenStatsTable.userId,
        set: {
          totalCharsInput:   sql`${userTokenStatsTable.totalCharsInput}  + ${inputLen}`,
          totalCharsOutput:  sql`${userTokenStatsTable.totalCharsOutput} + ${outputLen}`,
          totalTranslations: sql`${userTokenStatsTable.totalTranslations} + 1`,
          updatedAt: now,
        },
      }),
  ]);

  res.json({
    success: true,
    result,
    alreadyTranslated,
    usedAi,
    ...(aiUnavailable ? { aiUnavailable: true } : {}),
    tier: isPro ? "pro" : "free",
    dailyTranslationsUsed: updated.dailyTranslationsUsed,
    dailyLimit: isPro ? null : dailyLimit,
  });
});

export default router;
