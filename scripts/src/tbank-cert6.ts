/**
 * T-Bank Certification Test #6: Init + Charge (recurring)
 *
 * Usage (with production rebill_key from DB):
 *   REBILL_KEY=1784472972828 CERT_USER_ID=830ed1d4-59e1-45a2-a4af-44c3a7b8d669 \
 *     pnpm --filter @workspace/scripts run cert6
 *
 * Usage (auto-lookup from local DB):
 *   pnpm --filter @workspace/scripts run cert6
 */

import crypto from "crypto";

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${local[0]}***@${domain}`;
}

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
  const apiUrl      = (process.env.TBANK_API_URL ?? "https://securepay.tinkoff.ru/v2").replace(/\/$/, "");

  if (!terminalKey || !secretKey) {
    console.error("❌ Не заданы TBANK_TERMINAL_KEY / TBANK_SECRET_KEY");
    process.exit(1);
  }

  // ── Resolve user + RebillId ───────────────────────────────────────────────
  let userId:   string;
  let rebillId: string;

  const envRebillKey = process.env.REBILL_KEY;
  const envUserId    = process.env.CERT_USER_ID;

  if (envRebillKey && envUserId) {
    userId   = envUserId;
    rebillId = envRebillKey;
    console.log(`✅ Данные из env:`);
    console.log(`   UserId:   ${userId}`);
    console.log(`   RebillId: ${rebillId}`);
  } else {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
      console.error("❌ Не задан DATABASE_URL и не переданы REBILL_KEY / CERT_USER_ID");
      process.exit(1);
    }
    const pg = await import("pg");
    const client = new pg.default.Client({ connectionString: dbUrl });
    await client.connect();
    const { rows } = await client.query<{ id: string; email: string; rebill_key: string }>(
      `SELECT id, email, rebill_key FROM users WHERE rebill_key IS NOT NULL LIMIT 1`
    );
    await client.end();

    if (rows.length === 0) {
      console.error("❌ Нет пользователей с rebill_key в базе.");
      console.error("   Подсказка: передайте REBILL_KEY=... CERT_USER_ID=... для prod-данных.");
      process.exit(1);
    }
    userId   = rows[0].id;
    rebillId = rows[0].rebill_key;
    console.log(`✅ Пользователь: ${maskEmail(rows[0].email)}`);
    console.log(`   RebillId: ${rebillId}`);
  }

  const orderId = `cert6-${Date.now()}`;
  const amount  = 100;

  // ── Шаг 1: Init ──────────────────────────────────────────────────────────
  const receipt = {
    Email: process.env.CERT_EMAIL ?? "cert@zipromt.ru",
    Taxation: "usn_income",
    Items: [
      {
        Name: "Тест сертификации T-Bank #6",
        Price: amount,
        Quantity: 1.00,
        Amount: amount,
        PaymentMethod: "full_payment",
        PaymentObject: "service",
        Tax: "none",
      },
    ],
  };

  const initParams: Record<string, unknown> = {
    TerminalKey: terminalKey,
    Amount: amount,
    OrderId: orderId,
    Description: "Тест сертификации T-Bank #6",
    CustomerKey: userId,
    DATA: { OperationInitiatorType: "R" },
  };
  const initToken = tbankToken(initParams, secretKey);
  const initBody  = JSON.stringify({ ...initParams, Token: initToken, Receipt: receipt });

  console.log(`\n── Init Request ─────────────────────────────────`);
  console.log(`URL: ${apiUrl}/Init`);
  console.log(`OrderId: ${orderId}, Amount: ${amount}`);

  const initRes  = await fetch(`${apiUrl}/Init`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: initBody,
  });
  const initData = await initRes.json() as Record<string, unknown>;

  console.log(`\n── Init Response ────────────────────────────────`);
  console.log(JSON.stringify(initData, null, 2));

  if (!initData.Success || !initData.PaymentId) {
    console.error(`\n❌ Init не удался. ErrorCode: ${initData.ErrorCode}, Message: ${initData.Message}`);
    process.exit(1);
  }

  const tBankPaymentId = String(initData.PaymentId);
  console.log(`\n✅ Init успешен. PaymentId: ${tBankPaymentId}`);

  // ── Шаг 2: Charge ─────────────────────────────────────────────────────────
  const chargeParams: Record<string, unknown> = {
    TerminalKey: terminalKey,
    PaymentId: tBankPaymentId,
    RebillId: rebillId,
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

  if (chargeData.Success === true) {
    console.log(`\n🎉 Test #6 PASSED — Charge успешен!`);
  } else {
    console.error(`\n❌ Test #6 FAILED`);
    console.error(`   ErrorCode: ${chargeData.ErrorCode}`);
    console.error(`   Message:   ${chargeData.Message}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
