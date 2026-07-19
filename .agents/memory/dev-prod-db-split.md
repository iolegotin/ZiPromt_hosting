---
name: Dev vs prod databases
description: Replit dev and production are separate PostgreSQL instances; how to query each.
---

**Rule:** Replit dev environment and published production deployment use SEPARATE PostgreSQL databases.

**Why:** Replit provisions an independent DB per environment. The `executeSql` callback connects to the **dev** database. Production data is only reachable via `executeSql({ environment: "production" })` (read-only SELECT only).

**How to apply:**
- To check what the live app actually stored (payments, users, rebill_key): use `executeSql({ ..., environment: "production" })`.
- Scripts run in the dev shell (`pnpm --filter @workspace/scripts run ...`) connect to the dev DATABASE_URL, NOT the production one.
- If a script needs production data, query it via `executeSql environment:"production"` first, then pass the result as env vars (e.g. `REBILL_KEY=... CERT_USER_ID=...`).
