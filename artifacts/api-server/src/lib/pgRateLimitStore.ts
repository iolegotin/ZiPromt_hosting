/**
 * PostgreSQL-backed store for express-rate-limit.
 *
 * Replaces the default per-process MemoryStore so that all server instances in
 * an autoscale deployment share a single set of counters.  Uses an upsert
 * (INSERT … ON CONFLICT DO UPDATE) so each increment is a single, atomic
 * round-trip that handles window expiry automatically.
 */

import type { Store, Options, ClientRateLimitInfo } from "express-rate-limit";
import { pool } from "@workspace/db";

export class PostgresRateLimitStore implements Store {
  private windowMs!: number;
  // Named _prefix to avoid collision with the optional `prefix` field on the
  // express-rate-limit Store interface (which is public, not private).
  private _prefix: string;

  constructor(keyPrefix = "rl:") {
    this._prefix = keyPrefix;
  }

  /** Called by express-rate-limit during limiter construction. */
  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private key(rawKey: string): string {
    return `${this._prefix}${rawKey}`;
  }

  /**
   * Atomically increment the hit counter for `rawKey`.
   *
   * If the row doesn't exist (or has expired), it is inserted with hits = 1
   * and a fresh window.  If it exists and is still within the window, hits is
   * incremented in-place.
   */
  async increment(rawKey: string): Promise<ClientRateLimitInfo> {
    const k = this.key(rawKey);
    const windowMs = this.windowMs;

    const { rows } = await pool.query<{ hits: number; expires_at: string }>(
      `INSERT INTO rate_limit_store (key, hits, expires_at)
       VALUES ($1, 1, NOW() + ($2::bigint * INTERVAL '1 millisecond'))
       ON CONFLICT (key) DO UPDATE
         SET
           hits = CASE
             WHEN rate_limit_store.expires_at <= NOW() THEN 1
             ELSE rate_limit_store.hits + 1
           END,
           expires_at = CASE
             WHEN rate_limit_store.expires_at <= NOW()
             THEN NOW() + ($2::bigint * INTERVAL '1 millisecond')
             ELSE rate_limit_store.expires_at
           END
       RETURNING hits, expires_at`,
      [k, windowMs],
    );

    const row = rows[0]!;
    return {
      totalHits: row.hits,
      resetTime: new Date(row.expires_at),
    };
  }

  /** Decrement the counter (called when skipFailedRequests / skipSuccessfulRequests is set). */
  async decrement(rawKey: string): Promise<void> {
    const k = this.key(rawKey);
    await pool.query(
      `UPDATE rate_limit_store
       SET hits = GREATEST(hits - 1, 0)
       WHERE key = $1 AND expires_at > NOW()`,
      [k],
    );
  }

  /** Reset the counter for a single key (e.g. after a successful login). */
  async resetKey(rawKey: string): Promise<void> {
    const k = this.key(rawKey);
    await pool.query(`DELETE FROM rate_limit_store WHERE key = $1`, [k]);
  }

  /** Remove all expired rows (called by background maintenance if desired). */
  async resetAll(): Promise<void> {
    await pool.query(`DELETE FROM rate_limit_store WHERE expires_at <= NOW()`);
  }
}

// ── Per-email / per-user cooldowns ──────────────────────────────────────────
//
// The two in-process Maps (resetRequestCooldowns, verificationRequestCooldowns)
// that previously enforced per-email and per-user cooldowns are replaced by
// this shared DB helper so the check is consistent across all instances.

/**
 * Atomically try to claim the cooldown slot for `key`.
 *
 * Returns `{ active: false }` when the caller is allowed to proceed (slot was
 * free or had expired).  Returns `{ active: true, secondsLeft }` when the
 * previous slot is still within the cooldown window and the caller must wait.
 */
export async function checkAndSetCooldown(
  key: string,
  cooldownMs: number,
): Promise<{ active: false } | { active: true; secondsLeft: number }> {
  const { rows } = await pool.query<{ hits: number; ms_left: string }>(
    `INSERT INTO rate_limit_store (key, hits, expires_at)
     VALUES ($1, 1, NOW() + ($2::bigint * INTERVAL '1 millisecond'))
     ON CONFLICT (key) DO UPDATE
       SET
         hits = CASE
           WHEN rate_limit_store.expires_at <= NOW() THEN 1
           ELSE rate_limit_store.hits + 1
         END,
         expires_at = CASE
           WHEN rate_limit_store.expires_at <= NOW()
           THEN NOW() + ($2::bigint * INTERVAL '1 millisecond')
           ELSE rate_limit_store.expires_at
         END
     RETURNING
       hits,
       GREATEST(
         0,
         CEIL(EXTRACT(EPOCH FROM (expires_at - NOW())) * 1000)
       )::bigint AS ms_left`,
    [key, cooldownMs],
  );

  const row = rows[0]!;
  if (row.hits <= 1) {
    // Slot was free (or had expired and was reset) — caller may proceed.
    return { active: false };
  }
  // Cooldown is still active.
  const secondsLeft = Math.ceil(Number(row.ms_left) / 1000);
  return { active: true, secondsLeft };
}
