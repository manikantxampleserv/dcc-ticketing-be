import { Router } from "express";
import { authenticateToken, requireAdmin } from "../../middlewares/auth";
import { emailConfigurationController } from "../controllers/emailConfiguration.controller";

const router = Router();

router.post(
  "/email-configuration",
  authenticateToken,
  requireAdmin,
  emailConfigurationController.createEmailConfiguration
);

router.get(
  "/email-configuration/:id",
  authenticateToken,
  requireAdmin,
  emailConfigurationController.getEmailConfigurationById
);

router.get(
  "/email-configuration",
  authenticateToken,
  requireAdmin,
  emailConfigurationController.getAllEmailConfiguration
);

router.put(
  "/email-configuration/:id",
  authenticateToken,
  requireAdmin,
  emailConfigurationController.updateEmailConfiguration
);

router.delete(
  "/email-configuration/:id",
  authenticateToken,
  requireAdmin,
  emailConfigurationController.deleteEmailConfiguration
);
router.post(
  "/email-configuration/upsert",
  authenticateToken,
  requireAdmin,
  emailConfigurationController.upsertEmailConfiguration
);

export default router;
