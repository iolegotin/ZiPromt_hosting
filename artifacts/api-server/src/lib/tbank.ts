import crypto from "crypto";

export function tbankConfigured(): boolean {
  return !!(
    process.env.TBANK_TERMINAL_KEY &&
    process.env.TBANK_SECRET_KEY &&
    process.env.TBANK_API_URL
  );
}

/**
 * T-Bank token algorithm (official spec):
 * 1. Take all flat scalar params (string/number/boolean), exclude objects/arrays
 * 2. Add Password = secretKey into the param set
 * 3. Sort all params by key alphabetically
 * 4. Concatenate values (not keys) in sorted order
 * 5. SHA-256 the concatenated string (hex output)
 */
export function tbankToken(params: Record<string, unknown>, secretKey: string): string {
  const signable: Record<string, unknown> = { ...params, Password: secretKey };
  const sorted = Object.entries(signable)
    .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    .sort(([a], [b]) => a.localeCompare(b));
  const concatenated = sorted.map(([, v]) => String(v)).join("");
  return crypto.createHash("sha256").update(concatenated).digest("hex");
}

/**
 * Verify T-Bank callback signature:
 * Remove Token from body, add Password = secretKey, sort by key, concat values, SHA-256.
 */
export function verifyTBankSignature(body: Record<string, unknown>, secretKey: string): boolean {
  const { Token: receivedToken, ...rest } = body;
  const expected = tbankToken(rest, secretKey);
  return expected === receivedToken;
}

/**
 * Fire-and-forget call to T-Bank Cancel API for a given PaymentId.
 * Errors are logged but never propagate to the caller.
 */
export async function cancelTBankPayment(
  tBankPaymentId: string,
  log: { error: (obj: unknown, msg: string) => void },
): Promise<void> {
  try {
    const terminalKey = process.env.TBANK_TERMINAL_KEY!;
    const secretKey = process.env.TBANK_SECRET_KEY!;
    const apiUrl = process.env.TBANK_API_URL!;
    const params: Record<string, unknown> = {
      TerminalKey: terminalKey,
      PaymentId: tBankPaymentId,
    };
    const token = tbankToken(params, secretKey);
    const res = await fetch(`${apiUrl.replace(/\/$/, "")}/Cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...params, Token: token }),
    });
    const data = await res.json() as Record<string, unknown>;
    if (!data.Success) {
      log.error({ tBankPaymentId, data }, "TBank Cancel returned failure");
    }
  } catch (err) {
    log.error({ tBankPaymentId, err }, "TBank Cancel request failed");
  }
}
