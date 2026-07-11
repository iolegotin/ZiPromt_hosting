import { Resend } from "resend";
import { logger } from "./logger.js";

const FROM = "OneClickGPT <noreply@oneclickgpt.ru>";
const BASE_URL = process.env.APP_URL ?? "https://oneclickgpt.ru";

function getResend(): Resend {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY не задан");
  return new Resend(key);
}

export async function sendVerificationEmail(email: string, token: string): Promise<void> {
  const link = `${BASE_URL}/verify-email?token=${token}`;

  const { data, error } = await getResend().emails.send({
    from: FROM,
    to: email,
    subject: "Подтвердите email — OneClickGPT",
    html: `<!DOCTYPE html>
<html lang="ru">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0f0f1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px">
    <tr><td align="center">
      <table width="440" cellpadding="0" cellspacing="0" style="background:#13132a;border:1px solid #252545;border-radius:14px;overflow:hidden">

        <!-- Header -->
        <tr>
          <td style="padding:24px 32px;border-bottom:1px solid #1e1e3a">
            <table cellpadding="0" cellspacing="0">
              <tr>
                <td style="vertical-align:middle;padding-right:10px">
                  <div style="width:36px;height:36px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:8px;text-align:center;line-height:36px;font-size:18px;font-weight:700;color:#fff">O</div>
                </td>
                <td style="vertical-align:middle">
                  <span style="font-size:16px;font-weight:700;color:#e0e0ff;letter-spacing:-0.3px">OneClickGPT</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="padding:28px 32px">
            <p style="margin:0 0 6px;font-size:20px;font-weight:700;color:#e0e0ff;letter-spacing:-0.3px">Подтвердите email</p>
            <p style="margin:0 0 24px;font-size:14px;color:#7070a0;line-height:1.6">
              Нажмите кнопку ниже, чтобы активировать аккаунт.<br>Ссылка действительна 24 часа.
            </p>
            <a href="${link}" style="display:inline-block;padding:12px 28px;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;text-decoration:none;border-radius:9px;font-size:14px;font-weight:600;letter-spacing:0.1px">Подтвердить email</a>
            <p style="margin:20px 0 0;font-size:12px;color:#3a3a5a;line-height:1.7">
              Кнопка не работает? Скопируйте ссылку в браузер:<br>
              <a href="${link}" style="color:#6366f1;word-break:break-all;text-decoration:none">${link}</a>
            </p>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="padding:16px 32px;border-top:1px solid #1a1a32">
            <p style="margin:0;font-size:12px;color:#2e2e50;text-align:center">Если вы не регистрировались — просто проигнорируйте это письмо.</p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`,
  });

  if (error) {
    logger.error({ resendError: error, to: email }, "Resend email send failed");
    throw new Error(`Resend error ${(error as any).statusCode ?? ""}: ${(error as any).message ?? JSON.stringify(error)}`);
  }

  logger.info({ messageId: data?.id, to: email }, "Verification email sent");
}
