import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { db } from "@workspace/db";
import { paymentsTable, usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import app from "../app.js";

const TEST_SECRET = "test-secret-payments-dedup";
const TEST_EMAIL = `dedup-test-${Date.now()}@example.com`;

describe("POST /api/payments/init — deduplication", () => {
  let userId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.TBANK_TERMINAL_KEY = "test-terminal-key";
    process.env.TBANK_SECRET_KEY = "test-secret-key";
    process.env.TBANK_API_URL = "https://test-tbank.invalid";

    const [user] = await db
      .insert(usersTable)
      .values({ email: TEST_EMAIL, passwordHash: "irrelevant" })
      .returning({ id: usersTable.id });
    userId = user.id;

    authToken = jwt.sign({ userId, email: TEST_EMAIL }, TEST_SECRET);
  });

  afterAll(async () => {
    await db.delete(paymentsTable).where(eq(paymentsTable.userId, userId));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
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
