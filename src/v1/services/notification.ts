// services/notificationService.ts
import { PrismaClient } from "@prisma/client";
import nodemailer from "nodemailer";
import { Server as SocketIOServer } from "socket.io";
import { escapeEmailHtml, renderEmailDocument } from "../../utils/emailTemplate";

const prisma = new PrismaClient();

// Email configuration
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || "587"),
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

class NotificationService {
  private io: SocketIOServer | null = null;

  setSocketIO(io: SocketIOServer) {
    this.io = io;
  }

  /**
   * Send notification to users
   */
  async notify(type: string, userIds: number[], data: any): Promise<void> {
    try {
      // Get users with notification settings
      const users = await prisma.users.findMany({
        where: { id: { in: userIds } },
        include: { user_notification_setting: true },
      });

      // Filter users who want this notification
      const eligibleUsers = users.filter(async (user: any) => {
        const settings = user.user_notification_setting?.[0];

        if (type === "new_ticket" && settings?.new_ticket_alerts) {
          await this.createNotification(user.id, type, data);
        }
        if (type === "sla_warning" && settings?.sla_warnings) {
          await this.createNotification(user.id, type, data);
        }
        // if (settings?.email_notifications) {
        //    await EmailService.sendCommentEmailToCustomer(
        //   updatedTicket,
        //   comment,
        //   []
        // );
        //   // this.sendEmail(user, type, data);
        // }

        return true;
      });
      console.log("eligibleUsers", users);
      // Create and send notifications
      // for (const user of eligibleUsers) {

      //   // Send via Socket.IO
      //   // this.sendSocketNotification(user.id, notification);

      //   // Send email
      //   if (user.user_notification_setting?.[0]?.email_notifications) {
      //     this.sendEmail(user, type, data);
      //   }
      // }
    } catch (error) {
      console.error("❌ Notification error:", error);
    }
  }

  /**
   * Create notification in database
   */
  private async createNotification(userId: number, type: string, data: any) {
    const content = this.getContent(type, data);

    return await prisma.notifications.create({
      data: {
        user_id: userId,
        type,
        title: content.title,
        message: content.message,
        ticket_id: data.ticketId,
        read: false,
        sent_via: "in_app",
      },
    });
  }

  /**
   * Send via Socket.IO
   */
  // private sendSocketNotification(userId: number, notification: any) {
  //   if (!this.io) return;

  //   this.io.to(`user_${userId}`).emit("notification", {
  //     id: notification.id,
  //     type: notification.type,
  //     title: notification.title,
  //     message: notification.message,
  //     ticket_id: notification.ticket_id,
  //     created_at: notification.created_at,
  //   });
  //   const room_clients = this.io.sockets.adapter.rooms.get(`user_${userId}`);
  //   console.log(
  //     `👥 Clients in room user_${userId}:`,
  //     room_clients ? room_clients.size : 0
  //   );
  //   console.log(`📱 Socket notification sent to user ${userId}`);
  // }

  /**
   * Send email
   */
  private async sendEmail(user: any, type: string, data: any) {
    try {
      const content = this.getEmailContent(type, data, user);

      await transporter.sendMail({
        from: process.env.EMAIL_FROM,
        to: user.email,
        subject: content.subject,
        html: content.html,
      });

      console.log(`📧 Email sent to ${user.email}`);
    } catch (error) {
      console.error("❌ Email error:", error);
    }
  }

  /**
   * Get notification content
   */
  private getContent(type: string, data: any) {
    const templates = {
      new_ticket: {
        title: `New Ticket #${data.ticketNumber}`,
        message: `New ticket from ${data.customerName}: ${data.subject}`,
      },
      ticket_assigned: {
        title: `Ticket Assigned #${data.ticketNumber}`,
        message: `Ticket "${data.subject}" has been assigned to you`,
      },
      sla_warning: {
        title: `⚠️ SLA Warning - #${data.ticketNumber}`,
        message: `Ticket at ${data.percentUsed}% SLA. ${data.timeRemaining} remaining`,
      },
    };

    return (
      templates[type as keyof typeof templates] || {
        title: "Notification",
        message: "You have a new notification",
      }
    );
  }

  /**
   * Get email content
   */
  private getEmailContent(type: string, data: any, user: any) {
    const baseUrl = (process.env.APP_URL || "").replace(/\/+$/, "");
    const recipientName =
      `${user.first_name || ""} ${user.last_name || ""}`.trim() ||
      user.username ||
      "Team";

    if (type === "new_ticket" || type === "ticket_assigned") {
      const isNew = type === "new_ticket";
      const summaryRows = [
        ["Ticket", `#${data.ticketNumber || ""}`],
        ["Subject", data.subject || "Support Ticket"],
        ...(data.customerName ? [["Customer", data.customerName]] : []),
        ...(data.priority ? [["Priority", data.priority]] : []),
      ]
        .map(
          ([label, val]) => `
            <tr>
              <td style="padding:5px 0; font-size:13px; color:#64748b; width:96px; vertical-align:top;">${escapeEmailHtml(
                label,
              )}</td>
              <td style="padding:5px 0; font-size:13px; color:#0f172a; font-weight:600; vertical-align:top;">${escapeEmailHtml(
                val,
              )}</td>
            </tr>`,
        )
        .join("");

      const bodySectionsHtml = `
        <tr>
          <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
            <p style="margin:0 0 10px 0;">Hi ${escapeEmailHtml(recipientName)},</p>
            <p style="margin:0 0 14px 0;">${
              isNew
                ? "A new support ticket has been created."
                : "A support ticket has been assigned to you."
            }</p>
            <div style="margin:0 0 16px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                ${summaryRows}
              </table>
            </div>
            ${
              baseUrl && data.ticketId
                ? `<a href="${escapeEmailHtml(
                    `${baseUrl}/tickets/${data.ticketId}`,
                  )}" style="display:inline-block; background-color:#2563eb; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">View Ticket</a>`
                : ""
            }
          </td>
        </tr>`;

      return {
        subject: `${isNew ? "New" : "Assigned"} Ticket #${data.ticketNumber}`,
        html: renderEmailDocument({
          title: `${isNew ? "New" : "Assigned"} Ticket #${data.ticketNumber}`,
          emailType: "ticket-notification",
          accentColor: "#2563eb",
          ticketNumber: data.ticketNumber,
          subject: data.subject || "Support Ticket",
          headerBadge: {
            label: isNew ? "NEW TICKET" : "ASSIGNED",
            bg: "#dbeafe",
            color: "#1d4ed8",
            border: "#bfdbfe",
          },
          bodySectionsHtml,
        }),
      };
    }

    if (type === "sla_warning") {
      const bodySectionsHtml = `
        <tr>
          <td class="dcc-card-body" style="padding:20px 22px; background-color:#fffdf5; font-size:14px; line-height:1.6; color:#1e293b;">
            <p style="margin:0 0 10px 0;">Hi ${escapeEmailHtml(recipientName)},</p>
            <p style="margin:0 0 12px 0;"><strong>Ticket #${escapeEmailHtml(
              data.ticketNumber,
            )}</strong> is approaching its SLA threshold.</p>
            <div style="margin:0 0 14px 0; padding:12px 14px; background-color:#fef3c7; border:1px solid #fde68a; border-radius:8px; font-size:13px; color:#92400e;">
              <strong>Action Required:</strong> Please review and respond as soon as possible.
            </div>
            ${
              baseUrl && data.ticketId
                ? `<a href="${escapeEmailHtml(
                    `${baseUrl}/tickets/${data.ticketId}`,
                  )}" style="display:inline-block; background-color:#d97706; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">View Ticket Now</a>`
                : ""
            }
          </td>
        </tr>`;

      return {
        subject: `SLA Warning - Ticket #${data.ticketNumber}`,
        html: renderEmailDocument({
          title: `SLA Warning - Ticket #${data.ticketNumber}`,
          emailType: "ticket-sla-warning",
          accentColor: "#d97706",
          ticketNumber: data.ticketNumber,
          subject: data.subject || "Support Ticket",
          headerBadge: {
            label: "SLA WARNING",
            bg: "#fef3c7",
            color: "#b45309",
            border: "#fde68a",
          },
          bodySectionsHtml,
        }),
      };
    }

    return { subject: "Notification", html: "<p>New notification</p>" };
  }

  async markAsRead(notificationId: number) {
    await prisma.notifications.update({
      where: { id: notificationId },
      data: { read: true },
    });
  }

  async getUnreadCount(userId: number): Promise<number> {
    return await prisma.notifications.count({
      where: { user_id: userId, read: false },
    });
  }
}

export default new NotificationService();
