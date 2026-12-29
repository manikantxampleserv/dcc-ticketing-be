import { Response } from "express";
import { AuthRequest } from "../../middlewares/auth";
import prisma from "../../utils/prisma.config";
import { paginate } from "../../utils/pagination";
import {
  GROUP_BY_PURPOSES,
  VALID_GROUP_PURPOSES,
  getGroupPurposeDefinition,
} from "../../constants/groupPurposes";
import { ensureNotificationGroupTables } from "../services/groupNotification.service";

function formatMemberUser(user: any) {
  if (!user) return null;
  const avatar =
    user.avatar && !/^https?:\/\//.test(user.avatar)
      ? `${process.env.BACKBLAZE_BUCKET_URL}/${user.avatar}`
      : user.avatar || null;

  return {
    id: Number(user.id),
    first_name: user.first_name || "",
    last_name: user.last_name || "",
    username: user.username || "",
    email: user.email || "",
    avatar,
    is_active: user.is_active !== false,
    role: user.user_role?.name || "",
    department: user.user_department?.department_name || "",
  };
}

type FormattedMemberUser = NonNullable<ReturnType<typeof formatMemberUser>>;

function serializeGroup(group: any) {
  const purposeMeta = getGroupPurposeDefinition(group.purpose);
  const members: FormattedMemberUser[] = Array.isArray(group.members)
    ? group.members
        .map((m: any) => formatMemberUser(m.user))
        .filter((u: FormattedMemberUser | null): u is FormattedMemberUser => Boolean(u))
    : [];

  return {
    id: group.id,
    group_name: group.group_name,
    purpose: group.purpose,
    purpose_label: purposeMeta?.label || group.purpose,
    purpose_description: purposeMeta?.description || "",
    purpose_category: purposeMeta?.category || "",
    description: group.description || "",
    is_active: group.is_active ?? true,
    created_by: group.created_by ?? null,
    updated_by: group.updated_by ?? null,
    created_at: group.created_at,
    updated_at: group.updated_at,
    user_ids: members.map((u) => u.id),
    users: members,
    member_count: members.length,
  };
}

const groupInclude = {
  members: {
    orderBy: { id: "asc" as const },
    include: {
      user: {
        select: {
          id: true,
          first_name: true,
          last_name: true,
          username: true,
          email: true,
          avatar: true,
          is_active: true,
          user_role: { select: { name: true } },
          user_department: { select: { department_name: true } },
        },
      },
    },
  },
};

function sendError(res: Response, message: string, statusCode = 400): void {
  res.status(statusCode).json({
    success: false,
    error: message,
    message,
  });
}

function parseUserIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((val) => Number(val))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  );
}

export const groupController = {
  async getGroupPurposes(_req: AuthRequest, res: Response): Promise<void> {
    try {
      let existingGroups: Array<{
        id: number;
        group_name: string;
        purpose: string;
        is_active: boolean;
      }> = [];

      try {
        await ensureNotificationGroupTables();

        if (typeof prisma.notification_groups?.findMany === "function") {
          existingGroups = await prisma.notification_groups.findMany({
            select: {
              id: true,
              group_name: true,
              purpose: true,
              is_active: true,
            },
          });
        }
      } catch (dbError: any) {
        console.warn(
          "getGroupPurposes: failed to load existing groups, returning static purpose list:",
          dbError?.message || dbError,
        );
      }

      const byPurpose = new Map(existingGroups.map((g) => [g.purpose, g]));

      const purposes = GROUP_BY_PURPOSES.map((p) => {
        const assigned = byPurpose.get(p.key);
        return {
          ...p,
          is_assigned: Boolean(assigned),
          assigned_group_id: assigned?.id ?? null,
          assigned_group_name: assigned?.group_name ?? null,
          assigned_group_active: assigned?.is_active ?? null,
        };
      });

      res.success("Group purposes retrieved successfully", purposes, 200);
    } catch (error: any) {
      console.error("getGroupPurposes error:", error);
      sendError(res, error?.message || "Failed to fetch group purposes", 500);
    }
  },

  async getAllGroups(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureNotificationGroupTables();

      const {
        page = "1",
        limit = "10",
        search = "",
        purpose = "",
        activeOnly = "",
      } = req.query;

      const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
      const limitNum = Math.min(
        200,
        Math.max(1, parseInt(limit as string, 10) || 10),
      );
      const trimmedSearch = typeof search === "string" ? search.trim() : "";
      const trimmedPurpose = typeof purpose === "string" ? purpose.trim() : "";

      const filters: any = {};

      if (activeOnly === "true" || activeOnly === "1") {
        filters.is_active = true;
      } else if (activeOnly === "false" || activeOnly === "0") {
        filters.is_active = false;
      }

      if (trimmedPurpose && trimmedPurpose !== "all") {
        filters.purpose = trimmedPurpose;
      }

      if (trimmedSearch) {
        const matchingPurposeKeys = GROUP_BY_PURPOSES.filter(
          (p) =>
            p.label.toLowerCase().includes(trimmedSearch.toLowerCase()) ||
            p.key.toLowerCase().includes(trimmedSearch.toLowerCase()),
        ).map((p) => p.key);

        filters.OR = [
          { group_name: { contains: trimmedSearch } },
          { purpose: { contains: trimmedSearch } },
          { description: { contains: trimmedSearch } },
          ...(matchingPurposeKeys.length > 0
            ? [{ purpose: { in: matchingPurposeKeys } }]
            : []),
          {
            members: {
              some: {
                user: {
                  OR: [
                    { first_name: { contains: trimmedSearch } },
                    { last_name: { contains: trimmedSearch } },
                    { email: { contains: trimmedSearch } },
                  ],
                },
              },
            },
          },
        ];
      }

      const { data, pagination } = await paginate({
        model: prisma.notification_groups,
        filters,
        include: groupInclude,
        page: pageNum,
        limit: limitNum,
        orderBy: { id: "desc" },
      });

      res.success(
        "Groups retrieved successfully",
        data.map(serializeGroup),
        200,
        pagination,
      );
    } catch (error: any) {
      console.error("getAllGroups error:", error);
      sendError(res, error?.message || "Failed to retrieve groups", 500);
    }
  },

  async getGroupById(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureNotificationGroupTables();

      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        sendError(res, "Invalid group ID", 400);
        return;
      }

      const group = await prisma.notification_groups.findUnique({
        where: { id },
        include: groupInclude,
      });

      if (!group) {
        sendError(res, "Group not found", 404);
        return;
      }

      res.success("Group retrieved successfully", serializeGroup(group), 200);
    } catch (error: any) {
      console.error("getGroupById error:", error);
      sendError(res, error?.message || "Failed to retrieve group", 500);
    }
  },

  async createGroup(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureNotificationGroupTables();

      const { group_name, purpose, description, is_active, user_ids } =
        req.body || {};

      const cleanName =
        typeof group_name === "string" ? group_name.trim() : "";
      if (!cleanName) {
        sendError(res, "Group name is required", 400);
        return;
      }

      const cleanPurpose = typeof purpose === "string" ? purpose.trim() : "";
      if (!cleanPurpose || !VALID_GROUP_PURPOSES.has(cleanPurpose)) {
        sendError(res, "Please select a valid group purpose", 400);
        return;
      }

      const memberIds = parseUserIds(user_ids);
      if (memberIds.length === 0) {
        sendError(res, "Please select at least one user for the group", 400);
        return;
      }

      // Enforce only ONE group per purpose
      const existingForPurpose = await prisma.notification_groups.findUnique({
        where: { purpose: cleanPurpose },
        select: { id: true, group_name: true },
      });

      if (existingForPurpose) {
        const purposeMeta = getGroupPurposeDefinition(cleanPurpose);
        sendError(
          res,
          `A group ("${existingForPurpose.group_name}") already exists for purpose "${purposeMeta?.label || cleanPurpose}". Only one group per purpose is allowed.`,
          409,
        );
        return;
      }

      const validUsers = await prisma.users.findMany({
        where: { id: { in: memberIds } },
        select: { id: true },
      });

      if (validUsers.length === 0) {
        sendError(res, "None of the selected users were found", 400);
        return;
      }

      const validMemberIds = validUsers.map((u) => u.id);
      const actorId = req.user?.id ? Number(req.user.id) : null;

      const created = await prisma.$transaction(async (tx) => {
        const group = await tx.notification_groups.create({
          data: {
            group_name: cleanName,
            purpose: cleanPurpose,
            description:
              typeof description === "string" && description.trim()
                ? description.trim()
                : null,
            is_active:
              is_active !== undefined
                ? is_active === true || String(is_active).toLowerCase() === "true"
                : true,
            created_by: actorId,
            updated_by: actorId,
            created_at: new Date(),
            updated_at: new Date(),
          },
        });

        await tx.notification_group_members.createMany({
          data: validMemberIds.map((uid) => ({
            group_id: group.id,
            user_id: uid,
          })),
        });

        return tx.notification_groups.findUnique({
          where: { id: group.id },
          include: groupInclude,
        });
      });

      res.success(
        "Group created successfully",
        serializeGroup(created),
        201,
      );
    } catch (error: any) {
      if (error?.code === "P2002") {
        sendError(
          res,
          "A group already exists for this purpose. Only one group per purpose is allowed.",
          409,
        );
        return;
      }
      console.error("createGroup error:", error);
      sendError(res, error?.message || "Failed to create group", 500);
    }
  },

  async updateGroup(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureNotificationGroupTables();

      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        sendError(res, "Invalid group ID", 400);
        return;
      }

      const existing = await prisma.notification_groups.findUnique({
        where: { id },
      });

      if (!existing) {
        sendError(res, "Group not found", 404);
        return;
      }

      const { group_name, purpose, description, is_active, user_ids } =
        req.body || {};

      const updateData: any = {
        updated_by: req.user?.id ? Number(req.user.id) : null,
        updated_at: new Date(),
      };

      if (group_name !== undefined) {
        const cleanName =
          typeof group_name === "string" ? group_name.trim() : "";
        if (!cleanName) {
          sendError(res, "Group name cannot be empty", 400);
          return;
        }
        updateData.group_name = cleanName;
      }

      if (purpose !== undefined) {
        const cleanPurpose =
          typeof purpose === "string" ? purpose.trim() : "";
        if (!cleanPurpose || !VALID_GROUP_PURPOSES.has(cleanPurpose)) {
          sendError(res, "Please select a valid group purpose", 400);
          return;
        }

        if (cleanPurpose !== existing.purpose) {
          const duplicate = await prisma.notification_groups.findFirst({
            where: {
              purpose: cleanPurpose,
              id: { not: id },
            },
            select: { id: true, group_name: true },
          });
          if (duplicate) {
            const purposeMeta = getGroupPurposeDefinition(cleanPurpose);
            sendError(
              res,
              `A group ("${duplicate.group_name}") already exists for purpose "${purposeMeta?.label || cleanPurpose}". Only one group per purpose is allowed.`,
              409,
            );
            return;
          }
        }
        updateData.purpose = cleanPurpose;
      }

      if (description !== undefined) {
        updateData.description =
          typeof description === "string" && description.trim()
            ? description.trim()
            : null;
      }

      if (is_active !== undefined) {
        updateData.is_active =
          is_active === true || String(is_active).toLowerCase() === "true";
      }

      let validMemberIds: number[] | null = null;
      if (user_ids !== undefined) {
        const parsedIds = parseUserIds(user_ids);
        if (parsedIds.length === 0) {
          sendError(res, "Please select at least one user for the group", 400);
          return;
        }

        const validUsers = await prisma.users.findMany({
          where: { id: { in: parsedIds } },
          select: { id: true },
        });
        if (validUsers.length === 0) {
          sendError(res, "None of the selected users were found", 400);
          return;
        }
        validMemberIds = validUsers.map((u) => u.id);
      }

      const updated = await prisma.$transaction(async (tx) => {
        await tx.notification_groups.update({
          where: { id },
          data: updateData,
        });

        if (validMemberIds !== null) {
          await tx.notification_group_members.deleteMany({
            where: { group_id: id },
          });
          await tx.notification_group_members.createMany({
            data: validMemberIds.map((uid) => ({
              group_id: id,
              user_id: uid,
            })),
          });
        }

        return tx.notification_groups.findUnique({
          where: { id },
          include: groupInclude,
        });
      });

      res.success("Group updated successfully", serializeGroup(updated), 200);
    } catch (error: any) {
      if (error?.code === "P2002") {
        sendError(
          res,
          "A group already exists for this purpose. Only one group per purpose is allowed.",
          409,
        );
        return;
      }
      console.error("updateGroup error:", error);
      sendError(res, error?.message || "Failed to update group", 500);
    }
  },

  async deleteGroup(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureNotificationGroupTables();

      const bodyIds = req.body?.ids;
      const singleBodyId = req.body?.id;
      const paramId = req.params?.id ? Number(req.params.id) : null;

      const ids = Array.isArray(bodyIds)
        ? bodyIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
        : [];

      if (ids.length > 0) {
        const deleted = await prisma.notification_groups.deleteMany({
          where: { id: { in: ids } },
        });
        res.success(
          `${deleted.count} group${deleted.count === 1 ? "" : "s"} deleted successfully`,
          { deleted_count: deleted.count },
          200,
        );
        return;
      }

      const targetId =
        paramId && Number.isInteger(paramId) && paramId > 0
          ? paramId
          : singleBodyId && Number.isInteger(Number(singleBodyId))
            ? Number(singleBodyId)
            : null;

      if (targetId) {
        const existing = await prisma.notification_groups.findUnique({
          where: { id: targetId },
          select: { id: true },
        });
        if (!existing) {
          sendError(res, "Group not found", 404);
          return;
        }

        await prisma.notification_groups.delete({ where: { id: targetId } });
        res.success(
          "Group deleted successfully",
          { deleted_id: targetId },
          200,
        );
        return;
      }

      sendError(
        res,
        "Please provide a valid group ID or 'ids[]' in the request body",
        400,
      );
    } catch (error: any) {
      console.error("deleteGroup error:", error);
      sendError(res, error?.message || "Failed to delete group", 500);
    }
  },
};
