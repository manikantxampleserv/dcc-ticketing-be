import { Request, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { paginate } from "../../utils/pagination";
import { validationResult } from "express-validator";
import { AuthRequest } from "../../middlewares/auth";
import {
  APP_SECTIONS,
  getAllRolesWithPermissions,
  getPermissionsForRole,
  isPrivilegedRoleName,
  saveRolePermissions,
} from "../../utils/rolePermissions";
const prisma = new PrismaClient();

const serializeRole = (
  role: any,
  includeCreatedAt = false,
  includeUpdatedAt = false
) => ({
  id: role.id,
  name: role.name,
  is_active:
    role.is_active === true ||
    String(role.is_active || "").trim().toUpperCase() === "Y" ||
    String(role.is_active || "").trim().toLowerCase() === "true",
  ...(includeCreatedAt && { created_at: role.created_at }),
  ...(includeUpdatedAt && { updated_at: role.updated_at }),
});

export const roleController = {
  async createRole(req: Request, res: Response): Promise<void> {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        const firstError = errors.array()[0];
        res.status(400).json({
          success: false,
          error: firstError.msg,
        });
        return;
      }
      const { name, is_active } = req.body;

      const role = await prisma.role.create({
        data: {
          name,
          is_active: is_active === true || is_active === "true" ? "Y" : "N",
        },
      });

      res.status(201).send({
        success: true,
        message: "Role created successfully",
        data: serializeRole(role, true, false),
      });
    } catch (error: any) {
      console.error(error);
      res.status(500).send({
        success: false,
        error: error.message,
      });
    }
  },

  async getRoleById(req: Request, res: Response): Promise<void> {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        const firstError = errors.array()[0];
        res.status(400).json({
          success: false,
          error: firstError.msg,
        });
        return;
      }
      const id = Number(req.params.id);
      const role = await prisma.role.findUnique({ where: { id } });
      if (!role) {
        res.status(404).send({ success: false, message: "Roles not found" });
        return;
      }
      res.status(200).send({
        success: true,
        message: "Roles found successfully",
        data: serializeRole(role, true, true),
      });
    } catch (error: any) {
      res.status(500).send({
        success: false,
        error: error.message,
      });
    }
  },

  async updateRole(req: Request, res: Response): Promise<void> {
    try {
      const { created_at, updated_at, ...roleData } = req.body;

      if (roleData.is_active !== undefined) {
        roleData.is_active =
          roleData.is_active === true || roleData.is_active === "true"
            ? "Y"
            : "N";
      }

      const role = await prisma.role.update({
        where: { id: Number(req.params.id) },
        data: {
          ...roleData,
          created_at: created_at ? new Date(created_at) : undefined,
          updated_at: updated_at ? new Date(updated_at) : new Date(),
        },
      });

      res.status(200).send({
        success: true,
        message: "Role updated successfully",
        data: serializeRole(role, false, true),
      });
    } catch (error: any) {
      console.error(error);
      res.status(500).send({
        success: false,
        message: error.message,
      });
    }
  },

  async deleteRole(req: Request, res: Response): Promise<void> {
    try {
      await prisma.role.delete({
        where: { id: Number(req.params.id) },
      });
      res.status(200).send({
        success: true,
        message: "Role deleted successfully",
      });
    } catch (error) {
      res.status(500).send({
        success: false,
        message: "Internal Server Error",
      });
    }
  },

  async getAllRole(req: Request, res: Response): Promise<void> {
    try {
      const { page = "1", limit = "10", search = "" } = req.query;
      const page_num = parseInt(page as string, 10);
      const limit_num = parseInt(limit as string, 10);
      const searchLower = (search as string).toLowerCase();
      const filters: any = search
        ? {
            name: {
              contains: searchLower,
            },
          }
        : {};
      const { data, pagination } = await paginate({
        model: prisma.role,
        filters,
        page: page_num,
        limit: limit_num,
        orderBy: { id: "desc" },
      });
      res.status(200).send({
        success: true,
        message: "Role  retrieved successfully",
        data: data.map((role: any) => serializeRole(role, true, true)),
        pagination,
      });
    } catch (error: any) {
      res.status(500).send({
        success: false,
        error: error.message,
      });
    }
  },

  async getRolePermissions(_req: Request, res: Response): Promise<void> {
    try {
      const roles = await getAllRolesWithPermissions();
      res.status(200).send({
        success: true,
        message: "Role permissions retrieved successfully",
        data: {
          sections: APP_SECTIONS,
          roles,
        },
      });
    } catch (error: any) {
      res.status(500).send({
        success: false,
        error: error.message,
      });
    }
  },

  async getMyPermissions(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ success: false, error: "Unauthorized" });
        return;
      }

      const dbUser = await prisma.users.findUnique({
        where: { id: userId },
        select: {
          id: true,
          role_id: true,
          user_role: { select: { id: true, name: true } },
        },
      });

      if (!dbUser) {
        res.status(404).json({ success: false, error: "User not found" });
        return;
      }

      const roleName = dbUser.user_role?.name || "";
      const permissions = await getPermissionsForRole(dbUser.role_id, roleName);

      res.status(200).json({
        success: true,
        data: {
          role_id: dbUser.role_id,
          role_name: roleName,
          is_admin_equivalent: isPrivilegedRoleName(roleName),
          permissions,
          sections: APP_SECTIONS,
        },
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  },

  async updateRolePermissions(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ success: false, error: "Unauthorized" });
        return;
      }

      const dbUser = await prisma.users.findUnique({
        where: { id: userId },
        select: {
          role_id: true,
          user_role: { select: { name: true } },
        },
      });

      const callerRoleName = dbUser?.user_role?.name || "";
      const callerPermissions = dbUser
        ? await getPermissionsForRole(dbUser.role_id, callerRoleName)
        : [];

      if (
        !isPrivilegedRoleName(callerRoleName) &&
        !callerPermissions.includes("roles")
      ) {
        res.status(403).json({
          success: false,
          error: "access_denied",
          message: "You do not have permission to update role permissions",
        });
        return;
      }

      const roleId = Number(req.params.roleId);
      if (!Number.isFinite(roleId) || roleId <= 0) {
        res.status(400).json({ success: false, error: "Invalid roleId" });
        return;
      }

      const { permissions, resetToDefault } = req.body || {};
      const updated = await saveRolePermissions(
        roleId,
        permissions,
        Boolean(resetToDefault),
      );

      res.status(200).json({
        success: true,
        message: resetToDefault
          ? "Role permissions reset to default"
          : "Role permissions updated successfully",
        data: updated,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  },
};
