# Threat Model

## Project Overview

ZiPromt is a SaaS product (Node.js/Express 5 API + React/Vite landing page + Chrome extension) that translates Russian AI prompts to English. Users get 150 free daily translations; Pro subscribers (299 ₽/month via T-Bank) get unlimited use. Deployed on Replit Autoscale at `https://www.zipromt.ru` (public visibility).

Tech stack: TypeScript, Express 5, PostgreSQL + Drizzle ORM, Zod validation, bcryptjs + JWT auth, Resend for transactional email.

## Assets

- **User credentials** — email + bcrypt password hash; JWT bearer tokens stored in `localStorage` (web) and `chrome.storage.local` (extension). Compromise allows impersonation and quota theft.
- **Subscription state** — `subscriptionStatus`, `subscriptionExpiresAt`, `rebillKey`. Manipulation bypasses the paywall.
- **T-Bank rebill keys** — stored on user records; allow initiating recurring charges.
- **Application secrets** — `SESSION_SECRET` (JWT signing), `TBANK_TERMINAL_KEY`, `TBANK_SECRET_KEY`, `DEEPSEEK_API_KEY`, `QWEN3_API_KEY`, `RESEND_API_KEY`, `DATABASE_URL`. Leakage leads to full compromise.
- **PII** — user email addresses, first/last names, payment history.

## Trust Boundaries

- **Browser / Extension → API** (`/api/*`): All requests cross this boundary. The API must authenticate and authorize every request; client is untrusted.
- **API → PostgreSQL**: Drizzle ORM with parameterized queries; SQL injection risk is low.
- **API → External services** (T-Bank, DeepSeek, Qwen, Resend): Server-to-server calls using API keys stored in environment variables.
- **Public → Authenticated**: `/api/auth/register`, `/api/auth/login`, `/api/payments/callback`, `/api/stats/global` are unauthenticated. All other `/api` routes require a valid JWT.
- **Authenticated → Admin**: `/api/admin/*` requires `isAdmin` DB flag or `ADMIN_EMAIL` env match. Admin routes allow user subscription edits, broadcast emails, and T-Bank certification charges.

## Scan Anchors

- **Entry points**: `artifacts/api-server/src/routes/` — auth.ts, optimize.ts, payments.ts, admin.ts, promo.ts, stats.ts, subscription.ts
- **Highest-risk areas**: `payments.ts` (T-Bank callback + subscription logic), `admin.ts` (user mutation, broadcast email, rebill charge), `jwtMiddleware.ts` (auth enforcement)
- **Public surface**: `/api/auth/*`, `/api/payments/callback`, `/api/stats/global`, `/api/optimize` (authenticated)
- **Admin surface**: `/api/admin/*` (requireAdmin middleware on entire router)
- **Dev/script only**: `scripts/src/`, `artifacts/mockup-sandbox/`, `deploy-build.mjs` documentation sections

## Threat Categories

### Spoofing

JWT tokens are signed with `SESSION_SECRET` via `jsonwebtoken`. Tokens expire in 30 days. There is no server-side revocation: `POST /auth/logout` is a no-op that only drops the client-side token. If a token is stolen, it remains valid until expiry even if the user changes their password. Admin access also relies solely on the JWT + DB check; compromise of `SESSION_SECRET` gives full admin access.

**Required guarantees**: All protected endpoints MUST reject unsigned or expired JWTs. Password change SHOULD invalidate existing sessions (currently not enforced). `SESSION_SECRET` MUST be a strong random secret managed as an environment variable.

### Tampering

Subscription state is computed server-side from DB records, not client-supplied values. T-Bank webhook callbacks are signature-verified with `verifyTBankSignature`. Promo-code prices are resolved server-side.

### Information Disclosure

JWT payload contains `userId` and `email`, and is stored client-side in `localStorage` (web). Admin endpoints return `rebillKey` values in the user detail response — these should be treated as sensitive. Application logs (pino) sanitize request URLs and bodies in the global serializer. Error responses do not expose stack traces.

One-off maintenance scripts (`scripts/src/`) log email addresses and payment request bodies to stdout/stderr; if run in a shared log environment, PII leaks to logs.

### Denial of Service

`express-rate-limit` protects login (10/15 min), registration (5/hr), and password reset (5/hr) endpoints. However, the default in-memory store is used, which is **per-process**. In an Autoscale deployment with multiple running instances, each instance maintains its own counter; an attacker can multiply their attempt budget proportionally to the number of instances by distributing requests.

In-memory cooldown maps (`resetRequestCooldowns`, `verificationRequestCooldowns`) have the same per-instance limitation.

**Required guarantee**: Rate-limit state SHOULD be stored in a shared backend (e.g., Redis) when running multiple instances.

### Elevation of Privilege

All admin routes use `requireAdmin` middleware applied via `router.use(requireAdmin)` at the top of `admin.ts` — coverage is complete for that router. No IDOR risks identified: user lookups in admin routes use `req.params.id` but the entire admin router is protected. Regular-user routes (optimize, payments) scope DB queries to `req.jwtUser.userId` extracted from the verified JWT — no horizontal privilege escalation observed.

Drizzle ORM uses parameterized queries throughout; no raw string-interpolated SQL found.
