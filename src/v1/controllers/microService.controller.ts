import { Response } from "express";
import { AuthRequest } from "../../middlewares/auth";
import prisma from "../../utils/prisma.config";
import { paginate } from "../../utils/pagination";

let microServicesTableChecked = false;

/**
 * Ensures the `micro_services` table exists in SQL Server automatically.
 */
export async function ensureMicroServicesTable(): Promise<void> {
  if (microServicesTableChecked) return;
  try {
    await prisma.$executeRawUnsafe(`
      IF OBJECT_ID('micro_services', 'U') IS NULL
      BEGIN
        CREATE TABLE micro_services (
          id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
          service_name NVARCHAR(200) NOT NULL,
          category NVARCHAR(100) NULL,
          description NVARCHAR(MAX) NOT NULL,
          is_active BIT NULL DEFAULT 1,
          created_by INT NULL,
          updated_by INT NULL,
          created_at DATETIME2 NULL DEFAULT GETDATE(),
          updated_at DATETIME2 NULL DEFAULT GETDATE()
        );
        CREATE INDEX IX_micro_services_is_active ON micro_services(is_active);
        CREATE INDEX IX_micro_services_service_name ON micro_services(service_name);
      END
    `);
    microServicesTableChecked = true;
  } catch (err) {
    console.warn("⚠️ Could not verify micro_services table:", err);
  }
}

const serializeMicroService = (item: any) => ({
  id: item.id,
  service_name: item.service_name,
  category: item.category || "",
  description: item.description,
  is_active: item.is_active ?? true,
  created_by: item.created_by ?? null,
  updated_by: item.updated_by ?? null,
  created_at: item.created_at,
  updated_at: item.updated_at,
});

const hasMeaningfulContent = (htmlOrText: unknown): boolean => {
  if (typeof htmlOrText !== "string") return false;
  const trimmed = htmlOrText.trim();
  if (!trimmed) return false;
  const plain = trimmed
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .trim();
  return Boolean(plain) || /<(img|table|hr)\b/i.test(trimmed);
};

export const microServiceController = {
  async createMicroService(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureMicroServicesTable();

      const { service_name, category, description, is_active } = req.body || {};
      const cleanName = typeof service_name === "string" ? service_name.trim() : "";

      if (!cleanName) {
        res.error("Service name is required", 400);
        return;
      }

      if (!hasMeaningfulContent(description)) {
        res.error("Reply description is required", 400);
        return;
      }

      const created = await prisma.micro_services.create({
        data: {
          service_name: cleanName,
          category: typeof category === "string" && category.trim() ? category.trim() : null,
          description: String(description).trim(),
          is_active: is_active !== undefined ? Boolean(is_active) : true,
          created_by: req.user?.id ?? null,
          updated_by: req.user?.id ?? null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      });

      res.success(
        "Micro service created successfully",
        serializeMicroService(created),
        201
      );
    } catch (error: any) {
      console.error("createMicroService error:", error);
      res.error(error?.message || "Failed to create micro service");
    }
  },

  async getAllMicroServices(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureMicroServicesTable();

      const {
        page = "1",
        limit = "10",
        search = "",
        activeOnly = "",
      } = req.query;

      const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
      const limitNum = Math.min(200, Math.max(1, parseInt(limit as string, 10) || 10));
      const trimmedSearch = typeof search === "string" ? search.trim() : "";

      const filters: any = {};

      if (activeOnly === "true" || activeOnly === "1") {
        filters.is_active = true;
      }

      if (trimmedSearch) {
        filters.OR = [
          { service_name: { contains: trimmedSearch } },
          { category: { contains: trimmedSearch } },
          { description: { contains: trimmedSearch } },
        ];
      }

      const { data, pagination } = await paginate({
        model: prisma.micro_services,
        filters,
        page: pageNum,
        limit: limitNum,
        orderBy: { id: "desc" },
      });

      res.success(
        "Micro services retrieved successfully",
        data.map(serializeMicroService),
        200,
        pagination
      );
    } catch (error: any) {
      console.error("getAllMicroServices error:", error);
      res.error(error?.message || "Failed to fetch micro services");
    }
  },

  async getMicroServiceById(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureMicroServicesTable();

      const id = Number(req.params.id);
      if (!Number.isFinite(id)) {
        res.error("Invalid micro service ID", 400);
        return;
      }

      const item = await prisma.micro_services.findUnique({ where: { id } });
      if (!item) {
        res.error("Micro service not found", 404);
        return;
      }

      res.success(
        "Micro service retrieved successfully",
        serializeMicroService(item),
        200
      );
    } catch (error: any) {
      console.error("getMicroServiceById error:", error);
      res.error(error?.message || "Failed to retrieve micro service");
    }
  },

  async updateMicroService(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureMicroServicesTable();

      const id = Number(req.params.id);
      if (!Number.isFinite(id)) {
        res.error("Invalid micro service ID", 400);
        return;
      }

      const existing = await prisma.micro_services.findUnique({ where: { id } });
      if (!existing) {
        res.error("Micro service not found", 404);
        return;
      }

      const { service_name, category, description, is_active } = req.body || {};
      const dataToUpdate: any = {
        updated_by: req.user?.id ?? null,
        updated_at: new Date(),
      };

      if (service_name !== undefined) {
        const cleanName = typeof service_name === "string" ? service_name.trim() : "";
        if (!cleanName) {
          res.error("Service name cannot be empty", 400);
          return;
        }
        dataToUpdate.service_name = cleanName;
      }

      if (category !== undefined) {
        dataToUpdate.category =
          typeof category === "string" && category.trim() ? category.trim() : null;
      }

      if (description !== undefined) {
        if (!hasMeaningfulContent(description)) {
          res.error("Reply description cannot be empty", 400);
          return;
        }
        dataToUpdate.description = String(description).trim();
      }

      if (is_active !== undefined) {
        dataToUpdate.is_active = Boolean(is_active);
      }

      const updated = await prisma.micro_services.update({
        where: { id },
        data: dataToUpdate,
      });

      res.success(
        "Micro service updated successfully",
        serializeMicroService(updated),
        200
      );
    } catch (error: any) {
      console.error("updateMicroService error:", error);
      res.error(error?.message || "Failed to update micro service");
    }
  },

  async deleteMicroService(req: AuthRequest, res: Response): Promise<void> {
    try {
      await ensureMicroServicesTable();

      const bodyIds = req.body?.ids;
      const ids = Array.isArray(bodyIds)
        ? bodyIds.map(Number).filter((n) => Number.isFinite(n))
        : [];
      const paramId = req.params.id ? Number(req.params.id) : null;

      if (ids.length > 0) {
        const deleted = await prisma.micro_services.deleteMany({
          where: { id: { in: ids } },
        });
        res.success(
          `${deleted.count} micro service${deleted.count === 1 ? "" : "s"} deleted successfully`,
          { deleted_count: deleted.count },
          200
        );
        return;
      }

      if (paramId && Number.isFinite(paramId)) {
        const existing = await prisma.micro_services.findUnique({
          where: { id: paramId },
          select: { id: true },
        });
        if (!existing) {
          res.error("Micro service not found", 404);
          return;
        }

        await prisma.micro_services.delete({ where: { id: paramId } });
        res.success("Micro service deleted successfully", { deleted_id: paramId }, 200);
        return;
      }

      res.error(
        "Invalid id provided. Provide :id param or body { ids: number[] }",
        400
      );
    } catch (error: any) {
      console.error("deleteMicroService error:", error);
      res.error(error?.message || "Failed to delete micro service");
    }
  },
};
