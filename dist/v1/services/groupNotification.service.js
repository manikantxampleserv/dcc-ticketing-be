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
exports.ensureNotificationGroupTables = ensureNotificationGroupTables;
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const sendEmailComment_1 = __importDefault(require("../../types/sendEmailComment"));
const emailWhitelist_1 = require("../../utils/emailWhitelist");
const emailTemplate_1 = require("../../utils/emailTemplate");
const groupPurposes_1 = require("../../constants/groupPurposes");
let groupTablesChecked = false;
/**
 * Ensures `notification_groups` and `notification_group_members` tables exist in SQL Server.
 */
function ensureNotificationGroupTables() {
    return __awaiter(this, void 0, void 0, function* () {
        if (groupTablesChecked)
            return;
        try {
            yield prisma_config_1.default.$executeRawUnsafe(`
      IF OBJECT_ID('notification_groups', 'U') IS NULL
      BEGIN
        CREATE TABLE notification_groups (
          id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
          group_name NVARCHAR(150) NOT NULL,
          purpose NVARCHAR(100) NOT NULL,
          description NVARCHAR(500) NULL,
          is_active BIT NOT NULL DEFAULT 1,
          created_by INT NULL,
          updated_by INT NULL,
          created_at DATETIME2 NOT NULL DEFAULT GETDATE(),
          updated_at DATETIME2 NOT NULL DEFAULT GETDATE(),
          CONSTRAINT UQ_notification_groups_purpose UNIQUE (purpose)
        );
        CREATE INDEX IX_notification_groups_purpose ON notification_groups(purpose);
        CREATE INDEX IX_notification_groups_is_active ON notification_groups(is_active);
      END;
    `);
            yield prisma_config_1.default.$executeRawUnsafe(`
      IF OBJECT_ID('notification_group_members', 'U') IS NULL
      BEGIN
        CREATE TABLE notification_group_members (
          id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
          group_id INT NOT NULL,
          user_id INT NOT NULL,
          created_at DATETIME2 NOT NULL DEFAULT GETDATE(),
          CONSTRAINT UQ_notification_group_members_group_user UNIQUE (group_id, user_id),
          CONSTRAINT FK_notification_group_members_group FOREIGN KEY (group_id) REFERENCES notification_groups(id) ON DELETE CASCADE,
          CONSTRAINT FK_notification_group_members_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IX_notification_group_members_group_id ON notification_group_members(group_id);
        CREATE INDEX IX_notification_group_members_user_id ON notification_group_members(user_id);
      END;
    `);
            groupTablesChecked = true;
        }
        catch (err) {
            console.warn("⚠️ Could not verify notification_groups tables:", err);
        }
    });
}
function formatPersonName(first, last) {
    return `${first || ""} ${last || ""}`.trim();
}
function getUserDisplayName(user) {
    if (!user)
        return "";
    return (formatPersonName(user.first_name, user.last_name) ||
        user.username ||
        user.email ||
        "");
}
class GroupNotificationService {
    /**
     * Dispatches an email to all active users belonging to the active group configured
     * for the specified operation `purpose`. Non-throwing so caller flows never break.
     */
    notifyGroupByPurpose(purpose_1) {
        return __awaiter(this, arguments, void 0, function* (purpose, payload = {}) {
            var _a, _b, _c, _d, _e, _f, _g, _h, _j;
            try {
                yield ensureNotificationGroupTables();
                const purposeDef = (0, groupPurposes_1.getGroupPurposeDefinition)(purpose);
                if (!purposeDef)
                    return;
                const group = yield prisma_config_1.default.notification_groups.findFirst({
                    where: { purpose, is_active: true },
                    include: {
                        members: {
                            include: {
                                user: {
                                    select: {
                                        id: true,
                                        first_name: true,
                                        last_name: true,
                                        email: true,
                                        is_active: true,
                                    },
                                },
                            },
                        },
                    },
                });
                if (!group)
                    return;
                const recipientEmails = (0, emailWhitelist_1.normalizeUniqueEmails)((group.members || [])
                    .filter((m) => m.user && m.user.is_active !== false && m.user.email)
                    .map((m) => m.user.email));
                if (recipientEmails.length === 0)
                    return;
                let ticketRecord = payload.ticket || null;
                const resolvedTicketId = Number((_b = (_a = payload.ticketId) !== null && _a !== void 0 ? _a : ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.id) !== null && _b !== void 0 ? _b : 0);
                // Hydrate missing ticket relations if needed (skip for deleted tickets)
                const needsTicketLookup = purpose !== "ticket_deleted" &&
                    resolvedTicketId > 0 &&
                    (!ticketRecord ||
                        (!payload.priority && !((_c = ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.sla_priority) === null || _c === void 0 ? void 0 : _c.priority)) ||
                        (!payload.assignedAgentName &&
                            (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.assigned_agent_id) &&
                            !(ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.agents_user)));
                if (needsTicketLookup) {
                    const dbTicket = yield prisma_config_1.default.tickets
                        .findUnique({
                        where: { id: resolvedTicketId },
                        include: {
                            customers: { select: { first_name: true, last_name: true, email: true } },
                            agents_user: {
                                select: { first_name: true, last_name: true, email: true, username: true },
                            },
                            sla_priority: { select: { priority: true } },
                            categories: { select: { category_name: true } },
                        },
                    })
                        .catch(() => null);
                    if (dbTicket) {
                        ticketRecord = Object.assign(Object.assign({}, dbTicket), (ticketRecord || {}));
                    }
                }
                const ticketNumber = payload.ticketNumber || (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.ticket_number) || (resolvedTicketId ? String(resolvedTicketId) : "");
                const ticketSubject = payload.subject || (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.subject) || "Support Ticket";
                const status = payload.status || (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.status) || "";
                const priority = payload.priority || ((_d = ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.sla_priority) === null || _d === void 0 ? void 0 : _d.priority) || "";
                const source = payload.source || (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.source) || "";
                const customerName = payload.customerName ||
                    (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.customer_name) ||
                    formatPersonName((_e = ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.customers) === null || _e === void 0 ? void 0 : _e.first_name, (_f = ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.customers) === null || _f === void 0 ? void 0 : _f.last_name) ||
                    "";
                const customerEmail = payload.customerEmail ||
                    (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.customer_email) ||
                    ((_g = ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.customers) === null || _g === void 0 ? void 0 : _g.email) ||
                    "";
                const assignedAgentName = payload.assignedAgentName ||
                    getUserDisplayName(ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.agents_user) ||
                    "";
                const assignedAgentEmail = payload.assignedAgentEmail ||
                    ((_h = ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.agents_user) === null || _h === void 0 ? void 0 : _h.email) ||
                    "";
                const supportType = payload.supportType || ((_j = ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.categories) === null || _j === void 0 ? void 0 : _j.category_name) || "";
                const supportLevel = payload.supportLevel || (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.support_level_id) || "";
                const summaryRows = [];
                if (ticketNumber)
                    summaryRows.push(["Ticket", `#${ticketNumber}`]);
                if (ticketSubject)
                    summaryRows.push(["Subject", ticketSubject]);
                if (status) {
                    summaryRows.push([
                        "Status",
                        payload.previousStatus && payload.previousStatus !== status
                            ? `${payload.previousStatus} → ${status}`
                            : status,
                    ]);
                }
                if (priority) {
                    summaryRows.push([
                        "Priority",
                        payload.previousPriority && payload.previousPriority !== priority
                            ? `${payload.previousPriority} → ${priority}`
                            : priority,
                    ]);
                }
                if (customerName || customerEmail) {
                    const custLabel = customerName && customerEmail && customerName !== customerEmail
                        ? `${customerName} (${customerEmail})`
                        : customerName || customerEmail;
                    summaryRows.push(["Customer", custLabel]);
                }
                if (assignedAgentName || assignedAgentEmail) {
                    const agentLabel = assignedAgentName &&
                        assignedAgentEmail &&
                        assignedAgentName !== assignedAgentEmail
                        ? `${assignedAgentName} (${assignedAgentEmail})`
                        : assignedAgentName || assignedAgentEmail;
                    summaryRows.push(["Assigned To", agentLabel]);
                }
                else if (purpose === "ticket_created") {
                    summaryRows.push(["Assigned To", "Unassigned"]);
                }
                if (supportType)
                    summaryRows.push(["Support Type", supportType]);
                if (supportLevel)
                    summaryRows.push(["Support Level", String(supportLevel)]);
                if (source)
                    summaryRows.push(["Source", source]);
                if (payload.performedByName || payload.performedByEmail) {
                    const actorLabel = payload.performedByName &&
                        payload.performedByEmail &&
                        payload.performedByName !== payload.performedByEmail
                        ? `${payload.performedByName} (${payload.performedByEmail})`
                        : payload.performedByName || payload.performedByEmail || "";
                    if (actorLabel)
                        summaryRows.push(["Action By", actorLabel]);
                }
                if (payload.remarks)
                    summaryRows.push(["Remarks", payload.remarks]);
                if (Array.isArray(payload.extraFields)) {
                    for (const field of payload.extraFields) {
                        if ((field === null || field === void 0 ? void 0 : field.label) && (field === null || field === void 0 ? void 0 : field.value)) {
                            summaryRows.push([field.label, field.value]);
                        }
                    }
                }
                summaryRows.push(["Event Time", (0, emailTemplate_1.formatEmailDate)(new Date()) || new Date().toISOString()]);
                const summaryRowsHtml = summaryRows
                    .map(([label, val]) => `
            <tr>
              <td style="padding:5px 0; font-size:13px; color:#64748b; width:120px; vertical-align:top;">${(0, emailTemplate_1.escapeEmailHtml)(label)}</td>
              <td style="padding:5px 0; font-size:13px; color:#0f172a; font-weight:600; vertical-align:top; word-break:break-word;">${(0, emailTemplate_1.escapeEmailHtml)(val)}</td>
            </tr>`)
                    .join("");
                const rawDetails = payload.detailsHtml ||
                    payload.detailsText ||
                    (purpose === "ticket_created"
                        ? (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.description) || (ticketRecord === null || ticketRecord === void 0 ? void 0 : ticketRecord.email_body_text)
                        : "");
                const formattedDetailsHtml = (0, emailTemplate_1.formatEmailFragmentHtml)(rawDetails);
                const detailsBlock = formattedDetailsHtml
                    ? `
          <div style="margin:0 0 16px 0; padding:12px 14px; background-color:#ffffff; border:1px solid #e2e8f0; border-left:3px solid ${purposeDef.accentColor}; border-radius:8px;">
            <div style="margin:0 0 6px 0; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:#64748b;">
              Details
            </div>
            <div class="dcc-prose" style="font-size:13px; color:#334155; line-height:1.55; word-break:break-word;">
              ${formattedDetailsHtml}
            </div>
          </div>`
                    : "";
                const baseUrl = (process.env.FRONTEND_URL || "").trim().replace(/\/+$/, "");
                const viewTicketUrl = baseUrl && resolvedTicketId > 0 && purpose !== "ticket_deleted"
                    ? `${baseUrl}/tickets/${resolvedTicketId}`
                    : "";
                const actionSummary = payload.actionSummary ||
                    `Event "${purposeDef.label}" triggered${ticketNumber ? ` for Ticket #${ticketNumber}` : ""}.`;
                const bodySectionsHtml = `
        <tr>
          <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
            <div style="margin:0 0 14px 0; padding:8px 12px; background-color:#f1f5f9; border:1px solid #e2e8f0; border-radius:8px; font-size:12px; color:#334155;">
              <strong>Group:</strong> ${(0, emailTemplate_1.escapeEmailHtml)(group.group_name)} &nbsp;&bull;&nbsp;
              <strong>Purpose:</strong> ${(0, emailTemplate_1.escapeEmailHtml)(purposeDef.label)}
            </div>
            <p style="margin:0 0 14px 0; font-size:14px; color:#0f172a;">
              ${(0, emailTemplate_1.escapeEmailHtml)(actionSummary)}
            </p>
            <div style="margin:0 0 16px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                ${summaryRowsHtml}
              </table>
            </div>
            ${detailsBlock}
            ${viewTicketUrl
                    ? `<a href="${(0, emailTemplate_1.escapeEmailHtml)(viewTicketUrl)}" style="display:inline-block; background-color:${purposeDef.accentColor}; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">View Ticket</a>`
                    : ""}
          </td>
        </tr>`;
                const emailSubject = ticketNumber
                    ? `[${purposeDef.label}] Ticket #${ticketNumber}: ${ticketSubject}`
                    : `[${purposeDef.label}] ${ticketSubject}`;
                const html = (0, emailTemplate_1.renderEmailDocument)({
                    title: emailSubject,
                    emailType: `group-${purpose}`,
                    accentColor: purposeDef.accentColor,
                    ticketNumber: ticketNumber || undefined,
                    subject: ticketSubject,
                    headerBadge: {
                        label: purposeDef.badgeLabel,
                        bg: purposeDef.badgeBg,
                        color: purposeDef.badgeColor,
                        border: purposeDef.badgeBorder,
                    },
                    bodySectionsHtml,
                    cardFooterHtml: `You received this email because you are a member of the <strong>${(0, emailTemplate_1.escapeEmailHtml)(group.group_name)}</strong> notification group (${(0, emailTemplate_1.escapeEmailHtml)(purposeDef.label)}).`,
                });
                const sent = yield sendEmailComment_1.default.sendDirectEmail({
                    to: recipientEmails,
                    subject: emailSubject,
                    html,
                    headers: Object.assign({ "X-Group-Purpose": purpose, "X-Group-Name": group.group_name }, (ticketNumber ? { "X-Ticket-ID": String(ticketNumber) } : {})),
                });
                if (sent) {
                    console.log(`📧 Group notification [${purpose}] sent to ${recipientEmails.length} user(s) in "${group.group_name}" (${recipientEmails.join(", ")})`);
                }
            }
            catch (error) {
                console.error(`❌ Failed to dispatch group notification for purpose "${purpose}":`, error);
            }
        });
    }
}
const groupNotificationService = new GroupNotificationService();
exports.default = groupNotificationService;
