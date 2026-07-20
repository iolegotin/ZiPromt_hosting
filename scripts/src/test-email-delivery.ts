import { Resend } from "resend";

const FROM = "ZiPromt <noreply@zipromt.ru>";
const BASE_URL = "https://zipromt.ru";

const TEST_TOKEN = "test-token-" + Date.now();

async function main() {
  const to = process.argv[2];
  if (!to) {
    console.error("Usage: pnpm --filter @workspace/scripts run test:email-delivery <email@example.com>");
    process.exit(1);
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error("RESEND_API_KEY is not set");
    process.exit(1);
  }

  const resend = new Resend(apiKey);

  console.log(`Sending test emails to: ${to}`);
  console.log("─".repeat(50));

  // Send verification email
  console.log("1. Sending verification email...");
  const verifyLink = `${BASE_URL}/verify-email?token=${TEST_TOKEN}`;
  const { data: verifyData, error: verifyError } = await resend.emails.send({
    from: FROM,
    to,
    subject: "[TEST] Подтвердите email — ZiPromt",
    html: `<!DOCTYPE html>
<html lang="ru">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0f0f1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px">
    <tr><td align="center">
      <table width="440" cellpadding="0" cellspacing="0" style="background:#13132a;border:1px solid #252545;border-radius:14px;overflow:hidden">
        <tr>
          <td style="padding:24px 32px;border-bottom:1px solid #1e1e3a">
            <span style="font-size:16px;font-weight:700;color:#e0e0ff;letter-spacing:-0.3px">ZiPromt</span>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px">
            <p style="margin:0 0 6px;font-size:20px;font-weight:700;color:#e0e0ff">[ТЕСТ] Подтвердите email</p>
            <p style="margin:0 0 24px;font-size:14px;color:#7070a0;line-height:1.6">
              Это тестовое письмо для проверки доставляемости.<br>Ссылка не рабочая.
            </p>
            <a href="${verifyLink}" style="display:inline-block;padding:12px 28px;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;text-decoration:none;border-radius:9px;font-size:14px;font-weight:600">Подтвердить email</a>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 32px;border-top:1px solid #1a1a32">
            <p style="margin:0;font-size:12px;color:#2e2e50;text-align:center">Тестовое письмо — проверка DKIM/SPF</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  });

  if (verifyError) {
    console.error("   FAILED:", verifyError);
  } else {
    console.log("   OK — message ID:", verifyData?.id);
  }

  // Send password reset email
  console.log("2. Sending password reset email...");
  const resetLink = `${BASE_URL}/reset-password?token=${TEST_TOKEN}`;
  const { data: resetData, error: resetError } = await resend.emails.send({
    from: FROM,
    to,
    subject: "[TEST] Сброс пароля — ZiPromt",
    html: `<!DOCTYPE html>
<html lang="ru">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0f0f1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px">
    <tr><td align="center">
      <table width="440" cellpadding="0" cellspacing="0" style="background:#13132a;border:1px solid #252545;border-radius:14px;overflow:hidden">
        <tr>
          <td style="padding:24px 32px;border-bottom:1px solid #1e1e3a">
            <span style="font-size:16px;font-weight:700;color:#e0e0ff;letter-spacing:-0.3px">ZiPromt</span>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px">
            <p style="margin:0 0 6px;font-size:20px;font-weight:700;color:#e0e0ff">[ТЕСТ] Сброс пароля</p>
            <p style="margin:0 0 24px;font-size:14px;color:#7070a0;line-height:1.6">
              Это тестовое письмо для проверки доставляемости.<br>Ссылка не рабочая.
            </p>
            <a href="${resetLink}" style="display:inline-block;padding:12px 28px;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;text-decoration:none;border-radius:9px;font-size:14px;font-weight:600">Сбросить пароль</a>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 32px;border-top:1px solid #1a1a32">
            <p style="margin:0;font-size:12px;color:#2e2e50;text-align:center">Тестовое письмо — проверка DKIM/SPF</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  });

  if (resetError) {
    console.error("   FAILED:", resetError);
  } else {
    console.log("   OK — message ID:", resetData?.id);
  }

  console.log("─".repeat(50));
  if (!verifyError && !resetError) {
    console.log("Both emails sent. Check your inbox (and spam folder).");
    console.log("");
    console.log("In Gmail: open each email → ⋮ → Show original");
    console.log("Look for these lines near the top:");
    console.log("  dkim=pass header.d=zipromt.ru");
    console.log("  spf=pass smtp.mailfrom=send.zipromt.ru");
    console.log("");
    console.log("DNS record still needed for full DMARC protection:");
    console.log("  Host:  _dmarc.zipromt.ru");
    console.log("  Type:  TXT");
    console.log("  Value: v=DMARC1; p=none; rua=mailto:severusnord@gmail.com");
  } else {
    console.log("One or more emails failed — check errors above.");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Unexpected error:", err);
  process.exit(1);
});
