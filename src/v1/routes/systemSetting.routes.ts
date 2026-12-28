import { Router } from "express";
import { systemSettingController } from "../controllers/systemSetting.controller";

import { authenticateToken, requireAdmin } from "../../middlewares/auth";
const router = Router();

router.post(
  "/system-setting",
  authenticateToken,
  requireAdmin,
  systemSettingController.createSystemSetting
);

router.get(
  "/system-setting/:id",
  authenticateToken,
  requireAdmin,
  systemSettingController.getSystemSettingById
);

router.get(
  "/system-setting",
  authenticateToken,
  requireAdmin,
  systemSettingController.getAllSystemSetting
);
router.delete(
  "/system-setting/:id",
  authenticateToken,
  requireAdmin,
  systemSettingController.deleteSystemSetting
);

router.put(
  "/system-setting/:id",
  authenticateToken,
  requireAdmin,
  systemSettingController.updateSystemSetting
);

router.post(
  "/system-setting/upsert",
  authenticateToken,
  requireAdmin,
  systemSettingController.upsertSystemSetting
);

export default router;
