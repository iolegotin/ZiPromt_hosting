---
name: DeepSeek optimize endpoint
description: Architecture of the /api/optimize endpoint and how extension integrates with it.
---

# /api/optimize

`POST /api/optimize` — auth required, handles quota + text optimization in one call.

**Why:** Replaces the two-step flow (POST /translations/use → client-side translateText) with a single server round-trip. Modes Smart/Max use DeepSeek; Fast uses local rules only.

**How to apply:** Extension sends `{ text, mode: 'fast'|'smart'|'max' }` via `optimizeText` message to background.js. Response includes `{ result, alreadyTranslated }`. If `alreadyTranslated=true`, content.js skips local translateText. Suffixes (respond-in-language, etc.) are always appended from the original text detection.

**Graceful degradation:** If DEEPSEEK_API_KEY is missing, Smart and Max silently fall back to Fast rules (no error to user for Smart; Max also falls back — avoids breaking existing users until key is added).

**Mode stored in:** `chrome.storage.local` key `pt_optimize_mode` (default `'fast'`). Selector is in popup.html/popup.js.

**File locations:**
- Server route: `artifacts/api-server/src/routes/optimize.ts`
- Registered in: `artifacts/api-server/src/routes/index.ts`
- Background: `artifacts/extension/background.js` — `optimizeText()` function + `'optimizeText'` case
- Content: `artifacts/extension/content.js` — `optimizeMode` var, replaced `useTranslation` call
- UI: `artifacts/extension/popup.html` + `popup.js` — mode tabs (Fast/Smart/Max)
- Dashboard: `artifacts/landing/src/pages/Dashboard.tsx` — mode info card
