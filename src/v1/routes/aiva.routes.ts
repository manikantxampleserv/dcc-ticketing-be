import { Router } from "express";
import { authenticateToken } from "../../middlewares/auth";
import { aivaController } from "../controllers/aiva.controller";

const router = Router();

router.get("/aiva/history", authenticateToken, aivaController.getHistory);
router.post("/aiva/sessions", authenticateToken, aivaController.createSession);
router.post("/aiva/ask", authenticateToken, aivaController.ask);
router.delete("/aiva/history", authenticateToken, aivaController.clearHistory);

export default router;
