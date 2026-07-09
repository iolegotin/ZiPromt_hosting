import { Resend } from "resend";
import { logger } from "./logger.js";

const FROM = "PromptTranslate <noreply@promt-translate.ru>";
const BASE_URL = process.env.APP_URL ?? "https://promt-translate.ru";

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
    subject: "Подтвердите email — PromptTranslate",
    html: `
<!DOCTYPE html>
<html lang="ru">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0f0f1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 20px">
    <tr><td align="center">
      <table width="480" cellpadding="0" cellspacing="0"
        style="background:#13132a;border:1px solid #2a2a4a;border-radius:16px;overflow:hidden">
        <tr>
          <td style="padding:32px 40px;text-align:center;background:linear-gradient(135deg,#1a1a3e,#0f0f2a);border-bottom:1px solid #2a2a4a">
            <div style="width:44px;height:44px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:10px;display:inline-flex;align-items:center;justify-content:center;font-size:22px;margin-bottom:12px">T</div>
            <div style="font-size:20px;font-weight:700;color:#e0e0ff">PromptTranslate</div>
          </td>
        </tr>
        <tr>
          <td style="padding:36px 40px">
            <h1 style="margin:0 0 12px;font-size:22px;font-weight:700;color:#e0e0ff">Подтвердите email</h1>
            <p style="margin:0 0 24px;font-size:15px;color:#8080b0;line-height:1.6">
              Для активации аккаунта нажмите кнопку ниже. Ссылка действительна 24 часа.
            </p>
            <a href="${link}"
              style="display:inline-block;padding:14px 32px;background:linear-gradient(135deg,#6366f1,#8b5cf6);
              color:#fff;text-decoration:none;border-radius:10px;font-size:15px;font-weight:700">
              Подтвердить email
            </a>
            <p style="margin:24px 0 0;font-size:12px;color:#4a4a6a;line-height:1.6">
              Если кнопка не работает, скопируйте ссылку в браузер:<br>
              <span style="color:#6366f1;word-break:break-all">${link}</span>
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 40px;border-top:1px solid #1e1e3a;text-align:center">
            <p style="margin:0;font-size:12px;color:#3a3a5a">
              Если вы не регистрировались на PromptTranslate — просто проигнорируйте это письмо.
            </p>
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
