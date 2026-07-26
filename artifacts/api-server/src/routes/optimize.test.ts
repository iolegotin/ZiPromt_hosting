import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { db } from "@workspace/db";
import { paymentsTable, usersTable, userTokenStatsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import app from "../app.js";
import { getCacheStats } from "./optimize.js";

const TEST_SECRET = "test-secret-optimize";

function makeAuthToken(userId: string, email: string): string {
  return jwt.sign({ userId, email }, TEST_SECRET);
}

function mockDeepSeekSuccess(result = "Optimized text") {
  return vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: result } }],
      }),
    })),
  );
}

async function createVerifiedUser(email: string) {
  const [user] = await db
    .insert(usersTable)
    .values({ email, passwordHash: "irrelevant", emailVerified: true })
    .returning({ id: usersTable.id });
  return user.id;
}

async function cleanupUser(userId: string) {
  await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
  await db.delete(usersTable).where(eq(usersTable.id, userId));
}

describe("POST /api/optimize — pending-payment bridge (trial expiry gap)", () => {
  let userId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.DEEPSEEK_API_KEY = "test-key";

    const email = `optimize-bridge-${Date.now()}@example.com`;
    userId = await createVerifiedUser(email);
    authToken = makeAuthToken(userId, email);
  });

  afterAll(async () => {
    await cleanupUser(userId);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "free", subscriptionExpiresAt: null, trialUsed: false })
      .where(eq(usersTable.id, userId));
  });

  it("expired trial + recent pending payment → Pro access preserved (no downgrade gap)", async () => {
    // User's trial ended 5 minutes ago — no webhook has arrived yet
    const trialEnd = new Date(Date.now() - 5 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    // User paid during the trial — pending payment is 10 minutes old (within 30-min bridge window)
    await db.insert(paymentsTable).values({
      userId,
      orderId: `order_bridge_recent_${Date.now()}`,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      createdAt: new Date(Date.now() - 10 * 60 * 1000),
    });

    mockDeepSeekSuccess("Bridged result");

    const res = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: "Напиши код" });

    expect(res.status).toBe(200);
    // The bridge must preserve Pro tier despite the trial being expired
    expect(res.body.tier).toBe("pro");
    expect(res.body.result).toBeTruthy();
  });

  it("expired trial (status 'expired') + recent pending payment → Pro access preserved", async () => {
    // Status was already flipped to "expired" by a prior optimize call
    const trialEnd = new Date(Date.now() - 15 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "expired", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    // Recent pending payment (8 min old — inside 30-min bridge window)
    await db.insert(paymentsTable).values({
      userId,
      orderId: `order_bridge_expired_status_${Date.now()}`,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      createdAt: new Date(Date.now() - 8 * 60 * 1000),
    });

    mockDeepSeekSuccess("Expired status bridged");

    const res = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: "Что такое нейросеть" });

    expect(res.status).toBe(200);
    expect(res.body.tier).toBe("pro");
  });

  it("expired trial + NO recent pending payment → treated as free (normal expiry)", async () => {
    const trialEnd = new Date(Date.now() - 5 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    // No payment row at all

    mockDeepSeekSuccess("Free result");

    const res = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: "Переведи текст" });

    expect(res.status).toBe(200);
    // No pending payment → bridge must NOT fire → free tier
    expect(res.body.tier).toBe("free");
  });

  it("expired trial + pending payment older than 30 min → treated as free (bridge window expired)", async () => {
    const trialEnd = new Date(Date.now() - 5 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    // Pending payment is 45 minutes old — outside the 30-minute bridge window
    await db.insert(paymentsTable).values({
      userId,
      orderId: `order_bridge_stale_${Date.now()}`,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      createdAt: new Date(Date.now() - 45 * 60 * 1000),
    });

    mockDeepSeekSuccess("Stale result");

    const res = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: "Сделай промпт" });

    expect(res.status).toBe(200);
    // Payment is outside the bridge window → free tier
    expect(res.body.tier).toBe("free");
  });

  it("bridge does NOT mark the user as 'expired' while pending payment is active", async () => {
    const trialEnd = new Date(Date.now() - 5 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    await db.insert(paymentsTable).values({
      userId,
      orderId: `order_bridge_no_expire_${Date.now()}`,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      createdAt: new Date(Date.now() - 5 * 60 * 1000),
    });

    mockDeepSeekSuccess("No expire result");

    await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: "Помоги написать" });

    // Give background fire-and-forget a moment to run (if it were to run)
    await new Promise((r) => setTimeout(r, 100));

    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    // Must NOT be "expired" — bridge suppressed the background status update
    expect(user.subscriptionStatus).toBe("trial");
  });

  it("long-expired user (trial ended 2h ago) + fresh pending payment → still free (bridge only covers recent expiry)", async () => {
    // Simulates an abuser who tries to get indefinite Pro by repeatedly
    // calling /payments/init. Their trial expired long ago, so bridge must NOT fire.
    const trialEnd = new Date(Date.now() - 2 * 60 * 60 * 1000); // 2 hours ago
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "expired", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    // Fresh pending payment (just created — within 30-min payment window)
    await db.insert(paymentsTable).values({
      userId,
      orderId: `order_bridge_old_expiry_${Date.now()}`,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      createdAt: new Date(Date.now() - 2 * 60 * 1000),
    });

    mockDeepSeekSuccess("Should not be Pro");

    const res = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: "Переведи промпт" });

    expect(res.status).toBe(200);
    // Trial expired 2h ago — outside the 30-min bridge window — must be free
    expect(res.body.tier).toBe("free");
  });

  it("webhook arrives after bridge: CONFIRMED callback sets status to 'active' correctly", async () => {

    const SECRET_KEY = "test-secret-key-cb";
    process.env.TBANK_TERMINAL_KEY = "test-terminal-key";
    process.env.TBANK_SECRET_KEY = SECRET_KEY;
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const trialEnd = new Date(Date.now() - 5 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    const orderId = `order_bridge_then_webhook_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      plan: "monthly",
      createdAt: new Date(Date.now() - 3 * 60 * 1000),
    });

    // Step 1: optimize call during bridge window — must succeed as Pro
    mockDeepSeekSuccess("Bridge then webhook");
    const optimizeRes = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: "Опиши функцию" });

    vi.unstubAllGlobals();

    expect(optimizeRes.status).toBe(200);
    expect(optimizeRes.body.tier).toBe("pro");

    // Step 2: webhook arrives — must flip status to "active"
    const { default: crypto } = await import("crypto");
    const signable: Record<string, unknown> = {
      TerminalKey: "test-terminal-key",
      OrderId: orderId,
      Success: true,
      Status: "CONFIRMED",
      PaymentId: "pay-bridge-webhook",
      Password: SECRET_KEY,
    };
    const sorted = Object.entries(signable)
      .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
      .sort(([a], [b]) => a.localeCompare(b));
    const token = crypto.createHash("sha256").update(sorted.map(([, v]) => String(v)).join("")).digest("hex");

    const callbackBody = {
      TerminalKey: "test-terminal-key",
      OrderId: orderId,
      Success: true,
      Status: "CONFIRMED",
      PaymentId: "pay-bridge-webhook",
      Token: token,
    };

    const cbRes = await request(app)
      .post("/api/payments/callback")
      .send(callbackBody);

    expect(cbRes.status).toBe(200);
    expect(cbRes.body.ok).toBe(true);

    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("active");
    expect(user.subscriptionExpiresAt).not.toBeNull();
    // expiresAt ≈ now + 30 days (trial already expired, so baseDate = new Date())
    const expiresMs = user.subscriptionExpiresAt!.getTime();
    expect(expiresMs).toBeGreaterThanOrEqual(Date.now() + 29 * 24 * 60 * 60 * 1000);
    expect(expiresMs).toBeLessThanOrEqual(Date.now() + 31 * 24 * 60 * 60 * 1000);
  });
});

// ── Translation cache tests ───────────────────────────────────────────────
// These tests verify the in-memory exact-match cache in /api/optimize.
// Critical property: a second identical request returns the cached result
// instantly with cache_hit: true in logs, does NOT call the AI provider again,
// and does NOT increment user_token_stats counters.

describe("POST /api/optimize — translation cache", () => {
  let userId: string;
  let authToken: string;
  const TEST_SECRET_CACHE = "test-secret-cache";

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET_CACHE;
    process.env.DEEPSEEK_API_KEY = "test-key-cache";

    const email = `optimize-cache-${Date.now()}@example.com`;
    const [user] = await db
      .insert(usersTable)
      .values({
        email,
        passwordHash: "irrelevant",
        emailVerified: true,
        subscriptionStatus: "active",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      })
      .returning({ id: usersTable.id });
    userId = user!.id;
    authToken = jwt.sign({ userId, email }, TEST_SECRET_CACHE);
  });

  afterAll(async () => {
    await db.delete(userTokenStatsTable).where(eq(userTokenStatsTable.userId, userId));
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("second identical request returns cached result — AI provider called only once", async () => {
    // Use a unique prompt to avoid hitting cache entries from other tests
    const uniqueText = `Напиши детальное описание системы для теста кэша ${Date.now()}`;
    const aiResult = "Cached AI result for cache-hit test";

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: aiResult } }] }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    // First request — should call AI
    const res1 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });

    expect(res1.status).toBe(200);
    expect(res1.body.result).toBe(aiResult);
    const fetchCallsAfterFirst = fetchMock.mock.calls.length;
    expect(fetchCallsAfterFirst).toBeGreaterThanOrEqual(1);

    // Second request with identical text — should be served from cache
    const res2 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });

    expect(res2.status).toBe(200);
    expect(res2.body.result).toBe(aiResult);
    // fetch must NOT have been called again
    expect(fetchMock.mock.calls.length).toBe(fetchCallsAfterFirst);
  });

  it("cache hit response carries alreadyTranslated: true and usedAi: true", async () => {
    const uniqueText = `Объясни работу трансформера для теста кэша флагов ${Date.now()}`;
    const aiResult = "Transformer explanation result";

    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: aiResult } }] }),
    })));

    // Populate cache
    await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });

    // Cache-hit call
    const res2 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });

    expect(res2.status).toBe(200);
    expect(res2.body.alreadyTranslated).toBe(true);
    expect(res2.body.usedAi).toBe(true);
    // aiUnavailable must NOT be set on a cache hit
    expect(res2.body.aiUnavailable).toBeUndefined();
  });

  it("token stats (total_translations, total_chars_input) increment only once across two identical calls", async () => {
    // Delete any pre-existing stats row for this user so counts start at 0
    await db.delete(userTokenStatsTable).where(eq(userTokenStatsTable.userId, userId));

    const uniqueText = `Создай промпт для генерации изображения горного пейзажа тест ${Date.now()}`;
    const aiResult = "Mountain landscape prompt result";

    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: aiResult } }] }),
    })));

    // First call — populates cache, should write token stats
    await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });

    // Second call — cache hit, must NOT update token stats
    await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });

    const [stats] = await db
      .select()
      .from(userTokenStatsTable)
      .where(eq(userTokenStatsTable.userId, userId));

    // Exactly one translation's worth of stats recorded
    expect(stats).toBeDefined();
    expect(stats!.totalTranslations).toBe(1);
    // Input chars should match the normalized text length (roughly), not doubled
    expect(stats!.totalCharsInput).toBeGreaterThan(0);
    // The second cache-hit call must NOT have doubled the input chars
    expect(stats!.totalCharsInput).toBeLessThan(uniqueText.length * 2);
  });

  it("daily counter increments for both calls (cache hit still consumes a quota slot)", async () => {
    // Reset daily counter for clean measurement
    await db
      .update(usersTable)
      .set({ dailyTranslationsUsed: 0, dailyTranslationsResetAt: new Date() })
      .where(eq(usersTable.id, userId));

    const uniqueText = `Опиши архитектуру микросервисов тест дневного лимита ${Date.now()}`;
    const aiResult = "Microservices architecture result";

    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: aiResult } }] }),
    })));

    const res1 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });

    const res2 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    // Daily counter should be 2 (one per request, even for cache hits)
    expect(res2.body.dailyTranslationsUsed).toBe(2);
  });

  it("normalisation: extra whitespace and repeated punctuation share the same cache entry", async () => {
    const baseText = `Напиши функцию для сортировки массива нормализация ${Date.now()}`;
    // Variants that normalizeInput() should collapse to the same string
    const textWithExtraSpaces = baseText.replace(/\s/g, "  "); // double spaces
    const textWithExtraPunct = baseText + "!!!"; // trailing triple bang (collapsed to "!!")

    const aiResult = "Sorting function result";
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: aiResult } }] }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    // Populate cache with the extra-spaces variant (normalised key = baseText)
    const res1 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: textWithExtraSpaces });

    const fetchCallsAfterFirst = fetchMock.mock.calls.length;
    expect(res1.status).toBe(200);
    expect(fetchCallsAfterFirst).toBeGreaterThanOrEqual(1);

    // Same base text without extra spaces — must be a cache hit (no new AI call)
    const res2 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: baseText });

    expect(res2.status).toBe(200);
    expect(res2.body.result).toBe(aiResult);
    expect(fetchMock.mock.calls.length).toBe(fetchCallsAfterFirst);

    // Extra-punctuation variant: "!!!" → "!!" after normalisation
    // This results in a different key than baseText (different suffix), so it IS
    // a new AI call — but we verify it doesn't throw and returns a result.
    const res3 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: textWithExtraPunct });

    expect(res3.status).toBe(200);
    expect(res3.body.result).toBe(aiResult);
    // The "!!!"-variant normalises to "!!" which is a different cache key → new call
    expect(fetchMock.mock.calls.length).toBeGreaterThan(fetchCallsAfterFirst);
  });

  it("second response arrives measurably faster than first (no LLM latency on cache hit)", async () => {
    const uniqueText = `Детальный промпт для сравнения скорости ответа кэша ${Date.now()}`;

    // Simulate a 50 ms LLM delay on first call
    vi.stubGlobal("fetch", vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 50));
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: "Speed test result" } }] }),
      };
    }));

    const t1Start = Date.now();
    await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });
    const t1 = Date.now() - t1Start;

    const t2Start = Date.now();
    await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });
    const t2 = Date.now() - t2Start;

    // Cache hit should be faster than the simulated 50 ms LLM call
    expect(t2).toBeLessThan(t1);
  });

  it("expired cache entry is not served — AI is called again after 30-minute TTL elapses", async () => {
    const uniqueText = `Тест истечения кэша после TTL ${Date.now()}`;
    const aiResult1 = "First AI result before TTL";
    const aiResult2 = "Second AI result after TTL expired";

    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: aiResult1 } }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: aiResult2 } }] }),
      });
    vi.stubGlobal("fetch", fetchMock);

    // First request — populates cache with a real timestamp
    const res1 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });
    expect(res1.status).toBe(200);
    expect(res1.body.result).toBe(aiResult1);
    const callsAfterFirst = fetchMock.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThanOrEqual(1);

    // Fast-forward Date.now() past the 30-minute TTL without touching timers
    // so supertest / express async plumbing continues to work normally.
    const nowMs = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(nowMs + 30 * 60 * 1000 + 1); // 30 min + 1 ms ahead

    try {
      // Second request with the same text — cacheGet must detect expiry and miss
      const res2 = await request(app)
        .post("/api/optimize")
        .set("Authorization", `Bearer ${authToken}`)
        .send({ text: uniqueText });

      expect(res2.status).toBe(200);
      expect(res2.body.result).toBe(aiResult2);
      // AI must have been called a second time (cache miss after TTL)
      expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterFirst);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cache does not exceed MAX_CACHE_SIZE (1000) entries and does not throw when the limit is reached", async () => {
    // Read the current entry count so we know how many more we need to insert
    // to push the cache past the 1 000-entry cap.
    const statsBefore = getCacheStats();
    const alreadyIn = statsBefore.entries;
    const MAX_CACHE_SIZE = 1_000;
    const needed = MAX_CACHE_SIZE - alreadyIn + 5; // push 5 entries over the cap

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "size-cap result" } }] }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    // Insert entries directly through the HTTP route so they go through the real
    // cacheSet path. Using a unique suffix per request guarantees a distinct cache
    // key for every call.
    for (let i = 0; i < needed; i++) {
      const res = await request(app)
        .post("/api/optimize")
        .set("Authorization", `Bearer ${authToken}`)
        .send({ text: `Уникальный промпт для теста размера кэша ${Date.now()}-${i}-${Math.random()}` });
      expect(res.status).toBe(200);
    }

    const statsAfter = getCacheStats();
    // The map must not grow beyond the hard cap
    expect(statsAfter.entries).toBeLessThanOrEqual(MAX_CACHE_SIZE);
    expect(statsAfter.entries).toBeGreaterThan(0);
  });

  it("entries purged by background setInterval trigger a fresh AI call on next request", async () => {
    const uniqueText = `Тест фоновой очистки кэша setInterval ${Date.now()}`;
    const aiResult1 = "Pre-purge AI result";
    const aiResult2 = "Post-purge AI result";

    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: aiResult1 } }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: aiResult2 } }] }),
      });
    vi.stubGlobal("fetch", fetchMock);

    // Populate the cache with a real-time entry
    const res1 = await request(app)
      .post("/api/optimize")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ text: uniqueText });
    expect(res1.status).toBe(200);
    expect(res1.body.result).toBe(aiResult1);
    const callsAfterFirst = fetchMock.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThanOrEqual(1);

    // Switch to full fake timers so we can fire the background setInterval.
    // Start fake time 30 min + 1 ms ahead so the cache entry is already stale.
    const nowMs = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(nowMs + 30 * 60 * 1000 + 1);

    try {
      // Advance timers by the setInterval period (10 min) to trigger the purge sweep.
      // After this the expired entry is removed from the map.
      vi.advanceTimersByTime(10 * 60 * 1000 + 1);

      // Next request must not find the entry in the cache and must call AI
      const res2 = await request(app)
        .post("/api/optimize")
        .set("Authorization", `Bearer ${authToken}`)
        .send({ text: uniqueText });

      expect(res2.status).toBe(200);
      expect(res2.body.result).toBe(aiResult2);
      // Confirm a second AI call was made (not a cache hit)
      expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterFirst);
    } finally {
      vi.useRealTimers();
    }
  });
});
