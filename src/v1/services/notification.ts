// services/notificationService.ts
import nodemailer from "nodemailer";
import { Server as SocketIOServer } from "socket.io";
import prisma from "../../utils/prisma.config";
import {
  escapeEmailHtml,
  formatEmailDate,
  formatEmailFragmentHtml,
  renderEmailDocument,
} from "../../utils/emailTemplate";
import { isAdminOrHeadSupportRoleName } from "../../utils/rolePermissions";
import { GroupPurposeKey } from "../../constants/groupPurposes";
import { ensureNotificationGroupTables } from "./groupNotification.service";
import emailService from "../../types/sendEmailComment";
import { normalizeUniqueEmails } from "../../utils/emailWhitelist";
import { stripHtmlForPreview } from "../../utils/notificationText";
import { hasSpamTag } from "../../utils/ticketTags";

export interface NewTicketNotificationParams {
  ticket: {
    id: number | string;
    ticket_number?: string | number | null;
    subject?: string | null;
    status?: string | null;
    source?: string | null;
    tags?: string | null;
    assigned_agent_id?: number | string | null;
    customer_name?: string | null;
    customer_email?: string | null;
    customers?: {
      first_name?: string | null;
      last_name?: string | null;
      email?: string | null;
    } | null;
  };
  customerName?: string | null;
  customerEmail?: string | null;
  source?: string | null;
  actorUserId?: number | null;
  isFromSpam?: boolean;
}

export interface NewCommentNotificationParams {
  ticket: {
    id: number | string;
    ticket_number?: string | number | null;
    subject?: string | null;
    status?: string | null;
    assigned_agent_id?: number | string | null;
    customer_name?: string | null;
    customer_email?: string | null;
  };
  commentText?: string | null;
  authorName?: string | null;
  authorUserId?: number | null;
  isCustomerReply: boolean;
  isInternal?: boolean;
  isFromSpam?: boolean;
  mentionedUserIds?: number[];
}

export interface TicketAssignmentNotificationParams {
  ticket: {
    id: number | string;
    ticket_number?: string | number | null;
    subject?: string | null;
    status?: string | null;
    assigned_agent_id?: number | string | null;
    customer_name?: string | null;
    customer_email?: string | null;
  };
  actionType: "assigned" | "reassigned" | "unassigned";
  newAgentId?: number | null;
  newAgentName?: string | null;
  previousAgentId?: number | null;
  previousAgentName?: string | null;
  actorName?: string | null;
  actorUserId?: number | null;
  reason?: string | null;
  skipEmails?: string[];
}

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
      const uniqueIds = Array.from(
        new Set((userIds || []).map((id) => Number(id)).filter((id) => id > 0)),
      );
      if (uniqueIds.length === 0) return;

      // Get users with notification settings
      const users = await prisma.users.findMany({
        where: { id: { in: uniqueIds } },
        include: { user_notification_setting: true },
      });

      for (const user of users) {
        const settings = user.user_notification_setting?.[0];
        const shouldNotify =
          type === "new_ticket"
            ? settings?.new_ticket_alerts !== false
            : type === "sla_warning"
              ? settings?.sla_warnings !== false
              : true;

        if (!shouldNotify) continue;

        const created = await this.createNotification(user.id, type, data);
        this.sendSocketNotification(user.id, created, data?.ticketNumber);
      }
    } catch (error) {
      console.error("❌ Notification error:", error);
    }
  }

  /**
   * Resolves active recipients: always includes Admin, Head Support / Support Head,
   * active Group By members for `groupPurpose`, and any `extraUserIds` (excluding `excludeUserId`).
   */
  private async resolveEscalatedRecipients(params: {
    groupPurpose: GroupPurposeKey;
    extraUserIds?: Array<number | null | undefined>;
    excludeUserId?: number | null;
  }): Promise<{
    recipients: Array<{ id: number; email: string | null }>;
    groupMemberEmails: Set<string>;
  }> {
    const recipientSet = new Set<number>();
    const groupMemberEmails = new Set<string>();

    // Always include active Admin & Head Support / Support Head users
    const allActiveUsers = await prisma.users.findMany({
      where: { OR: [{ is_active: true }, { is_active: null }] },
      select: {
        id: true,
        email: true,
        user_role: { select: { name: true } },
      },
    });
    for (const u of allActiveUsers) {
      if (isAdminOrHeadSupportRoleName(u.user_role?.name)) {
        recipientSet.add(u.id);
      }
    }

    // Always include active Group By members for this event purpose
    await ensureNotificationGroupTables();
    const group = await prisma.notification_groups
      .findFirst({
        where: { purpose: params.groupPurpose, is_active: true },
        include: {
          members: {
            include: {
              user: { select: { id: true, email: true, is_active: true } },
            },
          },
        },
      })
      .catch(() => null);

    if (group?.members?.length) {
      for (const member of group.members) {
        if (member.user && member.user.is_active !== false) {
          recipientSet.add(member.user.id);
          if (member.user.email) {
            groupMemberEmails.add(member.user.email.trim().toLowerCase());
          }
        }
      }
    }

    // Add extra explicit users (assigned agent, previous agent, @mentioned users)
    for (const rawId of params.extraUserIds || []) {
      const uid = Number(rawId || 0);
      if (Number.isFinite(uid) && uid > 0) {
        recipientSet.add(uid);
      }
    }

    // Exclude the actor/author to prevent self-notification
    const excludedId = Number(params.excludeUserId || 0);
    if (excludedId > 0) {
      recipientSet.delete(excludedId);
    }

    const activeMap = new Map<number, { id: number; email: string | null }>();
    for (const u of allActiveUsers) {
      activeMap.set(u.id, { id: u.id, email: u.email || null });
    }

    const recipients: Array<{ id: number; email: string | null }> = [];
    for (const id of recipientSet) {
      const user = activeMap.get(id);
      if (user) {
        recipients.push(user);
      }
    }

    return { recipients, groupMemberEmails };
  }

  /**
   * Creates persistent in-app + real-time Socket.IO notifications when a new ticket is created.
   * Always notifies Admin, Head Support, active Group By members for "ticket_created",
   * and the assigned agent (if any).
   */
  async notifyNewTicket(params: NewTicketNotificationParams): Promise<void> {
    try {
      const { ticket, customerName, customerEmail, source, actorUserId, isFromSpam } = params;
      const ticketId = Number(ticket?.id || 0);
      if (!ticketId) return;

      const spamOrigin =
        Boolean(isFromSpam) ||
        hasSpamTag(ticket?.tags) ||
        String(ticket?.status || "").trim().toLowerCase() === "spam";

      const assignedAgentId = Number(ticket?.assigned_agent_id || 0);
      const { recipients } = await this.resolveEscalatedRecipients({
        groupPurpose: "ticket_created",
        extraUserIds: [assignedAgentId > 0 ? assignedAgentId : null],
        excludeUserId: actorUserId,
      });

      if (recipients.length === 0) return;

      const ticketNumber = ticket?.ticket_number || ticketId;
      const customerDisplay =
        (customerName || "").trim() ||
        (ticket?.customer_name || "").trim() ||
        `${ticket?.customers?.first_name || ""} ${ticket?.customers?.last_name || ""}`.trim() ||
        (customerEmail || "").trim() ||
        (ticket?.customer_email || "").trim() ||
        (ticket?.customers?.email || "").trim() ||
        "";
      const safeSubject = (ticket?.subject || "").trim() || "New Support Request";
      const safeSource = (source || ticket?.source || "").trim();

      const title = spamOrigin
        ? `New Ticket #${ticketNumber} [Spam]`
        : `New Ticket #${ticketNumber}`;
      const baseMessage = customerDisplay
        ? `${customerDisplay}: ${safeSubject}`
        : safeSource
          ? `${safeSubject} (${safeSource})`
          : safeSubject;
      const message = spamOrigin
        ? `${baseMessage} (fetched from Spam folder)`
        : baseMessage;

      await Promise.all(
        recipients.map(async (recipient) => {
          const created = await prisma.notifications.create({
            data: {
              user_id: recipient.id,
              type: "new_ticket",
              title,
              message,
              ticket_id: ticketId,
              read: false,
              sent_via: "in_app",
            },
          });
          this.sendSocketNotification(recipient.id, created, ticketNumber);
        }),
      );
    } catch (error) {
      console.error("❌ Failed to send new ticket in-app notifications:", error);
    }
  }

  /**
   * Sends an in-app + real-time Socket.IO notification AND email when a new comment/reply is added.
   * Always includes Admin, Head Support, active Group By members, assigned agent (if any), and @mentioned users.
   */
  async notifyNewComment(params: NewCommentNotificationParams): Promise<void> {
    try {
      const {
        ticket,
        commentText,
        authorName,
        authorUserId,
        isCustomerReply,
        isInternal = false,
        isFromSpam = false,
        mentionedUserIds = [],
      } = params;

      const ticketId = Number(ticket?.id || 0);
      if (!ticketId) return;

      const groupPurpose: GroupPurposeKey = isCustomerReply
        ? "customer_reply_received"
        : "ticket_comment_added";
      const assignedAgentId = Number(ticket?.assigned_agent_id || 0);

      const { recipients, groupMemberEmails } =
        await this.resolveEscalatedRecipients({
          groupPurpose,
          extraUserIds: [assignedAgentId > 0 ? assignedAgentId : null, ...mentionedUserIds],
          excludeUserId: authorUserId,
        });

      if (recipients.length === 0) return;

      const ticketNumber = ticket?.ticket_number || ticketId;
      const safeAuthor =
        (authorName || "").trim() || (isCustomerReply ? "Customer" : "Agent");
      const spamSuffix = isFromSpam ? " [Spam]" : "";
      const title = isCustomerReply
        ? `${safeAuthor} replied on #${ticketNumber}${spamSuffix}`
        : isInternal
          ? `${safeAuthor} added an internal note on #${ticketNumber}${spamSuffix}`
          : `${safeAuthor} commented on #${ticketNumber}${spamSuffix}`;

      const preview = stripHtmlForPreview(commentText);
      const baseMessage =
        preview || ticket?.subject || "Open the ticket to view the new comment.";
      const message = isFromSpam
        ? `[From Spam folder] ${baseMessage}`
        : baseMessage;

      await Promise.all(
        recipients.map(async (recipient) => {
          const created = await prisma.notifications.create({
            data: {
              user_id: recipient.id,
              type: "new_comment",
              title,
              message,
              ticket_id: ticketId,
              read: false,
              sent_via: "in_app",
            },
          });
          this.sendSocketNotification(recipient.id, created, ticketNumber);
        }),
      );

      // Email Admin, Head Support, assigned agent, and @mentioned users (skip those already emailed via Group By)
      const directEmails = normalizeUniqueEmails(
        recipients
          .map((r) => r.email)
          .filter(
            (email): email is string =>
              Boolean(email) && !groupMemberEmails.has(email!.trim().toLowerCase()),
          ),
      );

      if (directEmails.length > 0) {
        const baseUrl = (process.env.FRONTEND_URL || "").trim().replace(/\/+$/, "");
        const viewTicketUrl = baseUrl ? `${baseUrl}/tickets/${ticketId}` : "";
        const accentColor = isCustomerReply ? "#0284c7" : "#0d9488";
        const badgeLabel = isCustomerReply
          ? "CUSTOMER REPLY"
          : isInternal
            ? "INTERNAL NOTE"
            : "NEW COMMENT";
        const badgeBg = isCustomerReply ? "#e0f2fe" : isInternal ? "#fef3c7" : "#ccfbf1";
        const badgeColor = isCustomerReply ? "#0369a1" : isInternal ? "#b45309" : "#0f766e";
        const badgeBorder = isCustomerReply ? "#bae6fd" : isInternal ? "#fde68a" : "#99f6e4";
        const assignmentLabel = assignedAgentId > 0 ? "Assigned" : "Unassigned";
        const formattedDetails = formatEmailFragmentHtml(commentText || "");
        const summaryRows: Array<[string, string]> = [
          ["Ticket", `#${ticketNumber}`],
          ["Subject", ticket?.subject || "Support Ticket"],
          ["From", safeAuthor],
          ...(isFromSpam ? [["Folder", "Spam"] as [string, string]] : []),
          ["Assignment", assignmentLabel],
          ...(ticket?.status ? [["Status", String(ticket.status)] as [string, string]] : []),
          ["Time", formatEmailDate(new Date()) || new Date().toISOString()],
        ];
        const summaryHtml = summaryRows
          .map(
            ([label, val]) => `
              <tr>
                <td style="padding:5px 0; font-size:13px; color:#64748b; width:110px; vertical-align:top;">${escapeEmailHtml(label)}</td>
                <td style="padding:5px 0; font-size:13px; color:#0f172a; font-weight:600; vertical-align:top; word-break:break-word;">${escapeEmailHtml(val)}</td>
              </tr>`,
          )
          .join("");

        const html = renderEmailDocument({
          title: `${title} - ${ticket?.subject || "Support Ticket"}`,
          emailType: "ticket-new-comment",
          accentColor,
          ticketNumber: String(ticketNumber),
          subject: ticket?.subject || "Support Ticket",
          headerBadge: {
            label: badgeLabel,
            bg: badgeBg,
            color: badgeColor,
            border: badgeBorder,
          },
          bodySectionsHtml: `
            <tr>
              <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
                <p style="margin:0 0 14px 0; font-size:14px; color:#0f172a;">${escapeEmailHtml(title)}.</p>
                <div style="margin:0 0 16px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                    ${summaryHtml}
                  </table>
                </div>
                ${
                  formattedDetails
                    ? `<div style="margin:0 0 16px 0; padding:12px 14px; background-color:#ffffff; border:1px solid #e2e8f0; border-left:3px solid ${accentColor}; border-radius:8px;">
                        <div style="margin:0 0 6px 0; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:#64748b;">Message</div>
                        <div class="dcc-prose" style="font-size:13px; color:#334155; line-height:1.55; word-break:break-word;">${formattedDetails}</div>
                      </div>`
                    : ""
                }
                ${
                  viewTicketUrl
                    ? `<a href="${escapeEmailHtml(viewTicketUrl)}" style="display:inline-block; background-color:${accentColor}; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">View Ticket</a>`
                    : ""
                }
              </td>
            </tr>`,
          cardFooterHtml:
            "You received this email as an assigned agent, mentioned user, Admin, or Head Support member.",
        });

        await emailService.sendDirectEmail({
          to: directEmails,
          subject: `[${badgeLabel}] Ticket #${ticketNumber}: ${ticket?.subject || "Support Ticket"}`,
          html,
          headers: {
            "X-Notification-Type": "new_comment",
            "X-Ticket-ID": String(ticketNumber),
          },
        });
      }
    } catch (error) {
      console.error("❌ Failed to send new comment notifications:", error);
    }
  }

  /**
   * Sends an in-app + real-time Socket.IO notification AND email when a ticket is
   * assigned, reassigned, or unassigned. Always includes Admin, Head Support, and Group By members.
   */
  async notifyTicketAssignment(
    params: TicketAssignmentNotificationParams,
  ): Promise<void> {
    try {
      const {
        ticket,
        actionType,
        newAgentId,
        newAgentName,
        previousAgentId,
        previousAgentName,
        actorName,
        actorUserId,
        reason,
        skipEmails = [],
      } = params;

      const ticketId = Number(ticket?.id || 0);
      if (!ticketId) return;

      const { recipients, groupMemberEmails } =
        await this.resolveEscalatedRecipients({
          groupPurpose: "ticket_assigned",
          extraUserIds: [newAgentId, previousAgentId],
          excludeUserId: actorUserId,
        });

      if (recipients.length === 0) return;

      const ticketNumber = ticket?.ticket_number || ticketId;
      const safeActor = (actorName || "").trim() || "System";
      const safeNewAgent = (newAgentName || "").trim() || "an agent";
      const safePrevAgent = (previousAgentName || "").trim() || "previous agent";

      const title =
        actionType === "unassigned"
          ? `Ticket #${ticketNumber} unassigned`
          : actionType === "reassigned"
            ? `Ticket #${ticketNumber} reassigned to ${safeNewAgent}`
            : `Ticket #${ticketNumber} assigned to ${safeNewAgent}`;

      const messageParts: string[] = [];
      if (actionType === "unassigned") {
        messageParts.push(
          `By ${safeActor} (was ${safePrevAgent}): "${ticket?.subject || "Support Ticket"}"`,
        );
      } else if (actionType === "reassigned") {
        messageParts.push(
          `From ${safePrevAgent} by ${safeActor}: "${ticket?.subject || "Support Ticket"}"`,
        );
      } else {
        messageParts.push(
          `By ${safeActor}: "${ticket?.subject || "Support Ticket"}"`,
        );
      }
      if (reason && reason.trim()) {
        messageParts.push(`Reason: ${reason.trim()}`);
      }
      const message = messageParts.join(" — ");

      await Promise.all(
        recipients.map(async (recipient) => {
          const created = await prisma.notifications.create({
            data: {
              user_id: recipient.id,
              type: "ticket_assigned",
              title,
              message,
              ticket_id: ticketId,
              read: false,
              sent_via: "in_app",
            },
          });
          this.sendSocketNotification(recipient.id, created, ticketNumber);
        }),
      );

      const skipSet = new Set<string>([
        ...groupMemberEmails,
        ...skipEmails.map((e) => e.trim().toLowerCase()).filter(Boolean),
      ]);
      const directEmails = normalizeUniqueEmails(
        recipients
          .map((r) => r.email)
          .filter(
            (email): email is string =>
              Boolean(email) && !skipSet.has(email!.trim().toLowerCase()),
          ),
      );

      if (directEmails.length > 0) {
        const baseUrl = (process.env.FRONTEND_URL || "").trim().replace(/\/+$/, "");
        const viewTicketUrl = baseUrl ? `${baseUrl}/tickets/${ticketId}` : "";
        const isUnassigned = actionType === "unassigned";
        const accentColor = isUnassigned ? "#d97706" : "#4f46e5";
        const badgeLabel = isUnassigned
          ? "UNASSIGNED"
          : actionType === "reassigned"
            ? "REASSIGNED"
            : "ASSIGNED";
        const badgeBg = isUnassigned ? "#fef3c7" : "#e0e7ff";
        const badgeColor = isUnassigned ? "#b45309" : "#4338ca";
        const badgeBorder = isUnassigned ? "#fde68a" : "#c7d2fe";

        const summaryRows: Array<[string, string]> = [
          ["Ticket", `#${ticketNumber}`],
          ["Subject", ticket?.subject || "Support Ticket"],
          [
            "Assigned To",
            isUnassigned ? "Unassigned" : safeNewAgent,
          ],
          ...(previousAgentName && actionType !== "assigned"
            ? [["Previous Agent", safePrevAgent] as [string, string]]
            : []),
          ["Action By", safeActor],
          ...(reason && reason.trim()
            ? [["Reason", reason.trim()] as [string, string]]
            : []),
          ["Time", formatEmailDate(new Date()) || new Date().toISOString()],
        ];
        const summaryHtml = summaryRows
          .map(
            ([label, val]) => `
              <tr>
                <td style="padding:5px 0; font-size:13px; color:#64748b; width:116px; vertical-align:top;">${escapeEmailHtml(label)}</td>
                <td style="padding:5px 0; font-size:13px; color:#0f172a; font-weight:600; vertical-align:top; word-break:break-word;">${escapeEmailHtml(val)}</td>
              </tr>`,
          )
          .join("");

        const html = renderEmailDocument({
          title: `[${badgeLabel}] Ticket #${ticketNumber}`,
          emailType: "ticket-assignment",
          accentColor,
          ticketNumber: String(ticketNumber),
          subject: ticket?.subject || "Support Ticket",
          headerBadge: {
            label: badgeLabel,
            bg: badgeBg,
            color: badgeColor,
            border: badgeBorder,
          },
          bodySectionsHtml: `
            <tr>
              <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
                <p style="margin:0 0 14px 0; font-size:14px; color:#0f172a;">${escapeEmailHtml(message)}</p>
                <div style="margin:0 0 16px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                    ${summaryHtml}
                  </table>
                </div>
                ${
                  viewTicketUrl
                    ? `<a href="${escapeEmailHtml(viewTicketUrl)}" style="display:inline-block; background-color:${accentColor}; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">View Ticket</a>`
                    : ""
                }
              </td>
            </tr>`,
          cardFooterHtml:
            "You received this email as an Admin, Head Support member, or related agent for this ticket.",
        });

        await emailService.sendDirectEmail({
          to: directEmails,
          subject: `[${badgeLabel}] Ticket #${ticketNumber}: ${ticket?.subject || "Support Ticket"}`,
          html,
          headers: {
            "X-Notification-Type": "ticket_assigned",
            "X-Ticket-ID": String(ticketNumber),
          },
        });
      }
    } catch (error) {
      console.error("❌ Failed to send ticket assignment notifications:", error);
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
  private sendSocketNotification(
    userId: number,
    notification: any,
    ticketNumber?: string | number | null,
  ) {
    if (!this.io) return;

    this.io.to(`user_${userId}`).emit("notification", {
      id: notification.id,
      user_id: notification.user_id,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      ticket_id: notification.ticket_id,
      ...(ticketNumber !== undefined && ticketNumber !== null
        ? { ticket_number: ticketNumber }
        : {}),
      read: Boolean(notification.read),
      sent_via: notification.sent_via || "in_app",
      created_at: notification.created_at,
    });
  }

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
        title: `SLA Warning - #${data.ticketNumber}`,
        message: `Ticket at ${data.percentUsed}% SLA. ${data.timeRemaining} remaining`,
      },
      new_comment: {
        title: data.title || `New comment on #${data.ticketNumber}`,
        message: data.message || data.subject || "Open the ticket to view the comment.",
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

  emitNotificationsRead(
    userId: number,
    payload: {
      scope: "single" | "ticket" | "all";
      notificationIds?: number[];
      ticketId?: number | null;
      updatedCount: number;
      unreadCount: number;
    },
  ) {
    if (!this.io || !userId) return;
    this.io.to(`user_${userId}`).emit("notifications:read", payload);
  }

  async markAsRead(
    notificationId: number,
    userId?: number,
    markTicket = false,
  ): Promise<{
    found: boolean;
    ticketId: number | null;
    updatedCount: number;
    unreadCount: number;
  }> {
    const existing = await prisma.notifications.findFirst({
      where: userId
        ? { id: notificationId, user_id: userId }
        : { id: notificationId },
      select: { id: true, user_id: true, ticket_id: true, read: true },
    });

    if (!existing) {
      const unreadCount = userId ? await this.getUnreadCount(userId) : 0;
      return { found: false, ticketId: null, updatedCount: 0, unreadCount };
    }

    const targetUserId = existing.user_id;
    let updatedCount = 0;

    if (markTicket && existing.ticket_id) {
      const result = await prisma.notifications.updateMany({
        where: {
          user_id: targetUserId,
          ticket_id: existing.ticket_id,
          read: false,
        },
        data: { read: true },
      });
      updatedCount = result.count;
    } else if (!existing.read) {
      const result = await prisma.notifications.updateMany({
        where: { id: existing.id, user_id: targetUserId, read: false },
        data: { read: true },
      });
      updatedCount = result.count;
    }

    const unreadCount = await this.getUnreadCount(targetUserId);
    if (updatedCount > 0) {
      this.emitNotificationsRead(targetUserId, {
        scope: markTicket && existing.ticket_id ? "ticket" : "single",
        notificationIds: [existing.id],
        ticketId: existing.ticket_id,
        updatedCount,
        unreadCount,
      });
    }

    return {
      found: true,
      ticketId: existing.ticket_id,
      updatedCount,
      unreadCount,
    };
  }

  async markTicketAsRead(
    userId: number,
    ticketId: number,
  ): Promise<{ ticketId: number; updatedCount: number; unreadCount: number }> {
    const result = await prisma.notifications.updateMany({
      where: {
        user_id: userId,
        ticket_id: ticketId,
        read: false,
      },
      data: { read: true },
    });

    const unreadCount = await this.getUnreadCount(userId);
    if (result.count > 0) {
      this.emitNotificationsRead(userId, {
        scope: "ticket",
        ticketId,
        updatedCount: result.count,
        unreadCount,
      });
    }

    return {
      ticketId,
      updatedCount: result.count,
      unreadCount,
    };
  }

  async markAllAsRead(
    userId: number,
  ): Promise<{ updatedCount: number; unreadCount: number }> {
    const result = await prisma.notifications.updateMany({
      where: { user_id: userId, read: false },
      data: { read: true },
    });

    if (result.count > 0) {
      this.emitNotificationsRead(userId, {
        scope: "all",
        updatedCount: result.count,
        unreadCount: 0,
      });
    }

    return { updatedCount: result.count, unreadCount: 0 };
  }

  async getUnreadCount(userId: number): Promise<number> {
    return await prisma.notifications.count({
      where: { user_id: userId, read: false },
    });
  }
}

export default new NotificationService();
