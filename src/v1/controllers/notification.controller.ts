// v1/routes/notificationRoutes.ts
import { Request, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { AuthRequest } from "../../middlewares/auth";
import notificationService from "../services/notification";

const prisma = new PrismaClient();

// Get user notifications
export const notificationController = {
  async getNotifications(req: Request, res: Response): Promise<void> {
    try {
      const userId = parseInt(req.params.userId, 10);
      if (!Number.isFinite(userId) || userId <= 0) {
        res.status(400).json({ success: false, error: "Invalid user ID" });
        return;
      }

      const authUserId = (req as AuthRequest).user?.id;
      if (authUserId && authUserId !== userId) {
        res.status(403).json({ success: false, error: "Access denied" });
        return;
      }

      const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
      const filter = String(req.query.filter || "all").toLowerCase();
      const pageSize = Math.min(
        100,
        Math.max(1, parseInt(req.query.pageSize as string, 10) || 50),
      );
      const skip = (page - 1) * pageSize;

      // Always fetch unread notifications (ordered newest first)
      const unreadNotifications = await prisma.notifications.findMany({
        where: { user_id: userId, read: false },
        orderBy: { created_at: "desc" },
      });

      const totalRead = await prisma.notifications.count({
        where: { user_id: userId, read: true },
      });

      const unreadCount = unreadNotifications.length;
      let notifications = unreadNotifications;
      let totalCount = unreadCount + totalRead;

      if (filter === "unread") {
        notifications = unreadNotifications.slice(skip, skip + pageSize);
        totalCount = unreadCount;
      } else if (filter === "read") {
        notifications = await prisma.notifications.findMany({
          where: { user_id: userId, read: true },
          orderBy: { created_at: "desc" },
          skip,
          take: pageSize,
        });
        totalCount = totalRead;
      } else {
        const readSkip = page === 1 ? 0 : Math.max(0, skip - unreadCount);
        const readNotifications = await prisma.notifications.findMany({
          where: { user_id: userId, read: true },
          orderBy: { created_at: "desc" },
          skip: readSkip,
          take: pageSize,
        });
        notifications =
          page === 1
            ? [...unreadNotifications, ...readNotifications]
            : readNotifications;
        totalCount = unreadCount + totalRead;
      }

      res.json({
        success: true,
        data: {
          notifications,
          unreadCount,
          pagination: {
            page,
            pageSize,
            totalCount,
            totalPages: Math.ceil(totalCount / pageSize),
            hasMore: skip + notifications.length < totalCount,
          },
        },
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  },

  // Mark notification as read (optionally marking all unread notifications for its ticket)
  async markNotificationRead(req: Request, res: Response): Promise<void> {
    try {
      const notificationId = parseInt(req.params.id, 10);
      if (!Number.isFinite(notificationId) || notificationId <= 0) {
        res.status(400).json({ success: false, error: "Invalid notification ID" });
        return;
      }

      const authUserId = (req as AuthRequest).user?.id;
      const markTicket =
        req.query.markTicket === "true" || req.body?.markTicket === true;

      const result = await notificationService.markAsRead(
        notificationId,
        authUserId,
        markTicket,
      );

      if (!result.found) {
        res.status(404).json({ success: false, error: "Notification not found" });
        return;
      }

      res.json({
        success: true,
        data: {
          ticketId: result.ticketId,
          updatedCount: result.updatedCount,
          unreadCount: result.unreadCount,
        },
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  },

  // Mark all unread notifications for a ticket as read for the authenticated user
  async markTicketNotificationsRead(req: Request, res: Response): Promise<void> {
    try {
      const authUserId = (req as AuthRequest).user?.id;
      const ticketId = parseInt(req.params.ticketId, 10);

      if (!authUserId) {
        res.status(401).json({ success: false, error: "Authentication required" });
        return;
      }
      if (!Number.isFinite(ticketId) || ticketId <= 0) {
        res.status(400).json({ success: false, error: "Invalid ticket ID" });
        return;
      }

      const result = await notificationService.markTicketAsRead(
        authUserId,
        ticketId,
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  },

  // Mark all as read
  async markAllNotificationRead(req: Request, res: Response): Promise<void> {
    try {
      const userId = parseInt(req.params.userId, 10);
      if (!Number.isFinite(userId) || userId <= 0) {
        res.status(400).json({ success: false, error: "Invalid user ID" });
        return;
      }

      const authUserId = (req as AuthRequest).user?.id;
      if (authUserId && authUserId !== userId) {
        res.status(403).json({ success: false, error: "Access denied" });
        return;
      }

      const result = await notificationService.markAllAsRead(userId);
      res.json({ success: true, data: result });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  },

  // Get notification settings
  async getNotificationSettings(req: Request, res: Response): Promise<void> {
    try {
      const userId = Number(req.params.userId);
      const authUserId = Number((req as any).user?.id);
      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(400).json({ success: false, error: "Invalid user ID" });
        return;
      }
      if (!Number.isInteger(authUserId) || authUserId !== userId) {
        res.status(403).json({ success: false, error: "Access denied" });
        return;
      }

      let settings = await prisma.notification_settings.findFirst({
        where: { agent_id: userId },
      });

      if (!settings) {
        settings = await prisma.notification_settings.create({
          data: {
            agent_id: userId,
            email_notifications: true,
            sla_warnings: true,
            new_ticket_alerts: true,
            escalation_alerts: true,
            customer_feedback_alerts: true,
            warning_threshold_percent: 80,
          },
        });
      }

      res.json({
        success: true,
        data: settings,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  },

  // Get unread count
  async getUnreadCount(req: Request, res: Response): Promise<void> {
    try {
      const userId = Number(req.params.userId);
      const authUserId = Number((req as any).user?.id);
      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(400).json({ success: false, error: "Invalid user ID" });
        return;
      }
      if (!Number.isInteger(authUserId) || authUserId !== userId) {
        res.status(403).json({ success: false, error: "Access denied" });
        return;
      }
      const count = await notificationService.getUnreadCount(userId);
      res.json({
        success: true,
        data: { count },
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  },
};
