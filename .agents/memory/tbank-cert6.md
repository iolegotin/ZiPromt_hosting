---
name: T-Bank cert6 script
description: How to run T-Bank certification Test #6 (Init + recurring Charge) from the dev environment.
---

**Rule:** The cert6 script (`scripts/src/tbank-cert6.ts`) needs production rebill data which lives in the prod DB (not dev).

**Why:** T-Bank sends RebillId only to the production server (separate URL), and production + dev use separate databases. Dev DB will never have rebill_key from real payments.

**How to apply:**
1. Query prod DB: `executeSql({ sqlQuery: "SELECT id, rebill_key FROM users WHERE rebill_key IS NOT NULL LIMIT 1", environment: "production" })`
2. Run cert6 with the result:
   ```
   REBILL_KEY=<rebillId> CERT_USER_ID=<userId> pnpm --filter @workspace/scripts run cert6
   ```
3. Init must include `CustomerKey` and `DATA: { OperationInitiatorType: "R" }` for MIT COF Recurring.
4. Charge call: `{ TerminalKey, PaymentId, RebillId, Token }` — no other fields needed.
5. Expected success: Charge response `Status: "CONFIRMED"`.
