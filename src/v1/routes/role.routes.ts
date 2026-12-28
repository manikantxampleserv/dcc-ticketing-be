import { authenticateToken, requireAdmin } from "../../middlewares/auth";
import { roleController } from "../controllers/role.controller";
import { Router } from "express";
import { validate } from "../../middlewares/validate";
import {
  createRoleValidation,
  updateRoleValidation,
} from "../../v1/validators/role.validator";

const router = Router();

router.post(
  "/role",
  authenticateToken,
  requireAdmin,
  createRoleValidation,
  validate,
  roleController.createRole
);

router.get("/role/:id", authenticateToken, roleController.getRoleById);

router.get("/role", authenticateToken, roleController.getAllRole);

router.put(
  "/role/:id",
  authenticateToken,
  requireAdmin,
  updateRoleValidation,
  validate,
  roleController.updateRole
);

router.delete(
  "/role/:id",
  authenticateToken,
  requireAdmin,
  roleController.deleteRole
);

router.get(
  "/role-permissions",
  authenticateToken,
  requireAdmin,
  roleController.getRolePermissions
);

router.get(
  "/my-permissions",
  authenticateToken,
  roleController.getMyPermissions
);

router.put(
  "/role-permissions/:roleId",
  authenticateToken,
  requireAdmin,
  roleController.updateRolePermissions
);

export default router;
