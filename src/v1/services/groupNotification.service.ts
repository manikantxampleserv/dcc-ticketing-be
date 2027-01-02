import prisma from "../../utils/prisma.config";
import emailService from "../../types/sendEmailComment";
import { normalizeUniqueEmails } from "../../utils/emailWhitelist";
import {
  escapeEmailHtml,
  formatEmailDate,
  formatEmailFragmentHtml,
  renderEmailDocument,
  renderMetadataTable,
} from "../../utils/emailTemplate";
import {
  getGroupPurposeDefinition,
  GroupPurposeKey,
} from "../../constants/groupPurposes";

let groupTablesChecked = false;

/**
 * Ensures `notification_groups` and `notification_group_members` tables exist in SQL Server.
 */
export async function ensureNotificationGroupTables(): Promise<void> {
  if (groupTablesChecked) return;
  try {
    await prisma.$executeRawUnsafe(`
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
    await prisma.$executeRawUnsafe(`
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
  } catch (err) {
    console.warn("⚠️ Could not verify notification_groups tables:", err);
  }
}

export interface GroupTicketEventPayload {
  ticket?: any;
  ticketId?: number | null;
  ticketNumber?: string | null;
  subject?: string | null;
  status?: string | null;
  previousStatus?: string | null;
  priority?: string | null;
  previousPriority?: string | null;
  source?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  assignedAgentName?: string | null;
  assignedAgentEmail?: string | null;
  supportType?: string | null;
  supportLevel?: string | null;
  performedByName?: string | null;
  performedByEmail?: string | null;
  actionSummary?: string | null;
  detailsHtml?: string | null;
  detailsText?: string | null;
  remarks?: string | null;
  extraFields?: Array<{ label: string; value: string }>;
}

function formatPersonName(first?: string | null, last?: string | null): string {
  return `${first || ""} ${last || ""}`.trim();
}

function getUserDisplayName(user?: {
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
  email?: string | null;
} | null): string {
  if (!user) return "";
  return (
    formatPersonName(user.first_name, user.last_name) ||
    user.username ||
    user.email ||
    ""
  );
}

class GroupNotificationService {
  /**
   * Dispatches an email to all active users belonging to the active group configured
   * for the specified operation `purpose`. Non-throwing so caller flows never break.
   */
  async notifyGroupByPurpose(
    purpose: GroupPurposeKey,
    payload: GroupTicketEventPayload = {},
  ): Promise<void> {
    try {
      await ensureNotificationGroupTables();

      const purposeDef = getGroupPurposeDefinition(purpose);
      if (!purposeDef) return;

      const group = await prisma.notification_groups.findFirst({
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

      if (!group) return;

      const recipientEmails = normalizeUniqueEmails(
        (group.members || [])
          .filter((m) => m.user && m.user.is_active !== false && m.user.email)
          .map((m) => m.user!.email),
      );

      if (recipientEmails.length === 0) return;

      let ticketRecord = payload.ticket || null;
      const resolvedTicketId = Number(
        payload.ticketId ?? ticketRecord?.id ?? 0,
      );

      // Hydrate missing ticket relations if needed (skip for deleted tickets)
      const needsTicketLookup =
        purpose !== "ticket_deleted" &&
        resolvedTicketId > 0 &&
        (!ticketRecord ||
          (!payload.priority && !ticketRecord?.sla_priority?.priority) ||
          (!payload.assignedAgentName &&
            ticketRecord?.assigned_agent_id &&
            !ticketRecord?.agents_user));

      if (needsTicketLookup) {
        const dbTicket = await prisma.tickets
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
          ticketRecord = { ...dbTicket, ...(ticketRecord || {}) };
        }
      }

      const ticketNumber =
        payload.ticketNumber || ticketRecord?.ticket_number || (resolvedTicketId ? String(resolvedTicketId) : "");
      const ticketSubject =
        payload.subject || ticketRecord?.subject || "Support Ticket";
      const status = payload.status || ticketRecord?.status || "";
      const priority =
        payload.priority || ticketRecord?.sla_priority?.priority || "";
      const source = payload.source || ticketRecord?.source || "";

      const customerName =
        payload.customerName ||
        ticketRecord?.customer_name ||
        formatPersonName(
          ticketRecord?.customers?.first_name,
          ticketRecord?.customers?.last_name,
        ) ||
        "";
      const customerEmail =
        payload.customerEmail ||
        ticketRecord?.customer_email ||
        ticketRecord?.customers?.email ||
        "";

      const assignedAgentName =
        payload.assignedAgentName ||
        getUserDisplayName(ticketRecord?.agents_user) ||
        "";
      const assignedAgentEmail =
        payload.assignedAgentEmail ||
        ticketRecord?.agents_user?.email ||
        "";

      const supportType =
        payload.supportType || ticketRecord?.categories?.category_name || "";
      const supportLevel =
        payload.supportLevel || ticketRecord?.support_level_id || "";

      const custLabel =
        customerName && customerEmail && customerName !== customerEmail
          ? `${customerName} (${customerEmail})`
          : customerName || customerEmail;
      const agentLabel =
        assignedAgentName &&
        assignedAgentEmail &&
        assignedAgentName !== assignedAgentEmail
          ? `${assignedAgentName} (${assignedAgentEmail})`
          : assignedAgentName || assignedAgentEmail;
      const actorLabel =
        payload.performedByName &&
        payload.performedByEmail &&
        payload.performedByName !== payload.performedByEmail
          ? `${payload.performedByName} (${payload.performedByEmail})`
          : payload.performedByName || payload.performedByEmail || "";

      const summaryRows: Array<[string, string]> = [];
      if (ticketNumber) summaryRows.push(["Ticket #", String(ticketNumber)]);
      if (status) {
        summaryRows.push([
          "Status",
          payload.previousStatus && payload.previousStatus !== status
            ? `${payload.previousStatus} → ${status}`
            : status,
        ]);
      }
      if (custLabel) summaryRows.push(["Requester", custLabel]);
      if (agentLabel) {
        summaryRows.push(["Assignee", agentLabel]);
      } else if (purpose === "ticket_created") {
        summaryRows.push(["Assignee", "Unassigned"]);
      }
      if (priority) {
        summaryRows.push([
          "Priority",
          payload.previousPriority && payload.previousPriority !== priority
            ? `${payload.previousPriority} → ${priority}`
            : priority,
        ]);
      }
      if (supportType) summaryRows.push(["Support Type", supportType]);
      if (supportLevel) summaryRows.push(["Support Level", String(supportLevel)]);
      if (source) summaryRows.push(["Channel", source]);
      if (
        actorLabel &&
        actorLabel.toLowerCase() !== custLabel.toLowerCase()
      ) {
        summaryRows.push(["Action By", actorLabel]);
      }
      if (payload.remarks) summaryRows.push(["Remarks", payload.remarks]);
      if (Array.isArray(payload.extraFields)) {
        for (const field of payload.extraFields) {
          if (field?.label && field?.value) {
            summaryRows.push([field.label, field.value]);
          }
        }
      }

      const eventTime = formatEmailDate(new Date());
      const rawDetails =
        payload.detailsHtml ||
        payload.detailsText ||
        (purpose === "ticket_created"
          ? ticketRecord?.description || ticketRecord?.email_body_text
          : "");
      const formattedDetailsHtml = formatEmailFragmentHtml(rawDetails);
      const detailsAuthor = actorLabel || custLabel || "";
      const detailsBlock = formattedDetailsHtml
        ? `
          <div style="margin:8px 0 0 0; padding:10px 0 0 0; border-top:1px solid #e5e7eb;">
            ${
              detailsAuthor || eventTime
                ? `<div style="font-size:12px; color:#6b7280; margin-bottom:4px; line-height:1.35;">
                    ${detailsAuthor ? `<strong style="color:#222222;">${escapeEmailHtml(detailsAuthor)}</strong>` : ""}${
                      detailsAuthor && eventTime ? " &middot; " : ""
                    }${eventTime ? escapeEmailHtml(eventTime) : ""}
                  </div>`
                : ""
            }
            <div class="dcc-prose" style="font-size:13px; color:#222222; line-height:1.45; word-break:break-word;">
              ${formattedDetailsHtml}
            </div>
          </div>`
        : "";

      const baseUrl = (process.env.FRONTEND_URL || "").trim().replace(/\/+$/, "");
      const viewTicketUrl =
        baseUrl && resolvedTicketId > 0 && purpose !== "ticket_deleted"
          ? `${baseUrl}/tickets/${resolvedTicketId}`
          : "";

      const actionSummary =
        payload.actionSummary ||
        `Event "${purposeDef.label}" triggered${ticketNumber ? ` for Ticket #${ticketNumber}` : ""}.`;

      const bodySectionsHtml = `
        <tr>
          <td class="dcc-card-body" style="padding:0 0 12px 0; background-color:#ffffff; font-size:13px; line-height:1.5; color:#222222;">
            <p style="margin:0; font-size:13px; color:#222222;">
              ${escapeEmailHtml(actionSummary)}
            </p>
            ${detailsBlock}
          </td>
        </tr>`;

      const cardFooterHtml = viewTicketUrl
        ? `Notification for ${escapeEmailHtml(group.group_name)} &middot; <a href="${escapeEmailHtml(
            viewTicketUrl,
          )}" style="color:#1a73e8; text-decoration:underline;">View ticket</a>`
        : `Notification for ${escapeEmailHtml(group.group_name)}.`;

      const emailSubject = ticketNumber
        ? `[${purposeDef.label}] Ticket #${ticketNumber}: ${ticketSubject}`
        : `[${purposeDef.label}] ${ticketSubject}`;

      const html = renderEmailDocument({
        title: emailSubject,
        emailType: `group-${purpose}`,
        bodySectionsHtml,
        cardFooterHtml,
        belowCardHtml: renderMetadataTable(summaryRows),
      });

      const sent = await emailService.sendDirectEmail({
        to: recipientEmails,
        subject: emailSubject,
        html,
        headers: {
          "X-Group-Purpose": purpose,
          "X-Group-Name": group.group_name,
          ...(ticketNumber ? { "X-Ticket-ID": String(ticketNumber) } : {}),
        },
      });

      if (sent) {
        console.log(
          `📧 Group notification [${purpose}] sent to ${recipientEmails.length} user(s) in "${group.group_name}" (${recipientEmails.join(", ")})`,
        );
      }
    } catch (error) {
      console.error(
        `❌ Failed to dispatch group notification for purpose "${purpose}":`,
        error,
      );
    }
  }
}

const groupNotificationService = new GroupNotificationService();
export default groupNotificationService;
