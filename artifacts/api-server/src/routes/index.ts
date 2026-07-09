import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import authRouter from "./auth.js";
import translationsRouter from "./translations.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(translationsRouter);

export default router;
