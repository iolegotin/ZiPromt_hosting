import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import authRouter from "./auth.js";
import translationsRouter from "./translations.js";
import adminRouter from "./admin.js";
import paymentsRouter from "./payments.js";
import { getSettings } from "../lib/settings.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(translationsRouter);
router.use(paymentsRouter);

// Public settings — no auth required
router.get("/settings/public", async (_req, res) => {
  const settings = await getSettings();
  res.json({ subscriptionPriceRub: settings.subscription_price_rub ?? "299" });
});

router.use(adminRouter);

export default router;
