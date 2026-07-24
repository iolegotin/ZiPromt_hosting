import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import { db } from "@workspace/db";
import { paymentsTable, promoCodesTable, promoCodeUsagesTable, usersTable } from "@workspace/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import app from "../app.js";
import { _testHooks } from "../routes/payments.js";
import { logger } from "../lib/logger.js";

const TEST_SECRET = "test-secret-payments-dedup";

function tbankToken(params: Record<string, unknown>, secretKey: string): string {
  const signable: Record<string, unknown> = { ...params, Password: secretKey };
  const sorted = Object.entries(signable)
    .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    .sort(([a], [b]) => a.localeCompare(b));
  const concatenated = sorted.map(([, v]) => String(v)).join("");
  return crypto.createHash("sha256").update(concatenated).digest("hex");
}

function makeCallbackBody(
  orderId: string,
  status: string,
  success: boolean,
  secretKey: string,
  terminalKey = "test-terminal-key",
  paymentId: string | number = "pay-tbank-cb-1",
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    TerminalKey: terminalKey,
    OrderId: orderId,
    Success: success,
    Status: status,
    PaymentId: paymentId,
  };
  const token = tbankToken(base, secretKey);
  return { ...base, Token: token };
}

function makeAuthToken(userId: string, email: string): string {
  return jwt.sign({ userId, email }, TEST_SECRET);
}

function mockFetch(paymentUrl = "https://securepay.tinkoff.ru/pay/test-1") {
  return vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      json: async () => ({
        Success: true,
        PaymentURL: paymentUrl,
        PaymentId: "pay-mock-1",
      }),
    })),
  );
}

async function createTestUser(email: string) {
  const [user] = await db
    .insert(usersTable)
    .values({ email, passwordHash: "irrelevant" })
    .returning({ id: usersTable.id });
  return user.id;
}

async function deleteUserAndPayments(userId: string) {
  await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
  await db.delete(usersTable).where(eq(usersTable.id, userId));
}

describe("POST /api/payments/init — deduplication", () => {
  let userId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = "test-terminal-key";
    process.env.TBANK_SECRET_KEY = "test-secret-key";
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const email = `dedup-parallel-${Date.now()}@example.com`;
    userId = await createTestUser(email);
    authToken = makeAuthToken(userId, email);
  });

  afterAll(async () => {
    await deleteUserAndPayments(userId);
  });

  it("two parallel /payments/init calls create exactly one payment row", async () => {
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        callCount++;
        return {
          json: async () => ({
            Success: true,
            PaymentURL: `https://securepay.tinkoff.ru/pay/test-${callCount}`,
            PaymentId: `pay-${callCount}`,
          }),
        };
      }),
    );

    const [res1, res2] = await Promise.all([
      request(app)
        .post("/api/payments/init")
        .set("Authorization", `Bearer ${authToken}`)
        .send(),
      request(app)
        .post("/api/payments/init")
        .set("Authorization", `Bearer ${authToken}`)
        .send(),
    ]);

    vi.unstubAllGlobals();

    const statuses = [res1.status, res2.status];
    for (const s of statuses) {
      expect([200, 409]).toContain(s);
    }
    expect(statuses).toContain(200);

    const payments = await db
      .select({ id: paymentsTable.id, status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(payments.length).toBe(1);
  });
});

describe("POST /api/payments/init — dedup guard holds when both transactions commit before either fetch starts", () => {
  let userId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = "test-terminal-key";
    process.env.TBANK_SECRET_KEY = "test-secret-key";
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const email = `dedup-barrier-${Date.now()}@example.com`;
    userId = await createTestUser(email);
    authToken = makeAuthToken(userId, email);
  });

  afterAll(async () => {
    await deleteUserAndPayments(userId);
  });

  afterEach(async () => {
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
  });

  it("dedup guard holds when both transactions commit before either T-Bank fetch is dispatched", async () => {
    // Edge case from the task:
    // If the event loop allowed both DB transactions to commit before either
    // fetch() call executed, a duplicate pending row could slip through.
    //
    // Proof strategy — deterministic, no setTimeout:
    //
    // The route exposes _testHooks.preFetchHook, which is awaited AFTER the DB
    // transaction commits but BEFORE the T-Bank fetch is dispatched.  We use
    // this hook to park the winning request at the exact "committed, not yet
    // fetched" state so we can observe it.
    //
    //   1. Both requests start.  The FOR UPDATE lock serializes their transactions:
    //      - Winner (W): acquires lock, inserts pending row, commits.
    //        After committing, W awaits preFetchHook (parks before fetch).
    //      - Loser  (L): acquires lock only after W commits, finds W's in-flight
    //        row, returns {kind:"in_flight"} → 409, never reaches the hook/fetch.
    //
    //   2. W is parked at preFetchHook, so W cannot respond.  Therefore the
    //      first of [p1, p2] to settle MUST be L's 409.
    //
    //   3. When L's 409 settles we are in the "both commits done, zero fetches
    //      dispatched" state:
    //      a. W's transaction committed (FOR UPDATE guarantee).
    //      b. L's transaction committed (returned 409 from inside the tx).
    //      c. fetchCallCount === 0 — W is still at preFetchHook, not at fetch.
    //      d. DB shows exactly one pending row with no URL.
    //
    //   4. Release preFetchHook → W calls fetch once → returns 200.

    let fetchCallCount = 0;
    let releasePreFetchHook!: () => void;
    const preFetchGate = new Promise<void>(resolve => {
      releasePreFetchHook = resolve;
    });

    // Set the production test hook: winner parks here before calling fetch.
    // Reset in afterEach via _testHooks.preFetchHook = null (see cleanup).
    _testHooks.preFetchHook = () => preFetchGate;

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        fetchCallCount++;
        const n = fetchCallCount;
        return {
          json: async () => ({
            Success: true,
            PaymentURL: `https://securepay.tinkoff.ru/pay/det-${n}`,
            PaymentId: `pay-det-${n}`,
          }),
        };
      }),
    );

    const p1 = request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();
    const p2 = request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    // Wait for EXACTLY the first of [p1, p2] to settle.
    // The winner cannot settle (parked at preFetchHook before fetch).
    // Only the loser (409, never reaches the hook) can settle first.
    const loserRes = await Promise.race([p1, p2]);

    // ── "Both commits done, zero fetches dispatched" checkpoint ─────────────
    // At this exact moment:
    //   • W's transaction committed (FOR UPDATE guarantee: W ran before L)
    //   • L's transaction committed (L returned 409 from inside the tx)
    //   • W is parked at preFetchHook — fetch has NOT been dispatched yet
    //   • L never reached the hook or the fetch call
    // This is the "both DB commits before either T-Bank fetch" state.
    // ─────────────────────────────────────────────────────────────────────────

    // The first settler must be the loser's 409.
    expect(loserRes.status).toBe(409);

    // fetch has NOT been called yet — the winner is still parked before it.
    expect(fetchCallCount).toBe(0);

    // DB must contain exactly one pending row with no URL (W's committed row).
    // A dedup failure would show two pending rows here.
    const rowsMidFlight = await db
      .select({
        id: paymentsTable.id,
        status: paymentsTable.status,
        paymentUrl: paymentsTable.paymentUrl,
      })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(rowsMidFlight.length).toBe(1);
    expect(rowsMidFlight[0].status).toBe("pending");
    expect(rowsMidFlight[0].paymentUrl).toBeNull();

    // Release the hook: W proceeds to dispatch fetch → gets URL → returns 200.
    releasePreFetchHook();
    const [res1, res2] = await Promise.all([p1, p2]);

    vi.unstubAllGlobals();
    _testHooks.preFetchHook = null;

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // fetch called exactly once (by the winner only).
    expect(fetchCallCount).toBe(1);

    // Exactly one row in the final state — no ghost duplicates.
    const finalRows = await db
      .select({ id: paymentsTable.id, status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(finalRows.length).toBe(1);
    expect(finalRows[0].status).toBe("pending");
  });
});

describe("POST /api/payments/init — happy path", () => {
  let userId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = "test-terminal-key";
    process.env.TBANK_SECRET_KEY = "test-secret-key";
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const email = `happy-path-${Date.now()}@example.com`;
    userId = await createTestUser(email);
    authToken = makeAuthToken(userId, email);
  });

  afterAll(async () => {
    await deleteUserAndPayments(userId);
  });

  it("no existing pending payment → creates new row and returns paymentUrl", async () => {
    const expectedUrl = "https://securepay.tinkoff.ru/pay/happy-1";
    mockFetch(expectedUrl);

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(200);
    expect(res.body.paymentUrl).toBe(expectedUrl);
    expect(res.body.orderId).toMatch(/^order_/);

    const payments = await db
      .select({ status: paymentsTable.status, paymentUrl: paymentsTable.paymentUrl })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(payments).toHaveLength(1);
    expect(payments[0].status).toBe("pending");
    expect(payments[0].paymentUrl).toBe(expectedUrl);
  });
});

describe("POST /api/payments/init — pending with stored URL (dedup invalidation)", () => {
  let userId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = "test-terminal-key";
    process.env.TBANK_SECRET_KEY = "test-secret-key";
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const email = `dedup-url-${Date.now()}@example.com`;
    userId = await createTestUser(email);
    authToken = makeAuthToken(userId, email);
  });

  afterAll(async () => {
    await deleteUserAndPayments(userId);
  });

  afterEach(async () => {
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
  });

  it("cancelTBankPayment is called with the stale row's tBankPaymentId before the new Init call", async () => {
    const stalePaymentId = "pay-stale-tbank-36abc";
    const oldOrderId = `order_stale_cancel_${Date.now()}`;

    await db.insert(paymentsTable).values({
      userId,
      orderId: oldOrderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      paymentUrl: "https://securepay.tinkoff.ru/pay/stale-url-with-id",
      tBankPaymentId: stalePaymentId,
    });

    const callLog: { url: string; body: Record<string, unknown> }[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, opts?: RequestInit) => {
        const body = JSON.parse((opts?.body as string) ?? "{}") as Record<string, unknown>;
        callLog.push({ url, body });
        return {
          json: async () => ({
            Success: true,
            PaymentURL: "https://securepay.tinkoff.ru/pay/new-after-cancel",
            PaymentId: "pay-new-after-cancel",
          }),
        };
      }),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(200);

    // Two fetch calls must have been made: Cancel (for the stale row) then Init (for the new row).
    expect(callLog).toHaveLength(2);

    // First call is the fire-and-forget Cancel — it must carry the stale row's PaymentId.
    expect(callLog[0].url).toContain("/Cancel");
    expect(callLog[0].body.PaymentId).toBe(stalePaymentId);

    // Second call is the Init for the fresh payment.
    expect(callLog[1].url).toContain("/Init");
  });

  it("existing pending row with stored URL is marked fail and a fresh Init is issued", async () => {
    const oldOrderId = `order_old_${Date.now()}_aabb`;

    await db.insert(paymentsTable).values({
      userId,
      orderId: oldOrderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      paymentUrl: "https://securepay.tinkoff.ru/pay/old-stale-url",
    });

    const newUrl = "https://securepay.tinkoff.ru/pay/fresh-1";
    let fetchCallCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        fetchCallCount++;
        return {
          json: async () => ({
            Success: true,
            PaymentURL: newUrl,
            PaymentId: "pay-fresh-1",
          }),
        };
      }),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(200);
    expect(res.body.paymentUrl).toBe(newUrl);

    expect(fetchCallCount).toBe(1);

    const [oldRow] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, oldOrderId));

    expect(oldRow.status).toBe("fail");

    const allRows = await db
      .select({ status: paymentsTable.status, paymentUrl: paymentsTable.paymentUrl })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    const pendingRows = allRows.filter(r => r.status === "pending");
    expect(pendingRows).toHaveLength(1);
    expect(pendingRows[0].paymentUrl).toBe(newUrl);
  });

  it("stale row with paymentUrl but no tBankPaymentId is marked fail and no Cancel call is made", async () => {
    const oldOrderId = `order_no_tbank_id_${Date.now()}`;

    await db.insert(paymentsTable).values({
      userId,
      orderId: oldOrderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      paymentUrl: "https://securepay.tinkoff.ru/pay/stale-no-tbank-id",
      tBankPaymentId: null,
    });

    const callLog: { url: string; body: Record<string, unknown> }[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, opts?: RequestInit) => {
        const body = JSON.parse((opts?.body as string) ?? "{}") as Record<string, unknown>;
        callLog.push({ url, body });
        return {
          json: async () => ({
            Success: true,
            PaymentURL: "https://securepay.tinkoff.ru/pay/new-after-no-id",
            PaymentId: "pay-new-after-no-id",
          }),
        };
      }),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(200);

    // Exactly one fetch call: the Init for the fresh payment. No Cancel.
    expect(callLog).toHaveLength(1);
    expect(callLog[0].url).toContain("/Init");

    const [oldRow] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, oldOrderId));

    expect(oldRow.status).toBe("fail");
  });

  it("Cancel is fired for every stale row when two pending rows with URLs exist", async () => {
    const staleId1 = "pay-stale-multi-1";
    const staleId2 = "pay-stale-multi-2";

    await db.insert(paymentsTable).values([
      {
        userId,
        orderId: `order_stale_multi_1_${Date.now()}`,
        amount: 29900,
        currency: "RUB",
        status: "pending",
        paymentUrl: "https://securepay.tinkoff.ru/pay/stale-multi-1",
        tBankPaymentId: staleId1,
      },
      {
        userId,
        orderId: `order_stale_multi_2_${Date.now()}`,
        amount: 29900,
        currency: "RUB",
        status: "pending",
        paymentUrl: "https://securepay.tinkoff.ru/pay/stale-multi-2",
        tBankPaymentId: staleId2,
      },
    ]);

    const callLog: { url: string; body: Record<string, unknown> }[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, opts?: RequestInit) => {
        const body = JSON.parse((opts?.body as string) ?? "{}") as Record<string, unknown>;
        callLog.push({ url, body });
        return {
          json: async () => ({
            Success: true,
            PaymentURL: "https://securepay.tinkoff.ru/pay/new-after-multi-cancel",
            PaymentId: "pay-new-after-multi-cancel",
          }),
        };
      }),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(200);

    // Three fetch calls total: Cancel×2 (one per stale row) + Init×1.
    expect(callLog).toHaveLength(3);

    // The first two calls must be Cancels carrying the two stale PaymentIds (order may vary).
    const cancelCalls = callLog.filter(c => c.url.includes("/Cancel"));
    const initCalls = callLog.filter(c => c.url.includes("/Init"));

    expect(cancelCalls).toHaveLength(2);
    expect(initCalls).toHaveLength(1);

    const cancelledIds = cancelCalls.map(c => c.body.PaymentId as string);
    expect(cancelledIds).toContain(staleId1);
    expect(cancelledIds).toContain(staleId2);

    // Both Cancel calls must appear before the Init call in the log.
    const initIndex = callLog.findIndex(c => c.url.includes("/Init"));
    const cancelIndices = callLog
      .map((c, i) => (c.url.includes("/Cancel") ? i : -1))
      .filter(i => i !== -1);
    for (const ci of cancelIndices) {
      expect(ci).toBeLessThan(initIndex);
    }
  });

  it("mixed stale rows (one with tBankPaymentId, one without) — both marked fail, exactly one Cancel, Init succeeds", async () => {
    const stalePaymentId = "pay-stale-mixed-with-id";
    const orderWithId = `order_mixed_with_id_${Date.now()}`;
    const orderWithoutId = `order_mixed_no_id_${Date.now()}`;

    await db.insert(paymentsTable).values([
      {
        userId,
        orderId: orderWithId,
        amount: 29900,
        currency: "RUB",
        status: "pending",
        paymentUrl: "https://securepay.tinkoff.ru/pay/stale-mixed-has-id",
        tBankPaymentId: stalePaymentId,
      },
      {
        userId,
        orderId: orderWithoutId,
        amount: 29900,
        currency: "RUB",
        status: "pending",
        paymentUrl: "https://securepay.tinkoff.ru/pay/stale-mixed-no-id",
        tBankPaymentId: null,
      },
    ]);

    const callLog: { url: string; body: Record<string, unknown> }[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, opts?: RequestInit) => {
        const body = JSON.parse((opts?.body as string) ?? "{}") as Record<string, unknown>;
        callLog.push({ url, body });
        return {
          json: async () => ({
            Success: true,
            PaymentURL: "https://securepay.tinkoff.ru/pay/new-after-mixed",
            PaymentId: "pay-new-after-mixed",
          }),
        };
      }),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(200);

    // Exactly two fetch calls: one Cancel (for the row that has a PaymentId) + one Init.
    // The null-PaymentId row must NOT trigger a Cancel call.
    expect(callLog).toHaveLength(2);

    const cancelCalls = callLog.filter(c => c.url.includes("/Cancel"));
    const initCalls = callLog.filter(c => c.url.includes("/Init"));

    expect(cancelCalls).toHaveLength(1);
    expect(initCalls).toHaveLength(1);

    // The single Cancel must carry the stale row's PaymentId, not the null one.
    expect(cancelCalls[0].body.PaymentId).toBe(stalePaymentId);

    // Cancel must precede Init.
    const cancelIndex = callLog.findIndex(c => c.url.includes("/Cancel"));
    const initIndex = callLog.findIndex(c => c.url.includes("/Init"));
    expect(cancelIndex).toBeLessThan(initIndex);

    // Both stale rows must be marked fail.
    const staleRows = await db
      .select({ orderId: paymentsTable.orderId, status: paymentsTable.status })
      .from(paymentsTable)
      .where(
        and(
          eq(paymentsTable.userId, userId),
          inArray(paymentsTable.orderId, [orderWithId, orderWithoutId]),
        ),
      );

    expect(staleRows).toHaveLength(2);
    for (const row of staleRows) {
      expect(row.status).toBe("fail");
    }

    // The fresh payment row is the only pending one.
    const allRows = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    const pendingRows = allRows.filter(r => r.status === "pending");
    expect(pendingRows).toHaveLength(1);
  });

  it("first Cancel call throws — both stale rows still marked fail and Init succeeds", async () => {
    const staleId1 = "pay-stale-cancel-throw-1";
    const staleId2 = "pay-stale-cancel-throw-2";
    const orderId1 = `order_cancel_throw_1_${Date.now()}`;
    const orderId2 = `order_cancel_throw_2_${Date.now()}`;

    await db.insert(paymentsTable).values([
      {
        userId,
        orderId: orderId1,
        amount: 29900,
        currency: "RUB",
        status: "pending",
        paymentUrl: "https://securepay.tinkoff.ru/pay/stale-cancel-throw-1",
        tBankPaymentId: staleId1,
      },
      {
        userId,
        orderId: orderId2,
        amount: 29900,
        currency: "RUB",
        status: "pending",
        paymentUrl: "https://securepay.tinkoff.ru/pay/stale-cancel-throw-2",
        tBankPaymentId: staleId2,
      },
    ]);

    const cancelAttempts: string[] = [];
    let cancelCallCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, opts?: RequestInit) => {
        if ((url as string).includes("/Cancel")) {
          cancelCallCount++;
          const body = JSON.parse((opts?.body as string) ?? "{}") as Record<string, unknown>;
          cancelAttempts.push(body.PaymentId as string);
          if (cancelCallCount === 1) {
            throw new Error("Simulated network error on first Cancel");
          }
          return { json: async () => ({ Success: true }) };
        }
        // /Init succeeds
        return {
          json: async () => ({
            Success: true,
            PaymentURL: "https://securepay.tinkoff.ru/pay/new-after-partial-cancel-fail",
            PaymentId: "pay-new-after-partial-cancel-fail",
          }),
        };
      }),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    // Allow the fire-and-forget Cancel microtasks to settle before inspecting the call log.
    await new Promise(resolve => setTimeout(resolve, 50));

    vi.unstubAllGlobals();

    // Init must succeed despite the first Cancel throwing.
    expect(res.status).toBe(200);
    expect(res.body.paymentUrl).toContain("new-after-partial-cancel-fail");

    // Both Cancel calls must have been attempted — the loop is not aborted by the first throw.
    expect(cancelAttempts).toHaveLength(2);
    expect(cancelAttempts).toContain(staleId1);
    expect(cancelAttempts).toContain(staleId2);

    // Both stale rows must be marked fail in the DB (this happens inside the transaction,
    // independently of the Cancel network calls).
    const staleRows = await db
      .select({ orderId: paymentsTable.orderId, status: paymentsTable.status })
      .from(paymentsTable)
      .where(
        and(
          eq(paymentsTable.userId, userId),
          inArray(paymentsTable.orderId, [orderId1, orderId2]),
        ),
      );

    expect(staleRows).toHaveLength(2);
    for (const row of staleRows) {
      expect(row.status).toBe("fail");
    }

    // The fresh payment row is the only pending one.
    const allRows = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    const pendingRows = allRows.filter(r => r.status === "pending");
    expect(pendingRows).toHaveLength(1);
  });

  it("Cancel fetch throwing — req.log.error is called with the thrown error and tBankPaymentId", async () => {
    const stalePaymentId = "pay-stale-cancel-log-err";
    const oldOrderId = `order_cancel_log_err_${Date.now()}`;

    await db.insert(paymentsTable).values({
      userId,
      orderId: oldOrderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      paymentUrl: "https://securepay.tinkoff.ru/pay/stale-log-err",
      tBankPaymentId: stalePaymentId,
    });

    const cancelError = new Error("simulated Cancel network failure");

    // Capture the child logger that pino-http attaches to req.log so we can
    // verify that its error method is called when the Cancel fetch throws.
    let errorSpy: ReturnType<typeof vi.spyOn> | null = null;
    const origChild = logger.child.bind(logger);
    vi.spyOn(logger, "child").mockImplementation((bindings, options?) => {
      const child = origChild(bindings, options as Parameters<typeof logger.child>[1]);
      errorSpy = vi.spyOn(child, "error");
      return child;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/Cancel")) throw cancelError;
        return {
          json: async () => ({
            Success: true,
            PaymentURL: "https://securepay.tinkoff.ru/pay/new-after-log-err",
            PaymentId: "pay-new-after-log-err",
          }),
        };
      }),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    // Wait for the fire-and-forget cancel to settle before asserting on the logger.
    await Promise.all(_testHooks.lastCancelPromises);

    // Assert before restoring mocks so spy call records are still intact.
    expect(res.status).toBe(200);
    expect(errorSpy).not.toBeNull();
    expect(errorSpy!).toHaveBeenCalledWith(
      { tBankPaymentId: stalePaymentId, err: cancelError },
      "TBank Cancel request failed",
    );

    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("Cancel Success=false response — req.log.error is called with tBankPaymentId and data", async () => {
    const stalePaymentId = "pay-stale-cancel-success-false";
    const oldOrderId = `order_cancel_success_false_${Date.now()}`;

    await db.insert(paymentsTable).values({
      userId,
      orderId: oldOrderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      paymentUrl: "https://securepay.tinkoff.ru/pay/stale-success-false",
      tBankPaymentId: stalePaymentId,
    });

    const cancelResponseData = { Success: false, ErrorCode: "9999", Message: "Simulated failure" };

    // Capture the child logger that pino-http attaches to req.log so we can
    // verify that its error method is called when the Cancel response has Success=false.
    let errorSpy: ReturnType<typeof vi.spyOn> | null = null;
    const origChild = logger.child.bind(logger);
    vi.spyOn(logger, "child").mockImplementation((bindings, options?) => {
      const child = origChild(bindings, options as Parameters<typeof logger.child>[1]);
      errorSpy = vi.spyOn(child, "error");
      return child;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/Cancel")) {
          return { json: async () => cancelResponseData };
        }
        return {
          json: async () => ({
            Success: true,
            PaymentURL: "https://securepay.tinkoff.ru/pay/new-after-success-false",
            PaymentId: "pay-new-after-success-false",
          }),
        };
      }),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    // Wait for the fire-and-forget cancel to settle before asserting on the logger.
    await Promise.all(_testHooks.lastCancelPromises);

    // Assert before restoring mocks so spy call records are still intact.
    expect(res.status).toBe(200);
    expect(errorSpy).not.toBeNull();
    expect(errorSpy!).toHaveBeenCalledWith(
      { tBankPaymentId: stalePaymentId, data: cancelResponseData },
      "TBank Cancel returned failure",
    );

    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe("POST /api/payments/init — T-Bank Init returns Success=false", () => {
  let userId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = "test-terminal-key";
    process.env.TBANK_SECRET_KEY = "test-secret-key";
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const email = `init-fail-${Date.now()}@example.com`;
    userId = await createTestUser(email);
    authToken = makeAuthToken(userId, email);
  });

  afterAll(async () => {
    await deleteUserAndPayments(userId);
  });

  afterEach(async () => {
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
  });

  it("T-Bank returns Success=false → row immediately marked fail, 502 returned", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        json: async () => ({ Success: false, ErrorCode: "9999", Message: "Отказ" }),
      })),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(502);

    const payments = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(payments).toHaveLength(1);
    expect(payments[0].status).toBe("fail");
  });

  it("T-Bank fetch throws (network error) → row immediately marked fail, 502 returned", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => { throw new Error("ECONNREFUSED"); }),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(502);

    const payments = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(payments).toHaveLength(1);
    expect(payments[0].status).toBe("fail");
  });

  it("after network error (fetch throws) the in-flight lock is cleared and retry succeeds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => { throw new Error("ECONNREFUSED"); }),
    );

    const firstRes = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(firstRes.status).toBe(502);

    const afterFirst = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0].status).toBe("fail");

    const newUrl = "https://securepay.tinkoff.ru/pay/retry-after-network-error";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        json: async () => ({
          Success: true,
          PaymentURL: newUrl,
          PaymentId: "pay-retry-net-1",
        }),
      })),
    );

    const secondRes = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(secondRes.status).toBe(200);
    expect(secondRes.body.paymentUrl).toBe(newUrl);

    const afterSecond = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    const pendingRows = afterSecond.filter(r => r.status === "pending");
    expect(pendingRows).toHaveLength(1);
  });

  it("two parallel retries after a network error create exactly one pending row", async () => {
    // Step 1: fire a request that throws a network error so the row is marked fail.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => { throw new Error("ECONNREFUSED"); }),
    );

    const firstRes = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(firstRes.status).toBe(502);

    const afterFirst = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0].status).toBe("fail");

    // Step 2: two parallel retries — both race to create the next pending row.
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        callCount++;
        const n = callCount;
        return {
          json: async () => ({
            Success: true,
            PaymentURL: `https://securepay.tinkoff.ru/pay/parallel-retry-${n}`,
            PaymentId: `pay-parallel-${n}`,
          }),
        };
      }),
    );

    const [res1, res2] = await Promise.all([
      request(app)
        .post("/api/payments/init")
        .set("Authorization", `Bearer ${authToken}`)
        .send(),
      request(app)
        .post("/api/payments/init")
        .set("Authorization", `Bearer ${authToken}`)
        .send(),
    ]);

    vi.unstubAllGlobals();

    const statuses = [res1.status, res2.status];
    for (const s of statuses) {
      expect([200, 409]).toContain(s);
    }
    expect(statuses).toContain(200);

    const allRows = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    const pendingRows = allRows.filter(r => r.status === "pending");
    expect(pendingRows).toHaveLength(1);
  });

  it("two parallel /payments/init calls where first T-Bank fetch is delayed 200ms create exactly one pending row", async () => {
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        callCount++;
        const n = callCount;
        if (n === 1) {
          await new Promise<void>(resolve => setTimeout(resolve, 200));
        }
        return {
          json: async () => ({
            Success: true,
            PaymentURL: `https://securepay.tinkoff.ru/pay/delayed-${n}`,
            PaymentId: `pay-delayed-${n}`,
          }),
        };
      }),
    );

    const [res1, res2] = await Promise.all([
      request(app)
        .post("/api/payments/init")
        .set("Authorization", `Bearer ${authToken}`)
        .send(),
      request(app)
        .post("/api/payments/init")
        .set("Authorization", `Bearer ${authToken}`)
        .send(),
    ]);

    vi.unstubAllGlobals();

    const statuses = [res1.status, res2.status];
    for (const s of statuses) {
      expect([200, 409]).toContain(s);
    }
    expect(statuses).toContain(200);

    const payments = await db
      .select({ id: paymentsTable.id, status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(payments.length).toBe(1);
  });

  it("after Success=false the unique in-flight index allows an immediate retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        json: async () => ({ Success: false, ErrorCode: "9999", Message: "Отказ" }),
      })),
    );

    const firstRes = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(firstRes.status).toBe(502);

    const afterFirst = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0].status).toBe("fail");

    const newUrl = "https://securepay.tinkoff.ru/pay/retry-after-fail";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        json: async () => ({
          Success: true,
          PaymentURL: newUrl,
          PaymentId: "pay-retry-1",
        }),
      })),
    );

    const secondRes = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(secondRes.status).toBe(200);
    expect(secondRes.body.paymentUrl).toBe(newUrl);

    const afterSecond = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    const pendingRows = afterSecond.filter(r => r.status === "pending");
    expect(pendingRows).toHaveLength(1);
  });
});

describe("POST /api/payments/init — in-flight guard", () => {
  let userId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = "test-terminal-key";
    process.env.TBANK_SECRET_KEY = "test-secret-key";
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const email = `in-flight-${Date.now()}@example.com`;
    userId = await createTestUser(email);
    authToken = makeAuthToken(userId, email);
  });

  afterAll(async () => {
    await deleteUserAndPayments(userId);
  });

  afterEach(async () => {
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
  });

  it("pending row with no URL created within 2 min → returns 409", async () => {
    const inFlightOrderId = `order_inflight_${Date.now()}_ccdd`;

    await db.insert(paymentsTable).values({
      userId,
      orderId: inFlightOrderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      paymentUrl: null,
    });

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/уже создаётся/i);

    expect(fetchSpy).not.toHaveBeenCalled();

    const [row] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, inFlightOrderId));

    expect(row.status).toBe("pending");
  });

  it("pending row with no URL created more than 2 min ago → stale row marked fail and new Init issued", async () => {
    const staleTime = new Date(Date.now() - 3 * 60 * 1000);
    const staleOrderId = `order_stale_${Date.now()}_eeff`;

    await db.insert(paymentsTable).values({
      userId,
      orderId: staleOrderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      paymentUrl: null,
      createdAt: staleTime,
    });

    const newUrl = "https://securepay.tinkoff.ru/pay/after-stale";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        json: async () => ({
          Success: true,
          PaymentURL: newUrl,
          PaymentId: "pay-after-stale",
        }),
      })),
    );

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    vi.unstubAllGlobals();

    expect(res.status).toBe(200);
    expect(res.body.paymentUrl).toBe(newUrl);

    const [staleRow] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, staleOrderId));

    expect(staleRow.status).toBe("fail");
  });
});

describe("POST /api/payments/callback — signature verification", () => {
  const SECRET_KEY = "test-secret-key";
  const TERMINAL_KEY = "test-terminal-key";

  let userId: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = TERMINAL_KEY;
    process.env.TBANK_SECRET_KEY = SECRET_KEY;
    process.env.TBANK_API_URL = "https://test-tbank.invalid";
    // Fire the deferred downgrade immediately in tests so assertions don't have to wait 5 s.
    process.env.REFUND_DOWNGRADE_DELAY_MS = "0";

    const email = `cb-sig-${Date.now()}@example.com`;
    const [user] = await db
      .insert(usersTable)
      .values({ email, passwordHash: "irrelevant" })
      .returning({ id: usersTable.id });
    userId = user.id;
  });

  afterAll(async () => {
    delete process.env.REFUND_DOWNGRADE_DELAY_MS;
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
  });

  afterEach(async () => {
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "free", subscriptionExpiresAt: null })
      .where(eq(usersTable.id, userId));
  });

  it("valid CONFIRMED callback → payment set to success, user subscriptionStatus set to active", async () => {
    const orderId = `order_cb_confirmed_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
    });

    const body = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY);

    const res = await request(app)
      .post("/api/payments/callback")
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [payment] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));

    expect(payment.status).toBe("success");

    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("active");
  });

  it("callback with wrong Token → 400, no DB changes", async () => {
    const orderId = `order_cb_badsig_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
    });

    const body = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY);
    body.Token = "0000000000000000000000000000000000000000000000000000000000000000";

    const res = await request(app)
      .post("/api/payments/callback")
      .send(body);

    expect(res.status).toBe(400);

    const [payment] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));

    expect(payment.status).toBe("pending");

    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
  });

  it("callback with missing Token → 400, no DB changes", async () => {
    const orderId = `order_cb_notoken_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
    });

    const body = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY);
    delete body.Token;

    const res = await request(app)
      .post("/api/payments/callback")
      .send(body);

    expect(res.status).toBe(400);

    const [payment] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));

    expect(payment.status).toBe("pending");
  });

  it("valid REJECTED callback → payment set to fail, subscription unchanged", async () => {
    const orderId = `order_cb_rejected_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
    });

    const body = makeCallbackBody(orderId, "REJECTED", false, SECRET_KEY, TERMINAL_KEY);

    const res = await request(app)
      .post("/api/payments/callback")
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [payment] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));

    expect(payment.status).toBe("fail");

    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
  });

  it("valid REFUNDED callback → payment set to refunded, subscriptionStatus downgraded to free", async () => {
    const orderId = `order_cb_refunded_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
    });

    await db
      .update(usersTable)
      .set({
        subscriptionStatus: "active",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      })
      .where(eq(usersTable.id, userId));

    const body = makeCallbackBody(orderId, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY);

    const res = await request(app)
      .post("/api/payments/callback")
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [payment] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));

    expect(payment.status).toBe("refunded");

    // With REFUND_DOWNGRADE_DELAY_MS=0 the setTimeout fires on the next event-loop tick;
    // give the async DB update inside the callback a moment to complete.
    await new Promise((r) => setTimeout(r, 300));

    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus, subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
    expect(user.subscriptionExpiresAt).toBeNull();
  });

  it("REFUNDED callback for old order does not clobber a newer active subscription", async () => {
    const oldOrderId = `order_cb_refunded_old_${Date.now()}`;
    const newOrderId = `order_cb_success_new_${Date.now()}`;

    await db.insert(paymentsTable).values({
      userId,
      orderId: oldOrderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
    });

    await new Promise((r) => setTimeout(r, 5));

    await db.insert(paymentsTable).values({
      userId,
      orderId: newOrderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
    });

    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "active", subscriptionExpiresAt: expiresAt })
      .where(eq(usersTable.id, userId));

    const body = makeCallbackBody(oldOrderId, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY);

    const res = await request(app)
      .post("/api/payments/callback")
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [oldPayment] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, oldOrderId));

    expect(oldPayment.status).toBe("refunded");

    // With REFUND_DOWNGRADE_DELAY_MS=0 the deferred downgrade fires on the next event-loop
    // tick. We must wait here so the async DB check inside the setTimeout has time to complete
    // before we assert. The subscription should remain "active" because the deferred logic
    // finds a newer successful payment (newOrderId) and skips the downgrade.
    await new Promise((r) => setTimeout(r, 300));

    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus, subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("active");
    expect(user.subscriptionExpiresAt).not.toBeNull();
  });

  it("PARTIAL_REFUNDED callback → payment set to refunded, subscription stays active", async () => {
    const orderId = `order_cb_partial_refunded_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
    });

    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await db
      .update(usersTable)
      .set({
        subscriptionStatus: "active",
        subscriptionExpiresAt: expiresAt,
      })
      .where(eq(usersTable.id, userId));

    const body = makeCallbackBody(orderId, "PARTIAL_REFUNDED", true, SECRET_KEY, TERMINAL_KEY);

    const res = await request(app)
      .post("/api/payments/callback")
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [payment] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));

    expect(payment.status).toBe("refunded");

    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus, subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("active");
    expect(user.subscriptionExpiresAt).not.toBeNull();
  });

  it("valid REVERSED callback → payment set to refunded, subscriptionStatus downgraded to free", async () => {
    const orderId = `order_cb_reversed_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
    });

    await db
      .update(usersTable)
      .set({
        subscriptionStatus: "active",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      })
      .where(eq(usersTable.id, userId));

    const body = makeCallbackBody(orderId, "REVERSED", true, SECRET_KEY, TERMINAL_KEY);

    const res = await request(app)
      .post("/api/payments/callback")
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [payment] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));

    expect(payment.status).toBe("refunded");

    // With REFUND_DOWNGRADE_DELAY_MS=0 the setTimeout fires on the next event-loop tick;
    // give the async DB update inside the callback a moment to complete.
    await new Promise((r) => setTimeout(r, 300));

    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus, subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
    expect(user.subscriptionExpiresAt).toBeNull();
  });

  it("stale CONFIRMED for older pending payment arrives after newer refund downgraded user → subscription stays free", async () => {
    const olderOrderId = `order_older_pending_${Date.now()}`;
    const newerOrderId = `order_newer_refunded_${Date.now()}`;

    // Insert older payment A in "pending" state (never marked refunded in the DB)
    const olderTime = new Date(Date.now() - 10_000);
    await db.insert(paymentsTable).values({
      userId,
      orderId: olderOrderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      createdAt: olderTime,
    });

    // A small gap to ensure createdAt ordering is unambiguous
    await new Promise((r) => setTimeout(r, 5));

    // Insert newer payment B as "success" (it was confirmed)
    await db.insert(paymentsTable).values({
      userId,
      orderId: newerOrderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
    });

    // Set user as active (as if the CONFIRMED for B already ran)
    await db
      .update(usersTable)
      .set({
        subscriptionStatus: "active",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      })
      .where(eq(usersTable.id, userId));

    // Refund payment B → deferred downgrade fires → user becomes free
    const refundBody = makeCallbackBody(newerOrderId, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY, "pay-newer-refunded");
    const refundRes = await request(app).post("/api/payments/callback").send(refundBody);
    expect(refundRes.status).toBe(200);
    expect(refundRes.body.ok).toBe(true);

    // Wait for the deferred downgrade (REFUND_DOWNGRADE_DELAY_MS=0)
    await new Promise((r) => setTimeout(r, 300));

    const [afterRefund] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus })
      .from(usersTable)
      .where(eq(usersTable.id, userId));
    expect(afterRefund.subscriptionStatus).toBe("free");

    // Now a stale CONFIRMED callback arrives for older payment A (still "pending" in DB)
    const staleConfirmedBody = makeCallbackBody(olderOrderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY, "pay-older-stale");
    const staleRes = await request(app).post("/api/payments/callback").send(staleConfirmedBody);

    expect(staleRes.status).toBe(200);
    expect(staleRes.body.ok).toBe(true);

    // Subscription must stay "free" — the stale callback must NOT re-activate it
    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus, subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
    expect(user.subscriptionExpiresAt).toBeNull();
  });

  it("out-of-order callbacks: REFUNDED arrives first then CONFIRMED → subscription stays free", async () => {
    const orderId = `order_out_of_order_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
    });

    const refundBody = makeCallbackBody(orderId, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY);
    const refundRes = await request(app)
      .post("/api/payments/callback")
      .send(refundBody);

    expect(refundRes.status).toBe(200);
    expect(refundRes.body.ok).toBe(true);

    const [afterRefund] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));

    expect(afterRefund.status).toBe("refunded");

    await new Promise((r) => setTimeout(r, 300));

    const confirmedBody = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY);
    const confirmedRes = await request(app)
      .post("/api/payments/callback")
      .send(confirmedBody);

    expect(confirmedRes.status).toBe(200);
    expect(confirmedRes.body.ok).toBe(true);

    const [afterConfirmed] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));

    expect(afterConfirmed.status).toBe("refunded");

    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
    expect(user.subscriptionExpiresAt).toBeNull();
  });

  it("mid-refund race: CONFIRMED arrives after REFUNDED updates DB but before deferred downgrade fires → subscription stays free", async () => {
    const orderId = `order_mid_refund_race_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
    });

    await db
      .update(usersTable)
      .set({
        subscriptionStatus: "active",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      })
      .where(eq(usersTable.id, userId));

    // Step 1: Send REFUNDED — the handler updates payment row to "refunded" and schedules the
    // deferred downgrade via setTimeout. We do NOT await the downgrade here.
    const refundBody = makeCallbackBody(orderId, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY, "pay-race-refund");
    const refundRes = await request(app).post("/api/payments/callback").send(refundBody);
    expect(refundRes.status).toBe(200);
    expect(refundRes.body.ok).toBe(true);

    // Verify the payment row is already "refunded" in the DB — the guard can now fire.
    const [afterRefund] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));
    expect(afterRefund.status).toBe("refunded");

    // Step 2: Immediately (without waiting for the deferred downgrade to fire) send CONFIRMED
    // for the same order. This is the race window: the payment row is "refunded" but
    // subscriptionStatus may not yet be downgraded.
    const confirmedBody = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY, "pay-race-confirm");
    const confirmedRes = await request(app).post("/api/payments/callback").send(confirmedBody);
    expect(confirmedRes.status).toBe(200);
    expect(confirmedRes.body.ok).toBe(true);

    // The guard (payment.status === "refunded") must have blocked the CONFIRMED path —
    // payment row must remain "refunded", not flipped back to "success".
    const [afterConfirmed] = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.orderId, orderId));
    expect(afterConfirmed.status).toBe("refunded");

    // Step 3: Let the deferred downgrade complete (REFUND_DOWNGRADE_DELAY_MS=0 in this suite).
    await new Promise((r) => setTimeout(r, 300));

    // Step 4: Subscription must be "free" — the CONFIRMED callback must not have re-activated it.
    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
    expect(user.subscriptionExpiresAt).toBeNull();
  });

  it("renew after refund: subscriptionExpiresAt is ~30 days from now, not from old expiry", async () => {
    const orderIdA = `order_renew_after_refund_a_${Date.now()}`;
    const orderIdB = `order_renew_after_refund_b_${Date.now()}`;

    // Payment A: succeeded 20 days ago, old expiry was 10 days in the future
    const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
    const oldExpiry = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);

    await db.insert(paymentsTable).values({
      userId,
      orderId: orderIdA,
      amount: 29900,
      currency: "RUB",
      status: "success",
      createdAt: twentyDaysAgo,
    });

    await db
      .update(usersTable)
      .set({ subscriptionStatus: "active", subscriptionExpiresAt: oldExpiry })
      .where(eq(usersTable.id, userId));

    // Step 1: Refund payment A → deferred downgrade fires, user becomes free
    const refundBody = makeCallbackBody(orderIdA, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY);
    const refundRes = await request(app).post("/api/payments/callback").send(refundBody);
    expect(refundRes.status).toBe(200);

    await new Promise((r) => setTimeout(r, 300));

    const [afterRefund] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus, subscriptionExpiresAt: usersTable.subscriptionExpiresAt })
      .from(usersTable)
      .where(eq(usersTable.id, userId));
    expect(afterRefund.subscriptionStatus).toBe("free");
    expect(afterRefund.subscriptionExpiresAt).toBeNull();

    // Step 2: User re-subscribes — insert a new pending payment B
    const beforeConfirm = Date.now();
    await db.insert(paymentsTable).values({
      userId,
      orderId: orderIdB,
      amount: 29900,
      currency: "RUB",
      status: "pending",
    });

    // Step 3: CONFIRMED callback for payment B
    const confirmBody = makeCallbackBody(orderIdB, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY, "pay-renew-b");
    const confirmRes = await request(app).post("/api/payments/callback").send(confirmBody);
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.ok).toBe(true);

    // Step 4: Verify expiry is ~30 days from now, NOT from the old expiry
    const [afterRenew] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(afterRenew.subscriptionStatus).toBe("active");
    expect(afterRenew.subscriptionExpiresAt).not.toBeNull();

    const expiresMs = afterRenew.subscriptionExpiresAt!.getTime();
    const expectedMin = beforeConfirm + 29 * 24 * 60 * 60 * 1000;
    const expectedMax = Date.now() + 31 * 24 * 60 * 60 * 1000;

    expect(expiresMs).toBeGreaterThanOrEqual(expectedMin);
    expect(expiresMs).toBeLessThanOrEqual(expectedMax);

    // Must NOT be close to the old expiry (which was only 10 days out)
    const fifteenDaysFromNow = Date.now() + 15 * 24 * 60 * 60 * 1000;
    expect(expiresMs).toBeGreaterThan(fifteenDaysFromNow);
  });

  it("re-subscription after refund: CONFIRMED for old pending payment is allowed (and activates user) when a newer success exists after the refund", async () => {
    // Three-payment sequence that exercises BOTH guard queries:
    //
    //  P (pending, oldest, t=-15d)  ← the CONFIRMED callback targets this payment
    //  R (refunded,        t=-10d)  ← guard's first query finds this (newer than P)
    //  S (success,         t=-5d)   ← guard's second query finds this (newer than R)
    //
    // User starts "free" so the only way they end up "active" is if the guard allows
    // the subscription update to run. If the guard incorrectly blocked, user stays "free".
    // This makes the assertion discriminating: it will fail if the second-query branch breaks.

    const orderIdP = `order_resub_guard_p_${Date.now()}`;
    const orderIdR = `order_resub_guard_r_${Date.now()}`;
    const orderIdS = `order_resub_guard_s_${Date.now()}`;

    const fifteenDaysAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
    const tenDaysAgo     = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const fiveDaysAgo    = new Date(Date.now() -  5 * 24 * 60 * 60 * 1000);

    // Payment P: old pending payment — guard will look for refunds NEWER than this
    await db.insert(paymentsTable).values({
      userId,
      orderId: orderIdP,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      createdAt: fifteenDaysAgo,
    });

    // Payment R: refunded, newer than P → guard's first query finds this (newerRefund = R)
    await db.insert(paymentsTable).values({
      userId,
      orderId: orderIdR,
      amount: 29900,
      currency: "RUB",
      status: "refunded",
      createdAt: tenDaysAgo,
    });

    // Payment S: success, newer than R → guard's second query finds this (newerSuccessAfterRefund = S)
    // This is the re-subscription payment that happened after the refund.
    await db.insert(paymentsTable).values({
      userId,
      orderId: orderIdS,
      amount: 29900,
      currency: "RUB",
      status: "success",
      createdAt: fiveDaysAgo,
    });

    // User is "free" — downgrade applied after the refund R.
    // IMPORTANT: user starts free so we can assert the guard ALLOWS the subscription update.
    // If the guard incorrectly blocked (returned early), user would remain "free".
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "free", subscriptionExpiresAt: null })
      .where(eq(usersTable.id, userId));

    const beforeCallback = Date.now();

    // CONFIRMED callback arrives for old payment P
    const confirmBody = makeCallbackBody(orderIdP, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY, "pay-resub-guard-p");
    const confirmRes = await request(app).post("/api/payments/callback").send(confirmBody);

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.ok).toBe(true);

    // Guard ran both queries: found R as newerRefund, found S as newerSuccessAfterRefund → ALLOWED.
    // The subscription update must have executed, so user is now "active".
    // If guard had incorrectly blocked (second query missing/broken), user would still be "free".
    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("active");
    expect(user.subscriptionExpiresAt).not.toBeNull();

    // subscriptionExpiresAt must be ~30 days from the callback, not null or stale
    const expiresMs = user.subscriptionExpiresAt!.getTime();
    expect(expiresMs).toBeGreaterThanOrEqual(beforeCallback + 29 * 24 * 60 * 60 * 1000);
    expect(expiresMs).toBeLessThanOrEqual(Date.now()       + 31 * 24 * 60 * 60 * 1000);
  });

  it("cross-user isolation: CONFIRMED for user1's already-refunded payment is blocked even when user2 has a newer success payment", async () => {
    // User 1: payment A is already in "refunded" state in the DB (REFUNDED callback arrived earlier)
    const user1OrderId = `order_cross_user_u1_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId: user1OrderId,
      amount: 29900,
      currency: "RUB",
      status: "refunded",
    });

    // User 2: a separate user whose success payment is newer than user1's refunded payment.
    // This row must NOT influence the guard that applies to user1.
    const user2Email = `cross-user-u2-${Date.now()}@example.com`;
    const [user2Row] = await db
      .insert(usersTable)
      .values({ email: user2Email, passwordHash: "irrelevant" })
      .returning({ id: usersTable.id });
    const userId2 = user2Row.id;

    try {
      // Small delay so user2's payment createdAt is strictly after user1's refunded row.
      await new Promise((r) => setTimeout(r, 10));

      const user2OrderId = `order_cross_user_u2_${Date.now()}`;
      await db.insert(paymentsTable).values({
        userId: userId2,
        orderId: user2OrderId,
        amount: 29900,
        currency: "RUB",
        status: "success",
      });

      await db
        .update(usersTable)
        .set({
          subscriptionStatus: "active",
          subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        })
        .where(eq(usersTable.id, userId2));

      // Send CONFIRMED for user1's already-refunded payment.
      // The guard at `newStatus === "success" && payment.status === "refunded"` must fire and
      // return early — user2's newer success row must not bypass or affect this per-payment check.
      const confirmedBody = makeCallbackBody(
        user1OrderId,
        "CONFIRMED",
        true,
        SECRET_KEY,
        TERMINAL_KEY,
        "pay-cross-user-confirm",
      );
      const res = await request(app).post("/api/payments/callback").send(confirmedBody);

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);

      // User1's payment must remain "refunded" — not flipped back to "success".
      const [user1Payment] = await db
        .select({ status: paymentsTable.status })
        .from(paymentsTable)
        .where(eq(paymentsTable.orderId, user1OrderId));

      expect(user1Payment.status).toBe("refunded");

      // User1's subscription must remain free — the guard blocked the CONFIRMED.
      const [user1] = await db
        .select({
          subscriptionStatus: usersTable.subscriptionStatus,
          subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        })
        .from(usersTable)
        .where(eq(usersTable.id, userId));

      expect(user1.subscriptionStatus).toBe("free");
      expect(user1.subscriptionExpiresAt).toBeNull();

      // User2 must be entirely unaffected by the callback that targeted user1.
      const [user2] = await db
        .select({ subscriptionStatus: usersTable.subscriptionStatus })
        .from(usersTable)
        .where(eq(usersTable.id, userId2));

      expect(user2.subscriptionStatus).toBe("active");
    } finally {
      await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId2));
      await db.delete(usersTable).where(eq(usersTable.id, userId2));
    }
  });

  it("cross-user isolation: user2's newer success payment does not suppress the newerSuccessAfterRefund guard for user1", async () => {
    // Scenario:
    //   P  — user1, pending  (oldest)
    //   A  — user1, refunded (newer than P)
    //   B  — user2, success  (newer than A)
    //
    // CONFIRMED arrives for P. The second guard (newerSuccessAfterRefund query) must be
    // scoped to user1: it should find A as the newerRefund, then NOT find B as a
    // newerSuccessAfterRefund because B belongs to user2 — and therefore block activation.
    // A bug here (missing userId filter) would let B suppress the guard, wrongly activating user1.

    const orderIdP = `order_cu2_p_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId: orderIdP,
      amount: 29900,
      currency: "RUB",
      status: "pending",
    });

    // Small delay so A's createdAt is strictly after P's.
    await new Promise((r) => setTimeout(r, 10));

    const orderIdA = `order_cu2_a_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId: orderIdA,
      amount: 29900,
      currency: "RUB",
      status: "refunded",
    });

    const user2Email = `cross-user2-guard2-${Date.now()}@example.com`;
    const [user2Row] = await db
      .insert(usersTable)
      .values({ email: user2Email, passwordHash: "irrelevant" })
      .returning({ id: usersTable.id });
    const userId2 = user2Row.id;

    try {
      // Small delay so B's createdAt is strictly after A's.
      await new Promise((r) => setTimeout(r, 10));

      const orderIdB = `order_cu2_b_${Date.now()}`;
      await db.insert(paymentsTable).values({
        userId: userId2,
        orderId: orderIdB,
        amount: 29900,
        currency: "RUB",
        status: "success",
      });

      await db
        .update(usersTable)
        .set({
          subscriptionStatus: "active",
          subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        })
        .where(eq(usersTable.id, userId2));

      // Send CONFIRMED for P. The second guard must use only user1-scoped queries,
      // so B (user2's success) must not be found as newerSuccessAfterRefund.
      const confirmedBody = makeCallbackBody(
        orderIdP,
        "CONFIRMED",
        true,
        SECRET_KEY,
        TERMINAL_KEY,
        "pay-cu2-guard2-confirm",
      );
      const res = await request(app).post("/api/payments/callback").send(confirmedBody);

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);

      // P is updated to "success" before the guard fires (the DB write happens first),
      // but the subscription activation is skipped by the early return.
      const [paymentP] = await db
        .select({ status: paymentsTable.status })
        .from(paymentsTable)
        .where(eq(paymentsTable.orderId, orderIdP));

      expect(paymentP.status).toBe("success");

      // User1's subscription must remain "free" — the second guard blocked activation.
      const [user1] = await db
        .select({ subscriptionStatus: usersTable.subscriptionStatus })
        .from(usersTable)
        .where(eq(usersTable.id, userId));

      expect(user1.subscriptionStatus).toBe("free");

      // User2 must be entirely unaffected.
      const [user2] = await db
        .select({ subscriptionStatus: usersTable.subscriptionStatus })
        .from(usersTable)
        .where(eq(usersTable.id, userId2));

      expect(user2.subscriptionStatus).toBe("active");
    } finally {
      await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId2));
      await db.delete(usersTable).where(eq(usersTable.id, userId2));
    }
  });

  it.each([
    { tbankStatus: "REFUNDED",         expectedSubscription: "free",   expectExpiresNull: true  },
    { tbankStatus: "REVERSED",         expectedSubscription: "free",   expectExpiresNull: true  },
    { tbankStatus: "PARTIAL_REFUNDED", expectedSubscription: "active", expectExpiresNull: false },
  ])(
    "refund status routing: $tbankStatus → subscriptionStatus $expectedSubscription",
    async ({ tbankStatus, expectedSubscription, expectExpiresNull }) => {
      const orderId = `order_refund_routing_${tbankStatus}_${Date.now()}`;
      await db.insert(paymentsTable).values({
        userId,
        orderId,
        amount: 29900,
        currency: "RUB",
        status: "success",
      });

      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      await db
        .update(usersTable)
        .set({ subscriptionStatus: "active", subscriptionExpiresAt: expiresAt })
        .where(eq(usersTable.id, userId));

      const body = makeCallbackBody(orderId, tbankStatus, true, SECRET_KEY, TERMINAL_KEY);
      const res = await request(app).post("/api/payments/callback").send(body);

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);

      const [payment] = await db
        .select({ status: paymentsTable.status })
        .from(paymentsTable)
        .where(eq(paymentsTable.orderId, orderId));

      expect(payment.status).toBe("refunded");

      // REFUNDED/REVERSED schedule a deferred downgrade via setTimeout (set to 0 ms in tests
      // via REFUND_DOWNGRADE_DELAY_MS). Give the async DB work inside the callback time to land.
      await new Promise((r) => setTimeout(r, 300));

      const [user] = await db
        .select({
          subscriptionStatus: usersTable.subscriptionStatus,
          subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        })
        .from(usersTable)
        .where(eq(usersTable.id, userId));

      expect(user.subscriptionStatus).toBe(expectedSubscription);
      if (expectExpiresNull) {
        expect(user.subscriptionExpiresAt).toBeNull();
      } else {
        expect(user.subscriptionExpiresAt).not.toBeNull();
      }
    },
  );
});

describe("POST /api/payments/callback — trial-to-paid activation", () => {
  const SECRET_KEY = "test-secret-key";
  const TERMINAL_KEY = "test-terminal-key";

  let userId: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = TERMINAL_KEY;
    process.env.TBANK_SECRET_KEY = SECRET_KEY;
    process.env.TBANK_API_URL = "https://test-tbank.invalid";
    process.env.REFUND_DOWNGRADE_DELAY_MS = "0";

    const email = `trial-to-paid-${Date.now()}@example.com`;
    const [user] = await db
      .insert(usersTable)
      .values({ email, passwordHash: "irrelevant" })
      .returning({ id: usersTable.id });
    userId = user.id;
  });

  afterAll(async () => {
    delete process.env.REFUND_DOWNGRADE_DELAY_MS;
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
  });

  afterEach(async () => {
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "free", subscriptionExpiresAt: null, trialUsed: false })
      .where(eq(usersTable.id, userId));
  });

  it("CONFIRMED webhook while trial is active → subscriptionStatus becomes 'active', expiresAt extends from trial end", async () => {
    // Set up: user is currently on an active 3-day trial
    const trialEnd = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    const orderId = `order_trial_active_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      plan: "monthly",
    });

    const body = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY);
    const res = await request(app).post("/api/payments/callback").send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    // Status must flip to "active" immediately — no gap in Pro access
    expect(user.subscriptionStatus).toBe("active");
    expect(user.subscriptionExpiresAt).not.toBeNull();

    // expiresAt must be ~30 days from the trial end, not from now.
    // Trial ends in ~3 days, so subscription ends in ~33 days from now.
    const expiresMs = user.subscriptionExpiresAt!.getTime();
    const expectedFromTrialEnd = trialEnd.getTime() + 30 * 24 * 60 * 60 * 1000;
    // Allow ±1 minute tolerance for test execution time
    expect(expiresMs).toBeGreaterThanOrEqual(expectedFromTrialEnd - 60_000);
    expect(expiresMs).toBeLessThanOrEqual(expectedFromTrialEnd + 60_000);
  });

  it("CONFIRMED webhook after trial has just expired → subscriptionStatus becomes 'active', expiresAt ~30 days from now", async () => {
    // Set up: trial has expired 1 minute ago; no background job has downgraded the user —
    // subscriptionStatus is still "trial" in the DB, which is the real state at webhook time.
    const trialEnd = new Date(Date.now() - 60_000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    const orderId = `order_trial_expired_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      plan: "monthly",
    });

    const beforeCallback = Date.now();
    const body = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY);
    const res = await request(app).post("/api/payments/callback").send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    // Status must become "active" even though the trial had just expired
    expect(user.subscriptionStatus).toBe("active");
    expect(user.subscriptionExpiresAt).not.toBeNull();

    // expiresAt must be ~30 days from now (baseDate = new Date() since trial already expired)
    const expiresMs = user.subscriptionExpiresAt!.getTime();
    expect(expiresMs).toBeGreaterThanOrEqual(beforeCallback + 29 * 24 * 60 * 60 * 1000);
    expect(expiresMs).toBeLessThanOrEqual(Date.now() + 31 * 24 * 60 * 60 * 1000);
  });

  it("no background downgrade: trial status persists in DB between trial expiry and webhook — status is never silently set to free", async () => {
    // Confirms there is no mechanism that automatically downgrades an expired "trial"
    // to "free" without an explicit webhook. The user's DB state must remain "trial"
    // even after subscriptionExpiresAt has passed, so the webhook can always activate them.
    const trialEnd = new Date(Date.now() - 2 * 60 * 60 * 1000); // expired 2 h ago
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    // Simulate the time gap — no webhook arrives, no cron job runs.
    // Just read the DB to confirm the row is untouched.
    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    // Backend must NOT have auto-downgraded the row — status stays "trial"
    expect(user.subscriptionStatus).toBe("trial");
  });

  it("annual plan: CONFIRMED webhook while trial active → expiresAt extends 360 days from trial end", async () => {
    const trialEnd = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    const orderId = `order_trial_annual_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 290_000,
      currency: "RUB",
      status: "pending",
      plan: "annual",
    });

    const body = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY);
    const res = await request(app).post("/api/payments/callback").send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        subscriptionPlan: usersTable.subscriptionPlan,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("active");
    expect(user.subscriptionPlan).toBe("annual");
    expect(user.subscriptionExpiresAt).not.toBeNull();

    const expiresMs = user.subscriptionExpiresAt!.getTime();
    const expectedFromTrialEnd = trialEnd.getTime() + 360 * 24 * 60 * 60 * 1000;
    expect(expiresMs).toBeGreaterThanOrEqual(expectedFromTrialEnd - 60_000);
    expect(expiresMs).toBeLessThanOrEqual(expectedFromTrialEnd + 60_000);
  });
});

describe("POST /api/payments/init — finally block safety net", () => {
  let userId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = "test-terminal-key";
    process.env.TBANK_SECRET_KEY = TEST_SECRET;
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const email = `safety-net-finally-${Date.now()}@example.com`;
    userId = await createTestUser(email);
    authToken = makeAuthToken(userId, email);
  });

  afterAll(async () => {
    await deleteUserAndPayments(userId);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    _testHooks.preFetchHook = null;
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
  });

  it("finally block marks row fail and user can retry when T-Bank fetch throws and catch-block db.update also throws", async () => {
    // Arrange: T-Bank fetch always throws (network failure)
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("simulated network failure"); }));

    // Spy on db.update:
    //   call #1 — inside the catch block — returns a fake chain that rejects when awaited
    //   call #2 — inside the finally safety-net — delegates to the real implementation
    let dbUpdateCallCount = 0;
    const realUpdate = db.update.bind(db);
    vi.spyOn(db, "update").mockImplementation((...args: Parameters<typeof db.update>) => {
      dbUpdateCallCount++;
      if (dbUpdateCallCount === 1) {
        const failChain = {
          set: () => failChain,
          where: () => Promise.reject(new Error("simulated catch-block DB error")),
        } as unknown as ReturnType<typeof db.update>;
        return failChain;
      }
      return realUpdate(...args);
    });

    // Act
    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    // The route must return 502 (connection error message)
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/платёжн/i);

    // Give the fire-and-forget finally block time to land its DB write
    await new Promise(r => setTimeout(r, 200));

    // The payment row must now be "fail" — rescued by the finally safety-net
    const rows = await db
      .select({ status: paymentsTable.status })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId));

    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe("fail");

    // db.update was called exactly twice: once in catch (threw), once in finally (succeeded)
    expect(dbUpdateCallCount).toBe(2);

    // Restore spies and set up a successful T-Bank mock for the retry
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockFetch();

    // A subsequent /payments/init must succeed — the user is NOT locked in the stale in-flight window
    const retryRes = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    expect(retryRes.status).toBe(200);
    expect(retryRes.body).toHaveProperty("paymentUrl");
  });

  it("returns 502 and emits no unhandled rejection when BOTH the catch-block and finally-block db.update calls throw", async () => {
    // Arrange: T-Bank fetch always throws (network failure)
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("simulated network failure"); }));

    // Spy on db.update:
    //   call #1 — inside the catch block — rejects
    //   call #2 — inside the finally safety-net — also rejects (fire-and-forget, swallowed by .catch())
    let dbUpdateCallCount = 0;
    vi.spyOn(db, "update").mockImplementation((..._args: Parameters<typeof db.update>) => {
      dbUpdateCallCount++;
      const failChain = {
        set: () => failChain,
        where: () => Promise.reject(new Error(`simulated DB error on call #${dbUpdateCallCount}`)),
      } as unknown as ReturnType<typeof db.update>;
      return failChain;
    });

    // Capture any unhandled promise rejections emitted during this test
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandledRejections.push(reason);
    process.on("unhandledRejection", onUnhandled);

    // Act
    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send();

    // Give the fire-and-forget finally .catch() a tick to settle
    await new Promise(r => setTimeout(r, 100));

    process.off("unhandledRejection", onUnhandled);

    // Route must still return 502 with the connection-error message
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/платёжн/i);

    // db.update was attempted twice: once in catch, once in finally (both threw)
    expect(dbUpdateCallCount).toBe(2);

    // No unhandled rejection must have leaked — the finally .catch() swallowed it
    expect(unhandledRejections).toHaveLength(0);
  });
});

describe("POST /api/payments/callback — autoRenew flag", () => {
  const SECRET_KEY = "test-secret-key";
  const TERMINAL_KEY = "test-terminal-key";

  let userId: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = TERMINAL_KEY;
    process.env.TBANK_SECRET_KEY = SECRET_KEY;
    process.env.TBANK_API_URL = "https://test-tbank.invalid";
    process.env.REFUND_DOWNGRADE_DELAY_MS = "0";

    const email = `autorenew-${Date.now()}@example.com`;
    const [user] = await db
      .insert(usersTable)
      .values({ email, passwordHash: "irrelevant", autoRenew: false })
      .returning({ id: usersTable.id });
    userId = user.id;
  });

  afterAll(async () => {
    delete process.env.REFUND_DOWNGRADE_DELAY_MS;
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
  });

  afterEach(async () => {
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "free", subscriptionExpiresAt: null, autoRenew: false })
      .where(eq(usersTable.id, userId));
  });

  it("CONFIRMED callback for new user with autoRenew=false → autoRenew is set to true", async () => {
    // Precondition: user starts with autoRenew explicitly false
    const [before] = await db
      .select({ autoRenew: usersTable.autoRenew })
      .from(usersTable)
      .where(eq(usersTable.id, userId));
    expect(before.autoRenew).toBe(false);

    const orderId = `order_autorenew_first_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      plan: "monthly",
    });

    const body = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY);
    const res = await request(app).post("/api/payments/callback").send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const [user] = await db
      .select({ subscriptionStatus: usersTable.subscriptionStatus, autoRenew: usersTable.autoRenew })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("active");
    expect(user.autoRenew).toBe(true);
  });

  it("repeated CONFIRMED callback for the same order → autoRenew stays true (idempotent)", async () => {
    const orderId = `order_autorenew_idem_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "pending",
      plan: "monthly",
    });

    const body = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY);

    // First callback — activates the subscription and sets autoRenew=true
    const firstRes = await request(app).post("/api/payments/callback").send(body);
    expect(firstRes.status).toBe(200);
    expect(firstRes.body.ok).toBe(true);

    const [afterFirst] = await db
      .select({ autoRenew: usersTable.autoRenew })
      .from(usersTable)
      .where(eq(usersTable.id, userId));
    expect(afterFirst.autoRenew).toBe(true);

    // Second identical callback — handler short-circuits (payment already success), autoRenew must remain true
    const secondRes = await request(app).post("/api/payments/callback").send(body);
    expect(secondRes.status).toBe(200);
    expect(secondRes.body.ok).toBe(true);

    const [afterSecond] = await db
      .select({ autoRenew: usersTable.autoRenew })
      .from(usersTable)
      .where(eq(usersTable.id, userId));
    expect(afterSecond.autoRenew).toBe(true);
  });

  it("REFUNDED callback → after deferred downgrade fires, autoRenew is false in the DB", async () => {
    // Start the user as active with autoRenew=true (as if a previous CONFIRMED ran)
    await db
      .update(usersTable)
      .set({
        subscriptionStatus: "active",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        autoRenew: true,
      })
      .where(eq(usersTable.id, userId));

    const orderId = `order_autorenew_refunded_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
      plan: "monthly",
    });

    const body = makeCallbackBody(orderId, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY);
    const res = await request(app).post("/api/payments/callback").send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    // REFUND_DOWNGRADE_DELAY_MS=0 — wait for the deferred async DB update to land
    await new Promise((r) => setTimeout(r, 300));

    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        autoRenew: usersTable.autoRenew,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
    expect(user.subscriptionExpiresAt).toBeNull();
    // Core assertion: autoRenew must be false after a full refund cancels the subscription
    expect(user.autoRenew).toBe(false);
  });

  it("REVERSED callback → after deferred downgrade fires, autoRenew is false in the DB", async () => {
    // Start the user as active with autoRenew=true
    await db
      .update(usersTable)
      .set({
        subscriptionStatus: "active",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        autoRenew: true,
      })
      .where(eq(usersTable.id, userId));

    const orderId = `order_autorenew_reversed_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
      plan: "monthly",
    });

    const body = makeCallbackBody(orderId, "REVERSED", true, SECRET_KEY, TERMINAL_KEY);
    const res = await request(app).post("/api/payments/callback").send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    // REFUND_DOWNGRADE_DELAY_MS=0 — wait for the deferred async DB update to land
    await new Promise((r) => setTimeout(r, 300));

    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        autoRenew: usersTable.autoRenew,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
    expect(user.subscriptionExpiresAt).toBeNull();
    // Core assertion: autoRenew must be false after a REVERSED cancels the subscription
    expect(user.autoRenew).toBe(false);
  });

  it("REFUNDED callback → after deferred downgrade fires, rebillKey is null in the DB", async () => {
    // Start the user as active with a rebillKey set (as if a previous CONFIRMED with RebillId ran)
    await db
      .update(usersTable)
      .set({
        subscriptionStatus: "active",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        autoRenew: true,
        rebillKey: "rbk-stale-12345",
      })
      .where(eq(usersTable.id, userId));

    const orderId = `order_rebillkey_refunded_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
      plan: "monthly",
    });

    const body = makeCallbackBody(orderId, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY);
    const res = await request(app).post("/api/payments/callback").send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    // REFUND_DOWNGRADE_DELAY_MS=0 — wait for the deferred async DB update to land
    await new Promise((r) => setTimeout(r, 300));

    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        autoRenew: usersTable.autoRenew,
        rebillKey: usersTable.rebillKey,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    expect(user.subscriptionStatus).toBe("free");
    expect(user.subscriptionExpiresAt).toBeNull();
    expect(user.autoRenew).toBe(false);
    // Core assertion: rebillKey must be cleared to prevent a stale key from triggering
    // an unintended auto-charge against a user who is now on the free plan.
    expect(user.rebillKey).toBeNull();
  });

  it("REFUNDED callback for old order does NOT reset autoRenew when a newer success payment exists", async () => {
    // Sequence:
    //   P_old (success, t=-10d) ← REFUNDED callback targets this payment
    //   P_new (success, t=-5d)  ← newer success protects the subscription
    //
    // The deferred downgrade must find P_new and skip the update, so autoRenew stays true.

    const oldOrderId = `order_autorenew_old_${Date.now()}`;
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await db.insert(paymentsTable).values({
      userId,
      orderId: oldOrderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
      createdAt: tenDaysAgo,
    });

    // Small gap so the new payment's createdAt is strictly after the old one
    await new Promise((r) => setTimeout(r, 10));

    const newOrderId = `order_autorenew_new_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId: newOrderId,
      amount: 29900,
      currency: "RUB",
      status: "success",
    });

    // User is active with autoRenew=true — protected by the newer payment
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "active", subscriptionExpiresAt: expiresAt, autoRenew: true })
      .where(eq(usersTable.id, userId));

    // REFUNDED callback arrives for the OLD payment
    const body = makeCallbackBody(oldOrderId, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY);
    const res = await request(app).post("/api/payments/callback").send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    // Wait for the deferred downgrade to run (REFUND_DOWNGRADE_DELAY_MS=0)
    await new Promise((r) => setTimeout(r, 300));

    const [user] = await db
      .select({
        subscriptionStatus: usersTable.subscriptionStatus,
        subscriptionExpiresAt: usersTable.subscriptionExpiresAt,
        autoRenew: usersTable.autoRenew,
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));

    // Subscription must remain active because the newer payment protects it
    expect(user.subscriptionStatus).toBe("active");
    expect(user.subscriptionExpiresAt).not.toBeNull();
    // Core assertion: autoRenew must NOT have been reset — the newer payment guards it
    expect(user.autoRenew).toBe(true);
  });
});

describe("POST /api/payments/init — predictedExpiresAt", () => {
  const TERMINAL_KEY = "test-terminal-key";
  const SECRET_KEY = "test-secret-key";

  let userId: string;
  let authToken: string;
  let userEmail: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = TERMINAL_KEY;
    process.env.TBANK_SECRET_KEY = SECRET_KEY;
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    userEmail = `predicted-expiry-${Date.now()}@example.com`;
    const [user] = await db
      .insert(usersTable)
      .values({ email: userEmail, passwordHash: "irrelevant" })
      .returning({ id: usersTable.id });
    userId = user.id;
    authToken = makeAuthToken(userId, userEmail);
  });

  afterAll(async () => {
    await deleteUserAndPayments(userId);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "free", subscriptionExpiresAt: null, trialUsed: false })
      .where(eq(usersTable.id, userId));
  });

  it("user on active trial → predictedExpiresAt extends from trial end, not from now", async () => {
    // Arrange: user is 3 days into a trial that ends in 3 days
    const trialEnd = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    mockFetch();

    const beforeInit = Date.now();
    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ plan: "monthly" });

    expect(res.status).toBe(200);
    expect(res.body.predictedExpiresAt).toBeDefined();

    const predicted = new Date(res.body.predictedExpiresAt).getTime();
    // Must be ~30 days from the trial end, not from now.
    // Trial ends in ~3 days, so predicted expiry must be ~33 days from beforeInit.
    const expectedFromTrialEnd = trialEnd.getTime() + 30 * 24 * 60 * 60 * 1000;
    expect(predicted).toBeGreaterThanOrEqual(expectedFromTrialEnd - 60_000);
    expect(predicted).toBeLessThanOrEqual(expectedFromTrialEnd + 60_000);

    // Must NOT be close to now + 30 days (which would be ~27 days less)
    const nowPlus30 = beforeInit + 30 * 24 * 60 * 60 * 1000;
    // predicted should be at least 2 days beyond now+30 (since trial ends 3 days from now)
    expect(predicted).toBeGreaterThan(nowPlus30 + 2 * 24 * 60 * 60 * 1000);
  });

  it("user not on trial (free) → predictedExpiresAt is ~30 days from now", async () => {
    // Arrange: user is on free plan with no active trial
    mockFetch();

    const beforeInit = Date.now();
    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ plan: "monthly" });

    expect(res.status).toBe(200);
    expect(res.body.predictedExpiresAt).toBeDefined();

    const predicted = new Date(res.body.predictedExpiresAt).getTime();
    expect(predicted).toBeGreaterThanOrEqual(beforeInit + 29 * 24 * 60 * 60 * 1000);
    expect(predicted).toBeLessThanOrEqual(Date.now() + 31 * 24 * 60 * 60 * 1000);
  });

  it("annual plan on active trial → predictedExpiresAt is 360 days from trial end", async () => {
    const trialEnd = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    mockFetch();

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ plan: "annual" });

    expect(res.status).toBe(200);
    expect(res.body.predictedExpiresAt).toBeDefined();

    const predicted = new Date(res.body.predictedExpiresAt).getTime();
    const expectedFromTrialEnd = trialEnd.getTime() + 360 * 24 * 60 * 60 * 1000;
    expect(predicted).toBeGreaterThanOrEqual(expectedFromTrialEnd - 60_000);
    expect(predicted).toBeLessThanOrEqual(expectedFromTrialEnd + 60_000);
  });

  it("expired trial (subscriptionExpiresAt in the past) → predictedExpiresAt is ~30 days from now", async () => {
    // Trial expired 1 hour ago; backend should treat baseDate as now
    const trialEnd = new Date(Date.now() - 60 * 60 * 1000);
    await db
      .update(usersTable)
      .set({ subscriptionStatus: "trial", subscriptionExpiresAt: trialEnd, trialUsed: true })
      .where(eq(usersTable.id, userId));

    mockFetch();

    const beforeInit = Date.now();
    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ plan: "monthly" });

    expect(res.status).toBe(200);
    expect(res.body.predictedExpiresAt).toBeDefined();

    const predicted = new Date(res.body.predictedExpiresAt).getTime();
    // Must be ~30 days from now, not from the past trial end
    expect(predicted).toBeGreaterThanOrEqual(beforeInit + 29 * 24 * 60 * 60 * 1000);
    expect(predicted).toBeLessThanOrEqual(Date.now() + 31 * 24 * 60 * 60 * 1000);
    // Must NOT be before now (trial end was in the past, so baseDate = now)
    expect(predicted).toBeGreaterThan(Date.now());
  });
});

describe("POST /api/payments/init — invalid applied promo code at payment time", () => {
  const TERMINAL_KEY = "test-terminal-key";
  const SECRET_KEY = "test-secret-key";

  let userId: string;
  let authToken: string;
  let promoCodeId: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = TERMINAL_KEY;
    process.env.TBANK_SECRET_KEY = SECRET_KEY;
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const email = `promo-invalid-${Date.now()}@example.com`;
    const [user] = await db
      .insert(usersTable)
      .values({ email, passwordHash: "irrelevant" })
      .returning({ id: usersTable.id });
    userId = user.id;
    authToken = makeAuthToken(userId, email);
  });

  afterAll(async () => {
    await db.delete(promoCodesTable).where(eq(promoCodesTable.id, promoCodeId));
    await deleteUserAndPayments(userId);
  });

  afterEach(async () => {
    // Clean up any payments created during tests
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    // Reset appliedPromoCode
    await db.update(usersTable).set({ appliedPromoCode: null }).where(eq(usersTable.id, userId));
  });

  it("returns 422 when applied promo code is deactivated between apply and pay", async () => {
    // Create a promo code that is deactivated
    const [promoCode] = await db
      .insert(promoCodesTable)
      .values({ code: `DEACT-${Date.now()}`, discountPriceRub: 99, isActive: false })
      .returning({ id: promoCodesTable.id });
    promoCodeId = promoCode.id;

    // Set the user's appliedPromoCode to this deactivated code
    await db.update(usersTable).set({ appliedPromoCode: promoCodeId }).where(eq(usersTable.id, userId));

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ plan: "monthly" });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/деактивирован/i);

    // The applied code should have been cleared
    const [updatedUser] = await db
      .select({ appliedPromoCode: usersTable.appliedPromoCode })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    expect(updatedUser.appliedPromoCode).toBeNull();
  });

  it("returns 422 when applied promo code is exhausted between apply and pay", async () => {
    // Create a promo code that has reached its max uses
    const [promoCode] = await db
      .insert(promoCodesTable)
      .values({ code: `EXHAUST-${Date.now()}`, discountPriceRub: 149, isActive: true, maxUses: 5, usesCount: 5 })
      .returning({ id: promoCodesTable.id });
    promoCodeId = promoCode.id;

    // Set the user's appliedPromoCode to this exhausted code
    await db.update(usersTable).set({ appliedPromoCode: promoCodeId }).where(eq(usersTable.id, userId));

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ plan: "monthly" });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/исчерпан/i);

    // The applied code should have been cleared
    const [updatedUser] = await db
      .select({ appliedPromoCode: usersTable.appliedPromoCode })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    expect(updatedUser.appliedPromoCode).toBeNull();
  });

  it("returns 422 when appliedPromoCode references a code that no longer exists in DB", async () => {
    const nonExistentId = "00000000-0000-0000-0000-000000000000";
    await db.update(usersTable).set({ appliedPromoCode: nonExistentId }).where(eq(usersTable.id, userId));

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ plan: "monthly" });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/не найден/i);

    // The stale reference should have been cleared
    const [updatedUser] = await db
      .select({ appliedPromoCode: usersTable.appliedPromoCode })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    expect(updatedUser.appliedPromoCode).toBeNull();
  });

  it("succeeds and applies discount when promo code is valid at payment time", async () => {
    // Create a valid, active promo code with uses remaining
    const [promoCode] = await db
      .insert(promoCodesTable)
      .values({ code: `VALID-${Date.now()}`, discountPriceRub: 199, isActive: true, maxUses: 10, usesCount: 3 })
      .returning({ id: promoCodesTable.id });
    promoCodeId = promoCode.id;

    await db.update(usersTable).set({ appliedPromoCode: promoCodeId }).where(eq(usersTable.id, userId));

    mockFetch();

    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ plan: "monthly" });

    expect(res.status).toBe(200);
    expect(res.body.paymentUrl).toBeDefined();

    // The applied code should have been cleared after payment init
    const [updatedUser] = await db
      .select({ appliedPromoCode: usersTable.appliedPromoCode })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    expect(updatedUser.appliedPromoCode).toBeNull();

    // The payment row should reference the promo code
    const [payment] = await db
      .select({ appliedPromoCodeId: paymentsTable.appliedPromoCodeId })
      .from(paymentsTable)
      .where(eq(paymentsTable.userId, userId))
      .limit(1);
    expect(payment.appliedPromoCodeId).toBe(promoCodeId);
  });

  it("annual plan with applied promo code proceeds at full annual price (promo only applies to monthly)", async () => {
    const [promoCode] = await db
      .insert(promoCodesTable)
      .values({ code: `ANNUAL-${Date.now()}`, discountPriceRub: 99, isActive: true })
      .returning({ id: promoCodesTable.id });
    promoCodeId = promoCode.id;

    await db.update(usersTable).set({ appliedPromoCode: promoCodeId }).where(eq(usersTable.id, userId));

    mockFetch();

    // Annual plan — promo code logic is skipped, no error expected
    const res = await request(app)
      .post("/api/payments/init")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ plan: "annual" });

    expect(res.status).toBe(200);
    expect(res.body.paymentUrl).toBeDefined();

    // appliedPromoCode should NOT have been cleared (annual skips that block entirely)
    const [updatedUser] = await db
      .select({ appliedPromoCode: usersTable.appliedPromoCode })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    // The code remains on the user since annual doesn't consume it
    expect(updatedUser.appliedPromoCode).toBe(promoCodeId);
  });
});

describe("Promo code reuse blocked after pay → refund cycle", () => {
  const TERMINAL_KEY = "test-terminal-key";
  const SECRET_KEY = "test-secret-key";

  let userId: string;
  let authToken: string;
  let promoCodeId: string;
  let orderId: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = TERMINAL_KEY;
    process.env.TBANK_SECRET_KEY = SECRET_KEY;
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const email = `promo-reuse-refund-${Date.now()}@example.com`;
    const [user] = await db
      .insert(usersTable)
      .values({ email, passwordHash: "irrelevant" })
      .returning({ id: usersTable.id });
    userId = user.id;
    authToken = makeAuthToken(userId, email);

    // Create an active promo code
    const [promoCode] = await db
      .insert(promoCodesTable)
      .values({ code: `REUSE-REFUND-${Date.now()}`, discountPriceRub: 149, isActive: true, maxUses: null, usesCount: 0 })
      .returning({ id: promoCodesTable.id });
    promoCodeId = promoCode.id;
  });

  afterAll(async () => {
    await db.delete(promoCodeUsagesTable).where(eq(promoCodeUsagesTable.promoCodeId, promoCodeId));
    await db.delete(promoCodesTable).where(eq(promoCodesTable.id, promoCodeId));
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
  });

  it("user cannot reuse a promo code after paying with it and then being refunded", async () => {
    // ── Step 1: apply the promo code ───────────────────────────────────────────
    const applyRes = await request(app)
      .post("/api/promo/apply")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ code: `REUSE-REFUND-${promoCodeId.slice(-8)}` }); // code may differ — use direct DB set instead

    // Apply via DB directly (the code value was generated with Date.now() above;
    // simpler to set appliedPromoCode directly than reconstruct the exact string)
    await db
      .update(usersTable)
      .set({ appliedPromoCode: promoCodeId })
      .where(eq(usersTable.id, userId));

    // ── Step 2: insert a pending payment row referencing the promo code ────────
    orderId = `order_reuse_refund_${Date.now()}`;
    await db.insert(paymentsTable).values({
      userId,
      orderId,
      amount: 14900,
      currency: "RUB",
      status: "pending",
      plan: "monthly",
      appliedPromoCodeId: promoCodeId,
    });

    // ── Step 3: simulate CONFIRMED callback → writes promo_code_usages ─────────
    process.env.REFUND_DOWNGRADE_DELAY_MS = "0";
    const confirmedBody = makeCallbackBody(orderId, "CONFIRMED", true, SECRET_KEY, TERMINAL_KEY, "pay-reuse-refund-1");
    const confirmedRes = await request(app)
      .post("/api/payments/callback")
      .send(confirmedBody);

    expect(confirmedRes.status).toBe(200);
    expect(confirmedRes.body.ok).toBe(true);

    // promo_code_usages should now contain a record for this user + code
    const [usageAfterPayment] = await db
      .select({ promoCodeId: promoCodeUsagesTable.promoCodeId })
      .from(promoCodeUsagesTable)
      .where(
        and(
          eq(promoCodeUsagesTable.promoCodeId, promoCodeId),
          eq(promoCodeUsagesTable.userId, userId),
        ),
      )
      .limit(1);
    expect(usageAfterPayment).toBeDefined();

    // ── Step 4: simulate REFUNDED callback ────────────────────────────────────
    const refundedBody = makeCallbackBody(orderId, "REFUNDED", true, SECRET_KEY, TERMINAL_KEY, "pay-reuse-refund-1");
    const refundedRes = await request(app)
      .post("/api/payments/callback")
      .send(refundedBody);

    expect(refundedRes.status).toBe(200);
    expect(refundedRes.body.ok).toBe(true);

    // ── Step 5: try to apply the same promo code again ─────────────────────────
    // Fetch the actual code string from DB
    const [codeRow] = await db
      .select({ code: promoCodesTable.code })
      .from(promoCodesTable)
      .where(eq(promoCodesTable.id, promoCodeId))
      .limit(1);

    const reapplyRes = await request(app)
      .post("/api/promo/apply")
      .set("Authorization", `Bearer ${authToken}`)
      .send({ code: codeRow.code });

    expect(reapplyRes.status).toBe(409);
    expect(reapplyRes.body.error).toBe("Вы уже использовали этот промо-код");
  });
});
