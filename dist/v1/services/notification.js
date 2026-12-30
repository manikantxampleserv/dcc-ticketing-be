"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// services/notificationService.ts
const nodemailer_1 = __importDefault(require("nodemailer"));
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const emailTemplate_1 = require("../../utils/emailTemplate");
const rolePermissions_1 = require("../../utils/rolePermissions");
const groupNotification_service_1 = require("./groupNotification.service");
const sendEmailComment_1 = __importDefault(require("../../types/sendEmailComment"));
const emailWhitelist_1 = require("../../utils/emailWhitelist");
const notificationText_1 = require("../../utils/notificationText");
const ticketTags_1 = require("../../utils/ticketTags");
// Email configuration
const transporter = nodemailer_1.default.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || "587"),
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
    },
});
class NotificationService {
    constructor() {
        this.io = null;
    }
    setSocketIO(io) {
        this.io = io;
    }
    /**
     * Send notification to users
     */
    notify(type, userIds, data) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const uniqueIds = Array.from(new Set((userIds || []).map((id) => Number(id)).filter((id) => id > 0)));
                if (uniqueIds.length === 0)
                    return;
                // Get users with notification settings
                const users = yield prisma_config_1.default.users.findMany({
                    where: { id: { in: uniqueIds } },
                    include: { user_notification_setting: true },
                });
                for (const user of users) {
                    const settings = (_a = user.user_notification_setting) === null || _a === void 0 ? void 0 : _a[0];
                    const shouldNotify = type === "new_ticket"
                        ? (settings === null || settings === void 0 ? void 0 : settings.new_ticket_alerts) !== false
                        : type === "sla_warning"
                            ? (settings === null || settings === void 0 ? void 0 : settings.sla_warnings) !== false
                            : true;
                    if (!shouldNotify)
                        continue;
                    const created = yield this.createNotification(user.id, type, data);
                    this.sendSocketNotification(user.id, created, data === null || data === void 0 ? void 0 : data.ticketNumber);
                }
            }
            catch (error) {
                console.error("❌ Notification error:", error);
            }
        });
    }
    /**
     * Resolves active recipients: always includes Admin, Head Support / Support Head,
     * active Group By members for `groupPurpose`, and any `extraUserIds` (excluding `excludeUserId`).
     */
    resolveEscalatedRecipients(params) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            const recipientSet = new Set();
            const groupMemberEmails = new Set();
            // Always include active Admin & Head Support / Support Head users
            const allActiveUsers = yield prisma_config_1.default.users.findMany({
                where: { OR: [{ is_active: true }, { is_active: null }] },
                select: {
                    id: true,
                    email: true,
                    user_role: { select: { name: true } },
                },
            });
            for (const u of allActiveUsers) {
                if ((0, rolePermissions_1.isAdminOrHeadSupportRoleName)((_a = u.user_role) === null || _a === void 0 ? void 0 : _a.name)) {
                    recipientSet.add(u.id);
                }
            }
            // Always include active Group By members for this event purpose
            yield (0, groupNotification_service_1.ensureNotificationGroupTables)();
            const group = yield prisma_config_1.default.notification_groups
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
            if ((_b = group === null || group === void 0 ? void 0 : group.members) === null || _b === void 0 ? void 0 : _b.length) {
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
            const activeMap = new Map();
            for (const u of allActiveUsers) {
                activeMap.set(u.id, { id: u.id, email: u.email || null });
            }
            const recipients = [];
            for (const id of recipientSet) {
                const user = activeMap.get(id);
                if (user) {
                    recipients.push(user);
                }
            }
            return { recipients, groupMemberEmails };
        });
    }
    /**
     * Creates persistent in-app + real-time Socket.IO notifications when a new ticket is created.
     * Always notifies Admin, Head Support, active Group By members for "ticket_created",
     * and the assigned agent (if any).
     */
    notifyNewTicket(params) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c;
            try {
                const { ticket, customerName, customerEmail, source, actorUserId, isFromSpam } = params;
                const ticketId = Number((ticket === null || ticket === void 0 ? void 0 : ticket.id) || 0);
                if (!ticketId)
                    return;
                const spamOrigin = Boolean(isFromSpam) ||
                    (0, ticketTags_1.hasSpamTag)(ticket === null || ticket === void 0 ? void 0 : ticket.tags) ||
                    String((ticket === null || ticket === void 0 ? void 0 : ticket.status) || "").trim().toLowerCase() === "spam";
                const assignedAgentId = Number((ticket === null || ticket === void 0 ? void 0 : ticket.assigned_agent_id) || 0);
                const { recipients } = yield this.resolveEscalatedRecipients({
                    groupPurpose: "ticket_created",
                    extraUserIds: [assignedAgentId > 0 ? assignedAgentId : null],
                    excludeUserId: actorUserId,
                });
                if (recipients.length === 0)
                    return;
                const ticketNumber = (ticket === null || ticket === void 0 ? void 0 : ticket.ticket_number) || ticketId;
                const customerDisplay = (customerName || "").trim() ||
                    ((ticket === null || ticket === void 0 ? void 0 : ticket.customer_name) || "").trim() ||
                    `${((_a = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _a === void 0 ? void 0 : _a.first_name) || ""} ${((_b = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _b === void 0 ? void 0 : _b.last_name) || ""}`.trim() ||
                    (customerEmail || "").trim() ||
                    ((ticket === null || ticket === void 0 ? void 0 : ticket.customer_email) || "").trim() ||
                    (((_c = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _c === void 0 ? void 0 : _c.email) || "").trim() ||
                    "";
                const safeSubject = ((ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "").trim() || "New Support Request";
                const safeSource = (source || (ticket === null || ticket === void 0 ? void 0 : ticket.source) || "").trim();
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
                yield Promise.all(recipients.map((recipient) => __awaiter(this, void 0, void 0, function* () {
                    const created = yield prisma_config_1.default.notifications.create({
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
                })));
            }
            catch (error) {
                console.error("❌ Failed to send new ticket in-app notifications:", error);
            }
        });
    }
    /**
     * Sends an in-app + real-time Socket.IO notification AND email when a new comment/reply is added.
     * Always includes Admin, Head Support, active Group By members, assigned agent (if any), and @mentioned users.
     */
    notifyNewComment(params) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const { ticket, commentText, authorName, authorUserId, isCustomerReply, isInternal = false, isFromSpam = false, mentionedUserIds = [], } = params;
                const ticketId = Number((ticket === null || ticket === void 0 ? void 0 : ticket.id) || 0);
                if (!ticketId)
                    return;
                const groupPurpose = isCustomerReply
                    ? "customer_reply_received"
                    : "ticket_comment_added";
                const assignedAgentId = Number((ticket === null || ticket === void 0 ? void 0 : ticket.assigned_agent_id) || 0);
                const { recipients, groupMemberEmails } = yield this.resolveEscalatedRecipients({
                    groupPurpose,
                    extraUserIds: [assignedAgentId > 0 ? assignedAgentId : null, ...mentionedUserIds],
                    excludeUserId: authorUserId,
                });
                if (recipients.length === 0)
                    return;
                const ticketNumber = (ticket === null || ticket === void 0 ? void 0 : ticket.ticket_number) || ticketId;
                const safeAuthor = (authorName || "").trim() || (isCustomerReply ? "Customer" : "Agent");
                const spamSuffix = isFromSpam ? " [Spam]" : "";
                const title = isCustomerReply
                    ? `${safeAuthor} replied on #${ticketNumber}${spamSuffix}`
                    : isInternal
                        ? `${safeAuthor} added an internal note on #${ticketNumber}${spamSuffix}`
                        : `${safeAuthor} commented on #${ticketNumber}${spamSuffix}`;
                const preview = (0, notificationText_1.stripHtmlForPreview)(commentText);
                const baseMessage = preview || (ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Open the ticket to view the new comment.";
                const message = isFromSpam
                    ? `[From Spam folder] ${baseMessage}`
                    : baseMessage;
                yield Promise.all(recipients.map((recipient) => __awaiter(this, void 0, void 0, function* () {
                    const created = yield prisma_config_1.default.notifications.create({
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
                })));
                // Email Admin, Head Support, assigned agent, and @mentioned users (skip those already emailed via Group By)
                const directEmails = (0, emailWhitelist_1.normalizeUniqueEmails)(recipients
                    .map((r) => r.email)
                    .filter((email) => Boolean(email) && !groupMemberEmails.has(email.trim().toLowerCase())));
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
                    const formattedDetails = (0, emailTemplate_1.formatEmailFragmentHtml)(commentText || "");
                    const summaryRows = [
                        ["Ticket", `#${ticketNumber}`],
                        ["Subject", (ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket"],
                        ["From", safeAuthor],
                        ...(isFromSpam ? [["Folder", "Spam"]] : []),
                        ["Assignment", assignmentLabel],
                        ...((ticket === null || ticket === void 0 ? void 0 : ticket.status) ? [["Status", String(ticket.status)]] : []),
                        ["Time", (0, emailTemplate_1.formatEmailDate)(new Date()) || new Date().toISOString()],
                    ];
                    const summaryHtml = summaryRows
                        .map(([label, val]) => `
              <tr>
                <td style="padding:5px 0; font-size:13px; color:#64748b; width:110px; vertical-align:top;">${(0, emailTemplate_1.escapeEmailHtml)(label)}</td>
                <td style="padding:5px 0; font-size:13px; color:#0f172a; font-weight:600; vertical-align:top; word-break:break-word;">${(0, emailTemplate_1.escapeEmailHtml)(val)}</td>
              </tr>`)
                        .join("");
                    const html = (0, emailTemplate_1.renderEmailDocument)({
                        title: `${title} - ${(ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket"}`,
                        emailType: "ticket-new-comment",
                        accentColor,
                        ticketNumber: String(ticketNumber),
                        subject: (ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket",
                        headerBadge: {
                            label: badgeLabel,
                            bg: badgeBg,
                            color: badgeColor,
                            border: badgeBorder,
                        },
                        bodySectionsHtml: `
            <tr>
              <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
                <p style="margin:0 0 14px 0; font-size:14px; color:#0f172a;">${(0, emailTemplate_1.escapeEmailHtml)(title)}.</p>
                <div style="margin:0 0 16px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                    ${summaryHtml}
                  </table>
                </div>
                ${formattedDetails
                            ? `<div style="margin:0 0 16px 0; padding:12px 14px; background-color:#ffffff; border:1px solid #e2e8f0; border-left:3px solid ${accentColor}; border-radius:8px;">
                        <div style="margin:0 0 6px 0; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:#64748b;">Message</div>
                        <div class="dcc-prose" style="font-size:13px; color:#334155; line-height:1.55; word-break:break-word;">${formattedDetails}</div>
                      </div>`
                            : ""}
                ${viewTicketUrl
                            ? `<a href="${(0, emailTemplate_1.escapeEmailHtml)(viewTicketUrl)}" style="display:inline-block; background-color:${accentColor}; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">View Ticket</a>`
                            : ""}
              </td>
            </tr>`,
                        cardFooterHtml: "You received this email as an assigned agent, mentioned user, Admin, or Head Support member.",
                    });
                    yield sendEmailComment_1.default.sendDirectEmail({
                        to: directEmails,
                        subject: `[${badgeLabel}] Ticket #${ticketNumber}: ${(ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket"}`,
                        html,
                        headers: {
                            "X-Notification-Type": "new_comment",
                            "X-Ticket-ID": String(ticketNumber),
                        },
                    });
                }
            }
            catch (error) {
                console.error("❌ Failed to send new comment notifications:", error);
            }
        });
    }
    /**
     * Sends an in-app + real-time Socket.IO notification AND email when a ticket is
     * assigned, reassigned, or unassigned. Always includes Admin, Head Support, and Group By members.
     */
    notifyTicketAssignment(params) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const { ticket, actionType, newAgentId, newAgentName, previousAgentId, previousAgentName, actorName, actorUserId, reason, skipEmails = [], } = params;
                const ticketId = Number((ticket === null || ticket === void 0 ? void 0 : ticket.id) || 0);
                if (!ticketId)
                    return;
                const { recipients, groupMemberEmails } = yield this.resolveEscalatedRecipients({
                    groupPurpose: "ticket_assigned",
                    extraUserIds: [newAgentId, previousAgentId],
                    excludeUserId: actorUserId,
                });
                if (recipients.length === 0)
                    return;
                const ticketNumber = (ticket === null || ticket === void 0 ? void 0 : ticket.ticket_number) || ticketId;
                const safeActor = (actorName || "").trim() || "System";
                const safeNewAgent = (newAgentName || "").trim() || "an agent";
                const safePrevAgent = (previousAgentName || "").trim() || "previous agent";
                const title = actionType === "unassigned"
                    ? `Ticket #${ticketNumber} unassigned`
                    : actionType === "reassigned"
                        ? `Ticket #${ticketNumber} reassigned to ${safeNewAgent}`
                        : `Ticket #${ticketNumber} assigned to ${safeNewAgent}`;
                const messageParts = [];
                if (actionType === "unassigned") {
                    messageParts.push(`By ${safeActor} (was ${safePrevAgent}): "${(ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket"}"`);
                }
                else if (actionType === "reassigned") {
                    messageParts.push(`From ${safePrevAgent} by ${safeActor}: "${(ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket"}"`);
                }
                else {
                    messageParts.push(`By ${safeActor}: "${(ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket"}"`);
                }
                if (reason && reason.trim()) {
                    messageParts.push(`Reason: ${reason.trim()}`);
                }
                const message = messageParts.join(" — ");
                yield Promise.all(recipients.map((recipient) => __awaiter(this, void 0, void 0, function* () {
                    const created = yield prisma_config_1.default.notifications.create({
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
                })));
                const skipSet = new Set([
                    ...groupMemberEmails,
                    ...skipEmails.map((e) => e.trim().toLowerCase()).filter(Boolean),
                ]);
                const directEmails = (0, emailWhitelist_1.normalizeUniqueEmails)(recipients
                    .map((r) => r.email)
                    .filter((email) => Boolean(email) && !skipSet.has(email.trim().toLowerCase())));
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
                    const summaryRows = [
                        ["Ticket", `#${ticketNumber}`],
                        ["Subject", (ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket"],
                        [
                            "Assigned To",
                            isUnassigned ? "Unassigned" : safeNewAgent,
                        ],
                        ...(previousAgentName && actionType !== "assigned"
                            ? [["Previous Agent", safePrevAgent]]
                            : []),
                        ["Action By", safeActor],
                        ...(reason && reason.trim()
                            ? [["Reason", reason.trim()]]
                            : []),
                        ["Time", (0, emailTemplate_1.formatEmailDate)(new Date()) || new Date().toISOString()],
                    ];
                    const summaryHtml = summaryRows
                        .map(([label, val]) => `
              <tr>
                <td style="padding:5px 0; font-size:13px; color:#64748b; width:116px; vertical-align:top;">${(0, emailTemplate_1.escapeEmailHtml)(label)}</td>
                <td style="padding:5px 0; font-size:13px; color:#0f172a; font-weight:600; vertical-align:top; word-break:break-word;">${(0, emailTemplate_1.escapeEmailHtml)(val)}</td>
              </tr>`)
                        .join("");
                    const html = (0, emailTemplate_1.renderEmailDocument)({
                        title: `[${badgeLabel}] Ticket #${ticketNumber}`,
                        emailType: "ticket-assignment",
                        accentColor,
                        ticketNumber: String(ticketNumber),
                        subject: (ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket",
                        headerBadge: {
                            label: badgeLabel,
                            bg: badgeBg,
                            color: badgeColor,
                            border: badgeBorder,
                        },
                        bodySectionsHtml: `
            <tr>
              <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
                <p style="margin:0 0 14px 0; font-size:14px; color:#0f172a;">${(0, emailTemplate_1.escapeEmailHtml)(message)}</p>
                <div style="margin:0 0 16px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                    ${summaryHtml}
                  </table>
                </div>
                ${viewTicketUrl
                            ? `<a href="${(0, emailTemplate_1.escapeEmailHtml)(viewTicketUrl)}" style="display:inline-block; background-color:${accentColor}; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">View Ticket</a>`
                            : ""}
              </td>
            </tr>`,
                        cardFooterHtml: "You received this email as an Admin, Head Support member, or related agent for this ticket.",
                    });
                    yield sendEmailComment_1.default.sendDirectEmail({
                        to: directEmails,
                        subject: `[${badgeLabel}] Ticket #${ticketNumber}: ${(ticket === null || ticket === void 0 ? void 0 : ticket.subject) || "Support Ticket"}`,
                        html,
                        headers: {
                            "X-Notification-Type": "ticket_assigned",
                            "X-Ticket-ID": String(ticketNumber),
                        },
                    });
                }
            }
            catch (error) {
                console.error("❌ Failed to send ticket assignment notifications:", error);
            }
        });
    }
    /**
     * Create notification in database
     */
    createNotification(userId, type, data) {
        return __awaiter(this, void 0, void 0, function* () {
            const content = this.getContent(type, data);
            return yield prisma_config_1.default.notifications.create({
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
        });
    }
    /**
     * Send via Socket.IO
     */
    sendSocketNotification(userId, notification, ticketNumber) {
        if (!this.io)
            return;
        this.io.to(`user_${userId}`).emit("notification", Object.assign(Object.assign({ id: notification.id, user_id: notification.user_id, type: notification.type, title: notification.title, message: notification.message, ticket_id: notification.ticket_id }, (ticketNumber !== undefined && ticketNumber !== null
            ? { ticket_number: ticketNumber }
            : {})), { read: Boolean(notification.read), sent_via: notification.sent_via || "in_app", created_at: notification.created_at }));
    }
    /**
     * Send email
     */
    sendEmail(user, type, data) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const content = this.getEmailContent(type, data, user);
                yield transporter.sendMail({
                    from: process.env.EMAIL_FROM,
                    to: user.email,
                    subject: content.subject,
                    html: content.html,
                });
                console.log(`📧 Email sent to ${user.email}`);
            }
            catch (error) {
                console.error("❌ Email error:", error);
            }
        });
    }
    /**
     * Get notification content
     */
    getContent(type, data) {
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
        return (templates[type] || {
            title: "Notification",
            message: "You have a new notification",
        });
    }
    /**
     * Get email content
     */
    getEmailContent(type, data, user) {
        const baseUrl = (process.env.APP_URL || "").replace(/\/+$/, "");
        const recipientName = `${user.first_name || ""} ${user.last_name || ""}`.trim() ||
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
                .map(([label, val]) => `
            <tr>
              <td style="padding:5px 0; font-size:13px; color:#64748b; width:96px; vertical-align:top;">${(0, emailTemplate_1.escapeEmailHtml)(label)}</td>
              <td style="padding:5px 0; font-size:13px; color:#0f172a; font-weight:600; vertical-align:top;">${(0, emailTemplate_1.escapeEmailHtml)(val)}</td>
            </tr>`)
                .join("");
            const bodySectionsHtml = `
        <tr>
          <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
            <p style="margin:0 0 10px 0;">Hi ${(0, emailTemplate_1.escapeEmailHtml)(recipientName)},</p>
            <p style="margin:0 0 14px 0;">${isNew
                ? "A new support ticket has been created."
                : "A support ticket has been assigned to you."}</p>
            <div style="margin:0 0 16px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                ${summaryRows}
              </table>
            </div>
            ${baseUrl && data.ticketId
                ? `<a href="${(0, emailTemplate_1.escapeEmailHtml)(`${baseUrl}/tickets/${data.ticketId}`)}" style="display:inline-block; background-color:#2563eb; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">View Ticket</a>`
                : ""}
          </td>
        </tr>`;
            return {
                subject: `${isNew ? "New" : "Assigned"} Ticket #${data.ticketNumber}`,
                html: (0, emailTemplate_1.renderEmailDocument)({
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
            <p style="margin:0 0 10px 0;">Hi ${(0, emailTemplate_1.escapeEmailHtml)(recipientName)},</p>
            <p style="margin:0 0 12px 0;"><strong>Ticket #${(0, emailTemplate_1.escapeEmailHtml)(data.ticketNumber)}</strong> is approaching its SLA threshold.</p>
            <div style="margin:0 0 14px 0; padding:12px 14px; background-color:#fef3c7; border:1px solid #fde68a; border-radius:8px; font-size:13px; color:#92400e;">
              <strong>Action Required:</strong> Please review and respond as soon as possible.
            </div>
            ${baseUrl && data.ticketId
                ? `<a href="${(0, emailTemplate_1.escapeEmailHtml)(`${baseUrl}/tickets/${data.ticketId}`)}" style="display:inline-block; background-color:#d97706; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">View Ticket Now</a>`
                : ""}
          </td>
        </tr>`;
            return {
                subject: `SLA Warning - Ticket #${data.ticketNumber}`,
                html: (0, emailTemplate_1.renderEmailDocument)({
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
    emitNotificationsRead(userId, payload) {
        if (!this.io || !userId)
            return;
        this.io.to(`user_${userId}`).emit("notifications:read", payload);
    }
    markAsRead(notificationId_1, userId_1) {
        return __awaiter(this, arguments, void 0, function* (notificationId, userId, markTicket = false) {
            const existing = yield prisma_config_1.default.notifications.findFirst({
                where: userId
                    ? { id: notificationId, user_id: userId }
                    : { id: notificationId },
                select: { id: true, user_id: true, ticket_id: true, read: true },
            });
            if (!existing) {
                const unreadCount = userId ? yield this.getUnreadCount(userId) : 0;
                return { found: false, ticketId: null, updatedCount: 0, unreadCount };
            }
            const targetUserId = existing.user_id;
            let updatedCount = 0;
            if (markTicket && existing.ticket_id) {
                const result = yield prisma_config_1.default.notifications.updateMany({
                    where: {
                        user_id: targetUserId,
                        ticket_id: existing.ticket_id,
                        read: false,
                    },
                    data: { read: true },
                });
                updatedCount = result.count;
            }
            else if (!existing.read) {
                const result = yield prisma_config_1.default.notifications.updateMany({
                    where: { id: existing.id, user_id: targetUserId, read: false },
                    data: { read: true },
                });
                updatedCount = result.count;
            }
            const unreadCount = yield this.getUnreadCount(targetUserId);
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
        });
    }
    markTicketAsRead(userId, ticketId) {
        return __awaiter(this, void 0, void 0, function* () {
            const result = yield prisma_config_1.default.notifications.updateMany({
                where: {
                    user_id: userId,
                    ticket_id: ticketId,
                    read: false,
                },
                data: { read: true },
            });
            const unreadCount = yield this.getUnreadCount(userId);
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
        });
    }
    markAllAsRead(userId) {
        return __awaiter(this, void 0, void 0, function* () {
            const result = yield prisma_config_1.default.notifications.updateMany({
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
        });
    }
    getUnreadCount(userId) {
        return __awaiter(this, void 0, void 0, function* () {
            return yield prisma_config_1.default.notifications.count({
                where: { user_id: userId, read: false },
            });
        });
    }
}
exports.default = new NotificationService();
