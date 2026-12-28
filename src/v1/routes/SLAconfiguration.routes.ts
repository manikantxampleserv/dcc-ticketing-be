import { authenticateToken, requireAdmin } from "../../middlewares/auth";
import { SLAcontroller } from "../controllers/SLA.controller";
import { Router } from "express";

const router = Router();

router.post(
  "/SLA",
  authenticateToken,
  requireAdmin,
  SLAcontroller.createOrUpdate
);

router.get("/SLA/:id", authenticateToken, SLAcontroller.getSLAbyId);

router.get("/SLA", authenticateToken, SLAcontroller.getAllSLA);

router.delete(
  "/SLA/:id",
  authenticateToken,
  requireAdmin,
  SLAcontroller.deleteSLA
);

export default router;
