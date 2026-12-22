import { NextFunction, Response, Router } from "express";
import { AuthRequest, authenticateToken } from "../../middlewares/auth";
import prisma from "../../utils/prisma.config";
import {
  getPermissionsForRole,
  isPrivilegedRoleName,
} from "../../utils/rolePermissions";
import { groupController } from "../controllers/group.controller";

const router = Router();

async function requireGroupByAccess(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.user?.id) {
    res.status(401).json({ success: false, error: "authentication_required" });
    return;
  }

  try {
    const dbUser = await prisma.users.findUnique({
      where: { id: req.user.id },
      select: {
        role_id: true,
        user_role: { select: { name: true } },
      },
    });

    const roleName = dbUser?.user_role?.name || "";
    if (isPrivilegedRoleName(roleName)) {
      next();
      return;
    }

    const permissions = dbUser
      ? await getPermissionsForRole(dbUser.role_id, roleName)
      : [];

    if (permissions.includes("group-by")) {
      next();
      return;
    }

    res.status(403).json({
      success: false,
      error: "access_denied",
      message: "You do not have permission to manage Group By groups",
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || "Failed to verify permissions",
    });
  }
}

router.get("/groups/purposes", authenticateToken, groupController.getGroupPurposes);
router.get("/groups", authenticateToken, requireGroupByAccess, groupController.getAllGroups);
router.get("/groups/:id", authenticateToken, requireGroupByAccess, groupController.getGroupById);
router.post("/groups", authenticateToken, requireGroupByAccess, groupController.createGroup);
router.put("/groups/:id", authenticateToken, requireGroupByAccess, groupController.updateGroup);
router.delete("/groups/:id", authenticateToken, requireGroupByAccess, groupController.deleteGroup);
router.delete("/groups", authenticateToken, requireGroupByAccess, groupController.deleteGroup);

export default router;
