import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

export interface JwtPayload {
  userId: string;
  email: string;
  tokenVersion: number;
}

declare global {
  namespace Express {
    interface Request {
      jwtUser?: JwtPayload;
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Требуется авторизация" });
    return;
  }
  const token = authHeader.slice(7);
  try {
    const secret = process.env.SESSION_SECRET;
    if (!secret) throw new Error("SESSION_SECRET не задан");
    const payload = jwt.verify(token, secret) as JwtPayload;

    // Validate token version against the DB to support session revocation.
    // Tokens issued before a password change or logout carry a stale version
    // and are rejected here.
    const [user] = await db
      .select({ tokenVersion: usersTable.tokenVersion })
      .from(usersTable)
      .where(eq(usersTable.id, payload.userId))
      .limit(1);

    if (!user || user.tokenVersion !== payload.tokenVersion) {
      res.status(401).json({ error: "Токен недействителен или истёк" });
      return;
    }

    req.jwtUser = payload;
    next();
  } catch {
    res.status(401).json({ error: "Токен недействителен или истёк" });
  }
}

export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Требуется авторизация" });
    return;
  }
  const token = authHeader.slice(7);
  try {
    const secret = process.env.SESSION_SECRET;
    if (!secret) throw new Error("SESSION_SECRET не задан");
    const payload = jwt.verify(token, secret) as JwtPayload;
    req.jwtUser = payload;

    // Validate token version and admin status in a single DB query.
    // This enforces session revocation (password change / logout) even for
    // admin routes, and avoids an extra round-trip.
    const [user] = await db
      .select({ isAdmin: usersTable.isAdmin, tokenVersion: usersTable.tokenVersion })
      .from(usersTable)
      .where(eq(usersTable.id, payload.userId))
      .limit(1);

    if (!user || user.tokenVersion !== payload.tokenVersion) {
      res.status(401).json({ error: "Токен недействителен или истёк" });
      return;
    }

    // Env-var override — allows admin access before the isAdmin column is
    // published to production (schema migration guard).
    const adminEmail = process.env.ADMIN_EMAIL;
    if (adminEmail && payload.email === adminEmail) {
      next();
      return;
    }

    if (!user.isAdmin) {
      res.status(403).json({ error: "Доступ запрещён" });
      return;
    }

    next();
  } catch {
    res.status(401).json({ error: "Токен недействителен или истёк" });
  }
}

export function signToken(payload: JwtPayload): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET не задан");
  return jwt.sign(payload, secret, { expiresIn: "30d" });
}

/** Increment the tokenVersion for a user, invalidating all previously issued tokens. */
export async function revokeUserTokens(userId: string): Promise<void> {
  const { sql } = await import("drizzle-orm");
  await db
    .update(usersTable)
    .set({ tokenVersion: sql`token_version + 1` })
    .where(eq(usersTable.id, userId));
}
