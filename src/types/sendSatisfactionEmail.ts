// mailer/sendSatisfactionEmail.ts
import jwt from "jsonwebtoken";
import nodemailer from "nodemailer";
import { isEmailAllowed } from "../utils/emailWhitelist";
import {
  formatCompanyFooterHtml,
  formatUserSignatureHtml,
  getCompanyFooter,
  getCompanySignature,
} from "../utils/userSignature";
import {
  escapeEmailHtml,
  formatEmailFragmentHtml,
  getStatusBadgeStyle,
  renderEmailDocument,
} from "../utils/emailTemplate";

const JWT_SECRET = process.env.JWT_SECRET as string;
const BASE_URL =
  (process.env.PUBLIC_BASE_URL as string) ||
  "https://ticketing-app-api.dcctz.com/api/v1";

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
  return jwt.sign({ ticketId, email, purpose: "ticket_feedback" }, JWT_SECRET, {
    expiresIn: "1d",
  });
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

  if (!requesterEmail || !isEmailAllowed(requesterEmail)) {
    console.log(
      `⏭️ Skipping satisfaction email for #${ticketNumber}: ${requesterEmail || "missing"} is not in ALLOWED_TICKET_EMAILS`,
    );
    return;
  }

  const token = signFeedbackToken({ ticketId, email: requesterEmail });

  const yesUrl = `${BASE_URL}/feedback?t=${encodeURIComponent(token)}&v=1`;
  const noUrl = `${BASE_URL}/feedback?t=${encodeURIComponent(token)}&v=0`;

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: 587,
    secure: false,
    auth: {
      user: process.env.SMTP_USERNAME!,
      pass: process.env.SMTP_PASSWORD!,
    },
  });

  const [companySignature, companyFooter] = await Promise.all([
    getCompanySignature({ companyId, requesterEmail }),
    getCompanyFooter({ companyId, requesterEmail }),
  ]);
  const companySignatureHtml = formatUserSignatureHtml(companySignature);
  const companyFooterHtml = formatCompanyFooterHtml(companyFooter);

  const formattedBody =
    body && body !== "Resolved" ? formatEmailFragmentHtml(body) : "";

  const bodySectionsHtml = `
    <tr>
      <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
        ${
          formattedBody
            ? `<div class="dcc-prose" style="margin:0 0 14px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; font-size:13px; color:#334155;">${formattedBody}</div>`
            : ""
        }
        <p style="margin:0 0 10px 0;">Hi ${escapeEmailHtml(requesterName || "Customer")},</p>
        <p style="margin:0 0 10px 0;">Your ticket <strong>#${escapeEmailHtml(
          ticketNumber,
        )}</strong> has been resolved.</p>
        ${
          body !== "Resolved"
            ? `<p style="margin:0 0 10px 0; color:#475569;">The solution was generated and reviewed with the help of our AI assistant to give you a quicker response.</p>`
            : ""
        }
        <p style="margin:0 0 16px 0;">Please let us know whether the solution worked for you. Your feedback helps us improve our service.</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
          <tr>
            <td class="dcc-btn" style="padding:0;">
              <a class="dcc-btn" href="${yesUrl}" style="display:inline-block; background-color:#16a34a; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600; line-height:1.2; white-space:nowrap;">
                &#10003; I&#39;m satisfied
              </a>
            </td>
            <td class="dcc-btn-spacer" width="10" style="width:10px; font-size:0; line-height:0;">&nbsp;</td>
            <td class="dcc-btn" style="padding:0;">
              <a class="dcc-btn" href="${noUrl}" style="display:inline-block; background-color:#dc2626; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600; line-height:1.2; white-space:nowrap;">
                &#10005; Not satisfied
              </a>
            </td>
          </tr>
        </table>
        ${companySignatureHtml}
      </td>
    </tr>`;

  const html = renderEmailDocument({
    title: `Ticket #${ticketNumber} Resolved - Feedback`,
    emailType: "ticket-satisfaction",
    accentColor: "#16a34a",
    ticketNumber,
    subject: "Quick Feedback on Your Resolved Ticket",
    headerBadge: getStatusBadgeStyle("Resolved"),
    bodySectionsHtml,
    cardFooterHtml: `This is a one-click link to record your response.${companyFooterHtml}`,
  });

  const fromAddress =
    process.env.MAIL_FROM ||
    (process.env.SMTP_USERNAME
      ? `"Doubleclick Consulting Limited" <${process.env.SMTP_USERNAME}>`
      : undefined);

  await transporter.sendMail({
    to: requesterName
      ? `"${requesterName.replace(/"/g, "")}" <${requesterEmail}>`
      : requesterEmail,
    from: fromAddress,
    // cc: ["shreyansh.tripathi@ampleserv.com", "anil.kumar@ampleserv.com"],
    subject: `Ticket #${ticketNumber} resolved — quick feedback`,
    html,
  });
};
