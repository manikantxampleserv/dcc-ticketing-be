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

const JWT_SECRET = process.env.JWT_SECRET as string;
const BASE_URL =
  (process.env.PUBLIC_BASE_URL as string) ||
  "https://ticketing_app_api.dcctz.com/api/v1";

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

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    body { margin:0; padding:0; background-color:#ffffff; width:100% !important; -webkit-text-size-adjust:100%; }
    img { max-width:100% !important; height:auto !important; }
    @media only screen and (max-width: 600px) {
      .zd-pad { padding: 14px 12px !important; }
      .zd-btn { display:block !important; width:100% !important; text-align:center !important; margin-bottom:8px !important; }
    }
  </style>
</head>
<body style="margin:0; padding:0; background-color:#ffffff; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif; color:#1e293b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; background-color:#ffffff;">
    <tr>
      <td class="zd-pad" style="padding:18px 24px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
          <tr>
            <td style="padding:0 0 12px 0; border-bottom:1px solid #e2e8f0;">
              <span style="font-size:14px; font-weight:700; color:#0f172a;">Ticket #${ticketNumber}</span>
              <span style="display:inline-block; background-color:#dcfce7; color:#15803d; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:700; margin-left:8px;">RESOLVED</span>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 0; font-size:14px; line-height:1.65; color:#1e293b;">
              ${body === "Resolved" ? "" : `<div style="margin-bottom:14px;">${body}</div>`}
              <p style="margin:0 0 10px 0;">Hi ${requesterName || "Customer"},</p>
              <p style="margin:0 0 10px 0;">Your ticket <strong>#${ticketNumber}</strong> has been resolved.</p>
              ${
                body !== "Resolved"
                  ? `<p style="margin:0 0 10px 0; color:#475569;">The solution was generated and reviewed with the help of our AI assistant to speed up the process and give you a quicker response.</p>`
                  : ""
              }
              <p style="margin:0 0 16px 0;">Please let us know whether the solution worked for you. Your feedback helps us improve our service.</p>
              <div style="margin:16px 0;">
                <a class="zd-btn" href="${yesUrl}" style="display:inline-block; background-color:#16a34a; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600; margin-right:8px;">
                  ✓ I’m satisfied
                </a>
                <a class="zd-btn" href="${noUrl}" style="display:inline-block; background-color:#ef4444; color:#ffffff; padding:10px 18px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600;">
                  ✕ Not satisfied
                </a>
              </div>
              ${companySignatureHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:14px 0 4px 0; border-top:1px solid #e2e8f0; font-size:12px; color:#64748b;">
              This is a one-click link to record your response.
              ${companyFooterHtml}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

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
