import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { db } from "@workspace/db";
import { paymentsTable, usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import app from "../app.js";

const TEST_SECRET = "test-secret-payments-dedup";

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
