# PromptTranslate — AI Prompt Translator

Сервис и браузерное расширение для перевода русских промптов на английский прямо в AI-интерфейсах. 150 бесплатных переводов, затем 299 ₽/месяц.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/landing/` — React+Vite landing page (/, /login, /register, /dashboard, /privacy, /requisites)
- `artifacts/api-server/` — Express API server (/api)
- `artifacts/extension/` — Chrome extension v2 (Manifest V3, no build step required)
- `artifacts/extension/ai-prompt-translator-v2.zip` — packaged extension for Chrome upload
- `lib/db/src/schema/auth.ts` — users table (translationsUsed, translationsLimit, subscriptionStatus)
- `artifacts/api-server/src/routes/auth.ts` — register, login, me
- `artifacts/api-server/src/routes/translations.ts` — use, quota

## Architecture decisions

- Auth: custom JWT (`jsonwebtoken` + `bcryptjs`); token in `localStorage` (web) and `chrome.storage.local` (extension)
- Extension: background.js handles ALL API calls; content.js and popup.js communicate via `chrome.runtime.sendMessage`
- Extension quota is always server-synced; offline fallback uses local counter `pt_local_count` in chrome.storage.local
- Payment (Т-Банк) deferred — dashboard/paywall shows "Оплата скоро будет доступна"
- Zod imports must use `"zod/v4"` not `"zod"` in api-server

## Product

- Chrome extension translates Russian text → English in ChatGPT, Claude, Gemini, Perplexity, DeepSeek and 10+ other AI services via Ctrl+Enter
- 150 free translations per account, tracked server-side
- Account system: register/login in extension popup or options page
- Subscription (299 ₽/month) lifts the limit — payment TBD

## Extension API base URL

- Default: `https://prompttranslate.replit.app` (placeholder, update after publishing)
- Configurable in extension Options → Server → URL бэкенда
- For dev testing: set to `https://5d752bc7-327b-46d4-aaae-920c60d6d248-00-s19pnph42gpi.pike.replit.dev`

## User preferences

- Russian language throughout all UI
- No emojis in UI
- Owner: Коршунова Полина Александровна, ИНН 771817358053 (самозанятый)
- Payment via Т-Банк Эквайринг (not yet integrated — awaiting merchant account keys)

## Gotchas

- Extension DEFAULT_API_BASE is `https://prompttranslate.replit.app` — update after publishing the app
- Rebuild `artifacts/extension/ai-prompt-translator-v2.zip` after any extension file changes: `cd artifacts/extension && zip -r ai-prompt-translator-v2.zip . --exclude "*.zip"`
- CORS: `app.use(cors())` with no args allows all origins including chrome-extension:// — do not restrict

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
