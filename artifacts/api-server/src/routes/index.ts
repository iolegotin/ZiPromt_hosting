import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import authRouter from "./auth.js";
import translationsRouter from "./translations.js";
import optimizeRouter from "./optimize.js";
import subscriptionRouter from "./subscription.js";
import adminRouter from "./admin.js";
import paymentsRouter from "./payments.js";
import promoRouter from "./promo.js";
import statsRouter from "./stats.js";
import blogRouter from "./blog.js";
import { getSettings } from "../lib/settings.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(translationsRouter);
router.use(optimizeRouter);
router.use(subscriptionRouter);
router.use(paymentsRouter);
router.use(promoRouter);
router.use(statsRouter);
router.use(blogRouter);

// Public settings — no auth required
router.get("/settings/public", async (_req, res) => {
  const settings = await getSettings();
  const monthly = parseFloat(settings.subscription_price_rub ?? "290");
  const annual = Math.round(monthly * 8);
  const perMonthAnnual = Math.floor(annual / 12);
  const freeDailyLimit = parseInt(settings.free_daily_limit ?? "10", 10);
  const BASE_MONTHLY = 290;
  res.json({
    subscriptionPriceRub: String(monthly),
    subscriptionBasePriceRub: String(BASE_MONTHLY),
    subscriptionPriceAnnualRub: String(annual),
    subscriptionPricePerMonthAnnualRub: String(perMonthAnnual),
    freeDailyLimit: Number.isFinite(freeDailyLimit) && freeDailyLimit > 0 ? freeDailyLimit : 10,
  });
});

router.use(adminRouter);

export default router;
