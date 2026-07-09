import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

export interface JwtPayload {
  userId: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      jwtUser?: JwtPayload;
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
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

    // Env-var override — works before DB schema is published to production
    const adminEmail = process.env.ADMIN_EMAIL;
    if (adminEmail && payload.email === adminEmail) {
      next();
      return;
    }

    // DB-based check
    try {
      const [user] = await db
        .select({ isAdmin: usersTable.isAdmin })
        .from(usersTable)
        .where(eq(usersTable.id, payload.userId))
        .limit(1);
      if (!user?.isAdmin) {
        res.status(403).json({ error: "Доступ запрещён" });
        return;
      }
    } catch {
      // Column may not exist yet in production before schema migration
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
