import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import pinoHttp from "pino-http";
import path from "path";
import { existsSync } from "fs";
import router from "./routes";
import { logger } from "./lib/logger";
import { initDefaultSettings } from "./lib/settings.js";

const app: Express = express();

// Trust the first reverse-proxy hop (Replit's edge / nginx).
// Required for express-rate-limit to read the real client IP from X-Forwarded-For.
app.set("trust proxy", 1);

// ── Security headers ──────────────────────────────────────────────────────────
app.use(helmet({
  // API server — no need for CSP, but keep all other protections on
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

// ── CORS ──────────────────────────────────────────────────────────────────────
// Allow: our extension (any chrome-extension:// origin), configured web origins,
// and localhost in development.
const rawAllowedOrigins = process.env["ALLOWED_ORIGINS"] ?? "";
const configuredOrigins = rawAllowedOrigins
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    // Same-origin requests (e.g. SSR) have no Origin header — allow them.
    if (!origin) { callback(null, true); return; }
    // Browser extension — always allowed (we control the extension code).
    if (origin.startsWith("chrome-extension://") || origin.startsWith("moz-extension://")) {
      callback(null, true); return;
    }
    // Explicitly configured origins (production website, etc.).
    if (configuredOrigins.includes(origin)) { callback(null, true); return; }
    // In development, allow localhost of any port.
    if (process.env["NODE_ENV"] !== "production" && /^https?:\/\/localhost(:\d+)?$/.test(origin)) {
      callback(null, true); return;
    }
    callback(new Error(`CORS: origin '${origin}' not allowed`));
  },
  credentials: true,
}));

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

app.set('etag', false);
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// ── Body parsing — explicit size cap to prevent DoS ──────────────────────────
app.use(express.json({ limit: "200kb" }));
app.use(express.urlencoded({ extended: true, limit: "200kb" }));

app.use("/api", router);

// ── Global error handler ──────────────────────────────────────────────────────
// Catches any unhandled errors from route handlers; never leaks stack traces.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = (err as { status?: number })?.status ?? 500;
  const isCors = err instanceof Error && err.message.startsWith("CORS:");
  logger.error({ err: isCors ? undefined : err }, isCors ? err.message : "Unhandled error");
  if (isCors) {
    res.status(403).json({ error: "CORS: forbidden origin" });
  } else {
    res.status(status).json({ error: "Внутренняя ошибка сервера" });
  }
});

// Standalone-деплой: раздаём собранный фронтенд и SPA-fallback.
// Активируется только если рядом с бандлом есть папка client/ —
// на Replit её нет, поэтому там этот блок не выполняется.
const clientPath = path.join(__dirname, "client");
if (existsSync(clientPath)) {
  app.use(express.static(clientPath));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(clientPath, "index.html"));
  });
}

initDefaultSettings().catch((err: unknown) => {
  logger.error({ err }, "Failed to initialize default settings");
});

export default app;
