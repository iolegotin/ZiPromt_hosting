/**
 * T-Bank Certification Test #6: Init + Charge
 * Run: pnpm --filter @workspace/scripts run cert6
 *
 * Prerequisites:
 *   1. Production deployed with new code (CustomerKey + Recurrent=Y in Init)
 *   2. At least one user has made a payment → rebill_key saved in DB
 */

import crypto from "crypto";
import pg from "pg";

const { Client } = pg;

function tbankToken(params: Record<string, unknown>, secretKey: string): string {
  const signable: Record<string, unknown> = { ...params, Password: secretKey };
  const sorted = Object.entries(signable)
    .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    .sort(([a], [b]) => a.localeCompare(b));
  const concatenated = sorted.map(([, v]) => String(v)).join("");
  return crypto.createHash("sha256").update(concatenated).digest("hex");
}

async function main() {
  const terminalKey = process.env.TBANK_TERMINAL_KEY;
  const secretKey   = process.env.TBANK_SECRET_KEY;
  const apiUrl      = (process.env.TBANK_API_URL ?? "").replace(/\/$/, "");
  const dbUrl       = process.env.DATABASE_URL;

  if (!terminalKey || !secretKey || !apiUrl) {
    console.error("❌ Не заданы TBANK_TERMINAL_KEY / TBANK_SECRET_KEY / TBANK_API_URL");
    process.exit(1);
  }
  if (!dbUrl) {
    console.error("❌ Не задан DATABASE_URL");
    process.exit(1);
  }

  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  const { rows } = await client.query<{ id: string; email: string; rebill_key: string }>(
    `SELECT id, email, rebill_key FROM users WHERE rebill_key IS NOT NULL LIMIT 1`
  );

  if (rows.length === 0) {
    console.error("❌ Нет пользователей с rebill_key в базе.");
    console.error("   Убедитесь что:");
    console.error("   1. Production задеплоен с новым кодом (CustomerKey + Recurrent=Y)");
    console.error("   2. Пользователь оплатил подписку на zipromt.ru");
    console.error("   3. T-Bank прислал RebillId в callback");
    await client.end();
    process.exit(1);
  }

  const user = rows[0];
  console.log(`✅ Пользователь: ${user.email}`);
  console.log(`   RebillId: ${user.rebill_key}`);

  const orderId = `cert6-${Date.now()}`;
  const amount  = 100;

  await client.query(
    `INSERT INTO payments (id, user_id, order_id, amount, currency, status, plan)
     VALUES (gen_random_uuid(), $1, $2, $3, 'RUB', 'pending', 'monthly')`,
    [user.id, orderId, amount]
  );
  console.log(`\n📋 Создан платёж: ${orderId}`);

  // ── Шаг 1: Init ──────────────────────────────────────────────────────────
  const initParams: Record<string, unknown> = {
    TerminalKey: terminalKey,
    Amount: amount,
    OrderId: orderId,
    Description: "Тест сертификации T-Bank #6",
    CustomerKey: user.id,
    DATA: { OperationInitiatorType: "R" },
  };
  const initToken = tbankToken(initParams, secretKey);
  const initBody  = JSON.stringify({ ...initParams, Token: initToken });

  console.log(`\n── Init Request ─────────────────────────────────`);
  console.log(`URL: ${apiUrl}/Init`);
  console.log(`Body: ${initBody}`);

  const initRes  = await fetch(`${apiUrl}/Init`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: initBody,
  });
  const initData = await initRes.json() as Record<string, unknown>;

  console.log(`\n── Init Response ────────────────────────────────`);
  console.log(JSON.stringify(initData, null, 2));

  if (!initData.Success || !initData.PaymentId) {
    console.error("❌ Init не удался");
    await client.query(`UPDATE payments SET status='fail' WHERE order_id=$1`, [orderId]);
    await client.end();
    process.exit(1);
  }

  const tBankPaymentId = String(initData.PaymentId);
  await client.query(
    `UPDATE payments SET t_bank_payment_id=$1 WHERE order_id=$2`,
    [tBankPaymentId, orderId]
  );
  console.log(`\n✅ Init успешен. PaymentId: ${tBankPaymentId}`);

  // ── Шаг 2: Charge ─────────────────────────────────────────────────────────
  const chargeParams: Record<string, unknown> = {
    TerminalKey: terminalKey,
    PaymentId: tBankPaymentId,
    RebillId: user.rebill_key,
  };
  const chargeToken = tbankToken(chargeParams, secretKey);
  const chargeBody  = JSON.stringify({ ...chargeParams, Token: chargeToken });

  console.log(`\n── Charge Request ───────────────────────────────`);
  console.log(`URL: ${apiUrl}/Charge`);
  console.log(`Body: ${chargeBody}`);

  const chargeRes  = await fetch(`${apiUrl}/Charge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: chargeBody,
  });
  const chargeData = await chargeRes.json() as Record<string, unknown>;

  console.log(`\n── Charge Response ──────────────────────────────`);
  console.log(JSON.stringify(chargeData, null, 2));

  const ok = chargeData.Success === true;
  await client.query(
    `UPDATE payments SET status=$1 WHERE order_id=$2`,
    [ok ? "success" : "fail", orderId]
  );

  if (ok) {
    console.log(`\n🎉 Test #6 PASSED — Charge успешен!`);
  } else {
    console.error(`\n❌ Test #6 FAILED — Charge не прошёл`);
    console.error(`   ErrorCode: ${chargeData.ErrorCode}, Message: ${chargeData.Message}`);
  }

  await client.end();
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
