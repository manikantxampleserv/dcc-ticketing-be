import { Router } from "express";
import { authenticateToken, requireAdmin } from "../../middlewares/auth";
import { microServiceController } from "../controllers/microService.controller";

const router = Router();

// Every authenticated user can read/use micro services
router.get(
  "/micro-services",
  authenticateToken,
  microServiceController.getAllMicroServices
);
router.get(
  "/micro-services/:id",
  authenticateToken,
  microServiceController.getMicroServiceById
);

// Only Admin users can create, update, or delete micro services
router.post(
  "/micro-services",
  authenticateToken,
  requireAdmin,
  microServiceController.createMicroService
);
router.put(
  "/micro-services/:id",
  authenticateToken,
  requireAdmin,
  microServiceController.updateMicroService
);
router.delete(
  "/micro-services/:id",
  authenticateToken,
  requireAdmin,
  microServiceController.deleteMicroService
);
router.delete(
  "/micro-services",
  authenticateToken,
  requireAdmin,
  microServiceController.deleteMicroService
);

export default router;
