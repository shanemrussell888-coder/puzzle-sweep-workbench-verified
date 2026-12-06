import { Router, type IRouter } from "express";
import healthRouter from "./health";
import chainRouter from "./chain";
import puzzlesRouter from "./puzzles";

const router: IRouter = Router();

router.use(healthRouter);
router.use(chainRouter);
router.use(puzzlesRouter);

export default router;
