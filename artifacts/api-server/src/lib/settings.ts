import { db } from "@workspace/db";
import { appSettingsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

export const DEFAULT_SETTINGS: Record<string, string> = {
  subscription_price_rub: "290",
  subscription_days: "30",
  shop_name: "ZiPromt",
  free_daily_limit: "10",
  ai_provider: "deepseek",
};

// ── In-memory TTL cache ───────────────────────────────────────────────────
// Settings change rarely (admin action). Cache for 60 s to avoid a DB
// round-trip on every translation request.
const SETTINGS_TTL_MS = 60_000;
let _settingsCache: Record<string, string> | null = null;
let _settingsCacheAt = 0;

async function loadSettingsFromDb(): Promise<Record<string, string>> {
  const now = Date.now();
  if (_settingsCache && now - _settingsCacheAt < SETTINGS_TTL_MS) {
    return _settingsCache;
  }
  const rows = await db.select().from(appSettingsTable);
  const result: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const row of rows) result[row.key] = row.value;
  _settingsCache = result;
  _settingsCacheAt = now;
  return result;
}

export function invalidateSettingsCache(): void {
  _settingsCache = null;
}

export async function getSettings(): Promise<Record<string, string>> {
  return loadSettingsFromDb();
}

export async function getSetting(key: string): Promise<string> {
  const all = await loadSettingsFromDb();
  return all[key] ?? DEFAULT_SETTINGS[key] ?? "";
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db
    .insert(appSettingsTable)
    .values({ key, value })
    .onConflictDoUpdate({ target: appSettingsTable.key, set: { value, updatedAt: new Date() } });
}

export async function initDefaultSettings(): Promise<void> {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await db
      .insert(appSettingsTable)
      .values({ key, value })
      .onConflictDoNothing();
  }
}
