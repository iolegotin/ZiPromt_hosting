import { Resend } from "resend";
import { logger } from "./logger.js";

const FROM = "ZiPromt <noreply@zipromt.ru>";
const BASE_URL = process.env.APP_URL ?? "https://zipromt.ru";

function getResend(): Resend {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY не задан");
  return new Resend(key);
}

/** Branded email shell — same dark purple style as auth emails */
function buildEmailShell(
  title: string,
  bodyHtml: string,
  footerHtml: string = "Вы получили это письмо как пользователь ZiPromt."
): string {
  return `<!DOCTYPE html>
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
                  <img src="${BASE_URL}/logo-email.png" width="36" height="36" alt="ZiPromt" style="display:block;border-radius:8px">
                </td>
                <td style="vertical-align:middle">
                  <span style="font-size:16px;font-weight:700;color:#e0e0ff;letter-spacing:-0.3px">ZiPromt</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="padding:28px 32px">
            <p style="margin:0 0 20px;font-size:20px;font-weight:700;color:#e0e0ff;letter-spacing:-0.3px">${title}</p>
            <div style="font-size:14px;color:#a0a0c0;line-height:1.7">
              ${bodyHtml}
            </div>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="padding:16px 32px;border-top:1px solid #1a1a32">
            <p style="margin:0;font-size:12px;color:#2e2e50;text-align:center">${footerHtml}</p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/**
 * Send a broadcast email to one recipient.
 * `bodyMarkdown` is plain text with line breaks; supports {{firstName}} substitution.
 */
export async function sendBroadcastEmail(
  to: string,
  subject: string,
  bodyText: string,
  firstName: string | null = null
): Promise<void> {
  const personalised = bodyText.replace(/\{\{firstName\}\}/g, firstName ?? "");

  // Convert line breaks to <p> tags
  const paragraphs = personalised
    .split(/\n\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, "<br>")}</p>`)
    .join("\n");

  const html = buildEmailShell(subject, paragraphs);

  const { data, error } = await getResend().emails.send({
    from: FROM,
    to,
    subject,
    html,
  });

  if (error) {
    throw new Error(
      `Resend error ${(error as any).statusCode ?? ""}: ${(error as any).message ?? JSON.stringify(error)}`
    );
  }

  logger.info({ messageId: data?.id, to }, "Broadcast email sent");
}

export async function sendVerificationEmail(email: string, token: string): Promise<void> {
  const link = `${BASE_URL}/verify-email?token=${token}`;

  const { data, error } = await getResend().emails.send({
    from: FROM,
    to: email,
    subject: "Подтвердите email — ZiPromt",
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
                  <img src="${BASE_URL}/logo-email.png" width="36" height="36" alt="ZiPromt" style="display:block;border-radius:8px">
                </td>
                <td style="vertical-align:middle">
                  <span style="font-size:16px;font-weight:700;color:#e0e0ff;letter-spacing:-0.3px">ZiPromt</span>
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

export async function sendPasswordResetEmail(email: string, token: string): Promise<void> {
  const link = `${BASE_URL}/reset-password?token=${token}`;

  const { data, error } = await getResend().emails.send({
    from: FROM,
    to: email,
    subject: "Сброс пароля — ZiPromt",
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
                  <img src="${BASE_URL}/logo-email.png" width="36" height="36" alt="ZiPromt" style="display:block;border-radius:8px">
                </td>
                <td style="vertical-align:middle">
                  <span style="font-size:16px;font-weight:700;color:#e0e0ff;letter-spacing:-0.3px">ZiPromt</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="padding:28px 32px">
            <p style="margin:0 0 6px;font-size:20px;font-weight:700;color:#e0e0ff;letter-spacing:-0.3px">Сброс пароля</p>
            <p style="margin:0 0 24px;font-size:14px;color:#7070a0;line-height:1.6">
              Нажмите кнопку ниже, чтобы задать новый пароль.<br>Ссылка действительна 1 час.
            </p>
            <a href="${link}" style="display:inline-block;padding:12px 28px;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;text-decoration:none;border-radius:9px;font-size:14px;font-weight:600;letter-spacing:0.1px">Сбросить пароль</a>
            <p style="margin:20px 0 0;font-size:12px;color:#3a3a5a;line-height:1.7">
              Кнопка не работает? Скопируйте ссылку в браузер:<br>
              <a href="${link}" style="color:#6366f1;word-break:break-all;text-decoration:none">${link}</a>
            </p>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="padding:16px 32px;border-top:1px solid #1a1a32">
            <p style="margin:0;font-size:12px;color:#2e2e50;text-align:center">Если вы не запрашивали сброс пароля — просто проигнорируйте это письмо.</p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`,
  });

  if (error) {
    logger.error({ resendError: error, to: email }, "Resend password reset email failed");
    throw new Error(`Resend error ${(error as any).statusCode ?? ""}: ${(error as any).message ?? JSON.stringify(error)}`);
  }

  logger.info({ messageId: data?.id, to: email }, "Password reset email sent");
}
