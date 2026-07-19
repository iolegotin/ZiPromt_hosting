import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { db } from "@workspace/db";
import { paymentsTable, usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import app from "../app.js";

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
