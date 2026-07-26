import app from "./app";
import { logger } from "./lib/logger";
import { startSubscriptionCron } from "./cron/subscriptions.js";
import { loadCacheStats, saveCacheStats } from "./routes/optimize.js";

const rawPort = process.env["PORT"] ?? "3000";
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// Restore persisted cache hit counters before accepting traffic
loadCacheStats()
  .then(() => logger.info("Cache stats restored from persistent store"))
  .catch((err: unknown) => logger.warn({ err }, "Could not restore cache stats — starting from zero"));

const server = app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  logger.info(
    { configured: !!process.env["DEEPSEEK_API_KEY"] },
    "DeepSeek API key status"
  );
  startSubscriptionCron();
});

// Flush cache stats on graceful shutdown so hit history survives restarts
async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "Shutdown signal received — flushing cache stats");
  try {
    await saveCacheStats();
    logger.info("Cache stats flushed");
  } catch (err) {
    logger.warn({ err }, "Failed to flush cache stats on shutdown");
  }
  server.close(() => process.exit(0));
}

process.once("SIGTERM", () => shutdown("SIGTERM").catch(() => process.exit(1)));
process.once("SIGINT",  () => shutdown("SIGINT").catch(() => process.exit(1)));
