import { Request, Response } from "express";
import prisma from "../../utils/prisma.config";
import { paginate } from "../../utils/pagination";
import { clearMailerCache } from "../../types/sendCreatedResponse";
import emailService from "../../types/sendEmailComment";

const serializeEmailConfiguration = (
  email: any,
  includeCreatedAt = false,
  includeUpdatedAt = false
) => ({
  id: email.id,
  smtp_server: email.smtp_server,
  smtp_port: Number(email.smtp_port),
  username: email.username,
  has_password: Boolean(email.password),
  enable_tls: Boolean(email.enable_tls),
  from_email: email.from_email,
  from_name: email.from_name,
  auto_reply_enabled: Boolean(email.auto_reply_enabled),
  auto_reply_message: email.auto_reply_message ?? null,
  is_active: email.is_active,
  ...(includeCreatedAt && { created_at: email.created_at }),
  ...(includeUpdatedAt && { updated_at: email.updated_at }),
});

export const emailConfigurationController = {
  async createEmailConfiguration(req: Request, res: Response): Promise<void> {
    try {
      const {
        smtp_server,
        smtp_port,
        username,
        password,
        enable_tls,
        from_email,
        from_name,
        is_active,
        auto_reply_enabled,
        auto_reply_message,
      } = req.body;

      const emailConfiguration = await prisma.email_configurations.create({
        data: {
          smtp_server,
          smtp_port,
          username,
          password,
          enable_tls,
          from_email,
          from_name,
          is_active,
          auto_reply_enabled,
          auto_reply_message,
        },
      });
      clearMailerCache();
      emailService.clearConfigCache();

      res.success(
        "Email Configuration created successfully",
        serializeEmailConfiguration(emailConfiguration),
        201
      );
    } catch (error: any) {
      console.error(error);
      res.error(error.message);
    }
  },

  async getEmailConfigurationById(req: Request, res: Response): Promise<void> {
    try {
      const id = Number(req.params.id);
      const emailConfiguration = await prisma.email_configurations.findUnique({
        where: { id },
      });

      if (!emailConfiguration) {
        res.error("Email Configuration not found", 404);
        return;
      }
      res.success(
        "Email Configuration retrieved successfully",
        serializeEmailConfiguration(emailConfiguration),
        200
      );
    } catch (error: any) {
      res.error(error.message);
    }
  },

  // async updateEmailConfiguration(req: Request, res: Response): Promise<void> {
  //   try {
  //     const { created_at, updated_at, ...emailConfigurationData } = req.body;
  //     const emailConfiguration = await prisma.email_configurations.update({
  //       where: { id: Number(req.params.id) },
  //       data: {
  //         ...emailConfigurationData,
  //         created_at: created_at ? new Date(created_at) : new Date(),
  //         updated_at: updated_at ? new Date(updated_at) : new Date(),
  //       },
  //     });
  //     res.success(
  //       "Email Configuration updated successfully",
  //       serializeEmailConfiguration(emailConfiguration),
  //       200
  //     );
  //   } catch (error: any) {
  //     console.error(error);
  //     res.error(error.message);
  //   }
  // },

  async updateEmailConfiguration(req: Request, res: Response): Promise<void> {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.error("Invalid email configuration ID", 400);
        return;
      }

      const {
        smtp_server,
        smtp_port,
        username,
        password,
        enable_tls,
        from_email,
        from_name,
        is_active,
        auto_reply_enabled,
        auto_reply_message,
      } = req.body;

      const updateData: Record<string, any> = { updated_at: new Date() };
      if (smtp_server !== undefined) updateData.smtp_server = smtp_server;
      if (smtp_port !== undefined) updateData.smtp_port = Number(smtp_port);
      if (username !== undefined) updateData.username = username;
      if (typeof password === "string" && password.trim() !== "") {
        updateData.password = password;
      }
      if (enable_tls !== undefined) updateData.enable_tls = Boolean(enable_tls);
      if (from_email !== undefined) updateData.from_email = from_email;
      if (from_name !== undefined) updateData.from_name = from_name;
      if (is_active !== undefined) updateData.is_active = Boolean(is_active);
      if (auto_reply_enabled !== undefined) {
        updateData.auto_reply_enabled = Boolean(auto_reply_enabled);
      }
      if (auto_reply_message !== undefined) {
        updateData.auto_reply_message = auto_reply_message;
      }

      const emailConfiguration = await prisma.email_configurations.update({
        where: { id },
        data: updateData,
      });
      clearMailerCache();
      emailService.clearConfigCache();

      res.success(
        "Email Configuration updated successfully",
        serializeEmailConfiguration(emailConfiguration),
        200
      );
    } catch (error: any) {
      console.error("Error in updateEmailConfiguration:", error);
      res.error(error.message);
    }
  },
  async upsertEmailConfiguration(req: Request, res: Response): Promise<void> {
    try {
      const {
        id,
        smtp_server,
        smtp_port,
        username,
        password,
        enable_tls,
        from_email,
        from_name,
        is_active,
        auto_reply_enabled,
        auto_reply_message,
      } = req.body;

      const updateData: Record<string, any> = {
        smtp_server,
        smtp_port: smtp_port !== undefined ? Number(smtp_port) : undefined,
        username,
        enable_tls,
        from_email,
        from_name,
        is_active,
        auto_reply_enabled,
        auto_reply_message,
        updated_at: new Date(),
      };
      if (typeof password === "string" && password.trim() !== "") {
        updateData.password = password;
      }

      const emailConfiguration = await prisma.email_configurations.upsert({
        where: { id: id ?? 0 }, // if no id is passed, prisma won't find a match
        update: updateData,
        create: {
          smtp_server,
          smtp_port: Number(smtp_port),
          username,
          password,
          enable_tls,
          from_email,
          from_name,
          is_active,
          auto_reply_enabled,
          auto_reply_message,
        },
      });
      clearMailerCache();
      emailService.clearConfigCache();

      res.success(
        id
          ? "Email Configuration updated successfully"
          : "Email Configuration created successfully",
        serializeEmailConfiguration(emailConfiguration, true, true),
        id ? 200 : 201
      );
    } catch (error: any) {
      console.error("Error in upsertEmailConfiguration:", error);
      res.error(error.message);
    }
  },

  async deleteEmailConfiguration(req: Request, res: Response): Promise<void> {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.error("Invalid email configuration ID", 400);
        return;
      }
      await prisma.email_configurations.delete({
        where: { id },
      });
      res.success("Email Configuration deleted successfully", null, 200);
    } catch (error: any) {
      console.error("Error in deleteEmailConfiguration:", error);
      const status = error?.code === "P2025" ? 404 : 500;
      res.error(
        status === 404 ? "Email Configuration not found" : error.message,
        status
      );
    }
  },

  async getAllEmailConfiguration(req: Request, res: Response): Promise<void> {
    try {
      const { page = "1", limit = "10", search = "" } = req.query;
      const page_num = parseInt(page as string, 10);
      const limit_num = parseInt(limit as string, 10);
      const searchLower = (search as string).toLowerCase();
      const filters: any = search
        ? {
            username: {
              contains: searchLower,
            },
          }
        : {};
      const { data, pagination } = await paginate({
        model: prisma.email_configurations,
        filters,
        page: page_num,
        limit: limit_num,
        orderBy: { id: "desc" },
      });
      res.success(
        "Email Configurations retrieved successfully",
        data.map((email: any) =>
          serializeEmailConfiguration(email, true, true)
        ),
        200,
        pagination
      );
    } catch (error: any) {
      console.error(error);
      res.error(error.message);
    }
  },
};
