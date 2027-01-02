// mailer/sendSatisfactionEmail.ts
import jwt from "jsonwebtoken";
import { getMailer } from "./sendCreatedResponse";
import { isEmailAllowed } from "../utils/emailWhitelist";
import {
  getInternalMailboxEmailSet,
  getOfficialReplyToEmail,
  getOfficialSupportEmail,
  sanitizeCustomerFacingEmailContent,
} from "../utils/supportEmail";
import {
  formatCompanyFooterHtml,
  formatUserSignatureHtml,
  getCompanyFooter,
  getCompanySignature,
} from "../utils/userSignature";
import {
  escapeEmailHtml,
  formatEmailFragmentHtml,
  renderEmailDocument,
} from "../utils/emailTemplate";

const getJwtSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not configured for feedback email signing");
  }
  return secret;
};

const getBaseUrl = (): string =>
  (
    process.env.PUBLIC_BASE_URL ||
    "https://ticketing-app-api.dcctz.com/api/v1"
  )
    .trim()
    .replace(/\/+$/, "");

interface FeedbackEmailProps {
  ticketId: number | string;
  ticketNumber: string | number;
  requesterEmail: string;
  requesterName?: string;
  companyId?: number | null;
  body: string;
}

function signFeedbackToken({
  ticketId,
  email,
}: {
  ticketId: number | string;
  email: string;
}): string {
  return jwt.sign(
    { ticketId, email, purpose: "ticket_feedback" },
    getJwtSecret(),
    {
      expiresIn: "7d",
    },
  );
}

export const sendSatisfactionEmail = async ({
  body = "",
  ticketId,
  ticketNumber,
  requesterEmail,
  requesterName,
  companyId,
}: FeedbackEmailProps): Promise<void> => {
  if (process.env.DISABLE_CUSTOMER_EMAILS === "true") {
    console.log(
      `🚫 Customer emails disabled (DISABLE_CUSTOMER_EMAILS=true); skipping satisfaction email for #${ticketNumber}`,
    );
    return;
  }

  const normalizedEmail = (requesterEmail || "").trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes("@")) {
    console.log(
      `⏭️ Skipping satisfaction email for #${ticketNumber}: missing or invalid requester email`,
    );
    return;
  }

  if (!isEmailAllowed(normalizedEmail)) {
    console.log(
      `⏭️ Skipping satisfaction email for #${ticketNumber}: ${normalizedEmail} is not in ALLOWED_TICKET_EMAILS`,
    );
    return;
  }

  const token = signFeedbackToken({ ticketId, email: normalizedEmail });
  const baseUrl = getBaseUrl();

  const yesUrl = `${baseUrl}/feedback?t=${encodeURIComponent(token)}&v=1`;
  const noUrl = `${baseUrl}/feedback?t=${encodeURIComponent(token)}&v=0`;

  const [{ transporter, fromEmail, fromName, replyTo }, companySignature, companyFooter] =
    await Promise.all([
      getMailer(),
      getCompanySignature({ companyId, requesterEmail: normalizedEmail }),
      getCompanyFooter({ companyId, requesterEmail: normalizedEmail }),
    ]);
  const companySignatureHtml = formatUserSignatureHtml(companySignature);
  const companyFooterHtml = formatCompanyFooterHtml(companyFooter);

  const formattedBody =
    body && body !== "Resolved" ? formatEmailFragmentHtml(body) : "";

  const bodySectionsHtml = `
    <tr>
      <td class="dcc-card-body" style="padding:0 0 12px 0; background-color:#ffffff; font-size:14px; line-height:1.5; color:#222222;">
        <p style="margin:0 0 6px 0;">Hi ${escapeEmailHtml(requesterName || "Customer")},</p>
        <p style="margin:0 0 8px 0;">Your ticket <strong>#${escapeEmailHtml(
          ticketNumber,
        )}</strong> has been resolved.</p>
        ${
          formattedBody
            ? `<div class="dcc-prose" style="margin:0 0 10px 0; padding:8px 0; border-top:1px solid #e5e7eb; border-bottom:1px solid #e5e7eb; font-size:13px; color:#333333; line-height:1.45;">${formattedBody}</div>`
            : ""
        }
        ${
          body !== "Resolved"
            ? `<p style="margin:0 0 6px 0; font-size:13px; color:#555555;">This solution was generated and reviewed with the help of our AI assistant to provide a faster response.</p>`
            : ""
        }
        <p style="margin:0 0 10px 0;">Please let us know whether the solution worked for you:</p>
        <div style="margin:0 0 4px 0; font-size:13px;">
          <a href="${yesUrl}" style="display:inline-block; color:#222222; border:1px solid #d1d5db; padding:6px 12px; border-radius:4px; text-decoration:none; margin-right:8px;">&#10003; I&#39;m satisfied</a>
          <a href="${noUrl}" style="display:inline-block; color:#222222; border:1px solid #d1d5db; padding:6px 12px; border-radius:4px; text-decoration:none;">&#10005; Not satisfied</a>
        </div>
        ${companySignatureHtml}
      </td>
    </tr>`;

  const html = sanitizeCustomerFacingEmailContent(
    renderEmailDocument({
      title: `Ticket #${ticketNumber} Resolved - Feedback`,
      emailType: "ticket-satisfaction",
      bodySectionsHtml,
      cardFooterHtml: `This is a one-click link to record your response.${companyFooterHtml}`,
    }),
  );

  const officialFromEmail = getOfficialSupportEmail({
    envFromEmail: fromEmail,
  });
  const officialReplyTo = getOfficialReplyToEmail({
    envReplyTo: replyTo,
    fromEmail: officialFromEmail,
  });
  const rawMailFrom = (process.env.MAIL_FROM || "").trim();
  const internalSet = getInternalMailboxEmailSet();
  const mailFromUsesInternal = Array.from(internalSet).some((addr) =>
    rawMailFrom.toLowerCase().includes(addr),
  );
  const fromAddress =
    rawMailFrom && !mailFromUsesInternal
      ? rawMailFrom
      : `"${fromName.replace(/"/g, "")}" <${officialFromEmail}>`;
  const domain =
    officialFromEmail && officialFromEmail.includes("@")
      ? officialFromEmail.split("@")[1]
      : "doubleclick.co.tz";
  const feedbackMessageId = `<ticket-${ticketId}-feedback-${Date.now()}@${domain}>`;

  await transporter.sendMail({
    to: requesterName
      ? `"${requesterName.replace(/"/g, "")}" <${normalizedEmail}>`
      : normalizedEmail,
    from: fromAddress,
    replyTo: officialReplyTo,
    // cc: ["shreyansh.tripathi@ampleserv.com", "anil.kumar@ampleserv.com"],
    subject: `Ticket #${ticketNumber} resolved — quick feedback`,
    html,
    messageId: feedbackMessageId,
    headers: {
      "Auto-Submitted": "auto-generated",
      "X-DCC-System-Email": "true",
      "X-Ticket-ID": String(ticketNumber),
      "X-Ticket-DB-ID": String(ticketId),
    },
  });
};
