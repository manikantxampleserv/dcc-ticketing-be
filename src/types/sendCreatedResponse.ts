import nodemailer from "nodemailer";
import { PrismaClient } from "@prisma/client";
import { filterAllowedEmails, isEmailAllowed } from "../utils/emailWhitelist";
import {
  formatUserSignatureHtml,
  getCompanySignature,
} from "../utils/userSignature";

const prisma = new PrismaClient();

let cachedTransporter: nodemailer.Transporter | null = null;
let cachedTransportKey: string | null = null;
let cachedConfig: {
  fromEmail: string;
  fromName: string;
  autoReplyMessage: string | null;
  fetchedAt: number;
} | null = null;
let refreshPromise: Promise<void> | null = null;

const CONFIG_TTL_MS = 5 * 60 * 1000;

async function refreshMailerConfig(): Promise<{
  transporter: nodemailer.Transporter;
  fromEmail: string;
  fromName: string;
  autoReplyMessage: string | null;
}> {
  const dbConfig = await prisma.email_configurations.findFirst({
    where: { log_inst: 1, is_active: { not: false } },
    select: {
      smtp_server: true,
      smtp_port: true,
      username: true,
      password: true,
      from_email: true,
      from_name: true,
      auto_reply_message: true,
    },
  });

  const host = dbConfig?.smtp_server || process.env.SMTP_HOST || process.env.MAIL_HOST || "";
  const configuredPort = dbConfig?.smtp_port;
  const envSmtpPort = process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : NaN;
  const isImapPort = configuredPort === 993 || configuredPort === 143;
  // Prefer direct TLS (465) on Gmail when DB stores IMAP port 993, saving STARTTLS roundtrips (~1s faster)
  const port =
    configuredPort && !isImapPort
      ? configuredPort
      : host.toLowerCase() === "smtp.gmail.com"
        ? 465
        : !isNaN(envSmtpPort) && envSmtpPort !== 993 && envSmtpPort !== 143
          ? envSmtpPort
          : 587;
  const user = dbConfig?.username || process.env.SMTP_USERNAME || "";
  const pass = dbConfig?.password || process.env.SMTP_PASSWORD || "";
  const fromEmail = dbConfig?.from_email || process.env.SMTP_FROM_EMAIL || user;
  const fromName = dbConfig?.from_name || "Doubleclick Consulting Limited";

  const transportKey = `${host}:${port}:${user}:${pass}`;
  if (!cachedTransporter || cachedTransportKey !== transportKey) {
    if (cachedTransporter) {
      try {
        cachedTransporter.close();
      } catch {}
    }
    cachedTransporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      pool: true,
      maxConnections: 5,
      maxMessages: Infinity,
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 60000,
      auth: { user, pass },
      tls: {
        rejectUnauthorized: false,
      },
    });
    cachedTransportKey = transportKey;
  }

  cachedConfig = {
    fromEmail,
    fromName,
    autoReplyMessage: dbConfig?.auto_reply_message || null,
    fetchedAt: Date.now(),
  };

  return {
    transporter: cachedTransporter,
    fromEmail,
    fromName,
    autoReplyMessage: cachedConfig.autoReplyMessage,
  };
}

async function getMailer(): Promise<{
  transporter: nodemailer.Transporter;
  fromEmail: string;
  fromName: string;
  autoReplyMessage: string | null;
}> {
  const now = Date.now();
  if (cachedTransporter && cachedConfig) {
    // Return existing warm pooled transporter immediately; refresh config asynchronously if stale
    if (now - cachedConfig.fetchedAt >= CONFIG_TTL_MS && !refreshPromise) {
      refreshPromise = refreshMailerConfig()
        .catch(() => {})
        .finally(() => {
          refreshPromise = null;
        })
        .then(() => undefined);
    }

    return {
      transporter: cachedTransporter,
      fromEmail: cachedConfig.fromEmail,
      fromName: cachedConfig.fromName,
      autoReplyMessage: cachedConfig.autoReplyMessage,
    };
  }

  return await refreshMailerConfig();
}

export async function warmMailerCache(): Promise<void> {
  try {
    const { transporter } = await getMailer();
    transporter.verify().catch((err) => {
      console.warn("⚠️ SMTP mailer pre-warm verify warning:", err?.message || err);
    });
  } catch (error: any) {
    console.warn("⚠️ Could not pre-warm SMTP mailer cache:", error?.message || error);
  }
}
// // mailer/sendSatisfactionEmail.ts
// import jwt from "jsonwebtoken";

// const JWT_SECRET = process.env.JWT_SECRET as string;
// const BASE_URL =
//   (process.env.PUBLIC_BASE_URL as string) ||
//   "https://ticketing_app_api.dcctz.com/api/v1";

// interface FeedbackEmailProps {
//   ticketId: number | string;
//   ticketNumber: string | number;
//   requesterEmail: string;
//   requesterName?: string;
//   body: string;
// }

// function signFeedbackToken({
//   ticketId,
//   email,
// }: {
//   ticketId: number | string;
//   email: string;
// }): string {
//   return jwt.sign({ ticketId, email, purpose: "ticket_feedback" }, JWT_SECRET, {
//     expiresIn: "1d",
//   });
// }

// export const sendSatisfactionEmail = async ({
//   body = "",
//   ticketId,
//   ticketNumber,
//   requesterEmail,
//   requesterName,
// }: FeedbackEmailProps): Promise<void> => {
//   const token = signFeedbackToken({ ticketId, email: requesterEmail });

//   const yesUrl = `${BASE_URL}/feedback?t=${encodeURIComponent(token)}&v=1`;
//   const noUrl = `${BASE_URL}/feedback?t=${encodeURIComponent(token)}&v=0`;

//   const transporter = nodemailer.createTransport({
//     host: process.env.SMTP_HOST,
//     port: 587,
//     secure: false,
//     auth: {
//       user: process.env.SMTP_USERNAME!,
//       pass: process.env.SMTP_PASSWORD!,
//     },
//   });

//   const html =
//     (body === "Resolved" ? "" : body) +
//     `
//     <p>Hi ${requesterName || ""},</p>
//  <p>Your ticket <strong>#${ticketNumber}</strong> has been resolved. </p>
//  ${
//    body !== "Resolved"
//      ? `<p>The solution was generated and reviewed with the help of our AI assistant to speed up the process and give you a quicker response.</p>`
//      : ""
//  }
// <p>Please let us know whether the solution worked for you. Your feedback helps us improve our service.</p>
//  <p>
//       <a href="${yesUrl}" style="background:#16a34a;color:#fff;padding:10px 14px;border-radius:8px;text-decoration:none">
//         <span style="font-weight:700; font-size:16px;">✓</span> I’m satisfied
//       </a>
//       &nbsp;
//       <a href="${noUrl}" style="background:#ef4444;color:#fff;padding:10px 14px;border-radius:8px;text-decoration:none">
//      <span style="font-weight:700; font-size:16px;"> ✕ </span> Not satisfied
//       </a>
//     </p>
//     <p style="font-size:12px;color:#666">This is a one-click link to record your response.</p>
//   `;

//   await transporter.sendMail({
//     to: requesterEmail,
//     from: process.env.MAIL_FROM,
//     // cc: ["shreyansh.tripathi@ampleserv.com", "anil.kumar@ampleserv.com"],
//     subject: `Ticket #${ticketNumber} resolved — quick feedback`,
//     html,
//   });
// };
export const sendTicketCreatedEmail = async ({
  ticketId,
  requesterEmail,
  ticketNumber,
  requesterName,
  subject,
  description,
  companyId,
  originalMessageId,
  cc,
}: {
  ticketId: number;
  requesterEmail: string;
  ticketNumber: string;
  requesterName: string;
  subject: string;
  description?: string;
  companyId?: number | null;
  originalMessageId?: string;
  cc?: string[];
}): Promise<string | null> => {
  try {
    if (process.env.DISABLE_CUSTOMER_EMAILS === "true") {
      console.log(
        `🚫 Customer emails disabled (DISABLE_CUSTOMER_EMAILS=true); skipping auto-reply for #${ticketNumber}`,
      );
      return null;
    }

    if (!requesterEmail) return null;

    if (!isEmailAllowed(requesterEmail)) {
      console.log(
        `⏭️ Skipping auto-reply for #${ticketNumber}: ${requesterEmail} is not in ALLOWED_TICKET_EMAILS`,
      );
      return null;
    }

    const allowedCc = cc ? filterAllowedEmails(cc) : [];

    const [{ transporter, fromEmail, fromName, autoReplyMessage }, companySignature] =
      await Promise.all([
        getMailer(),
        getCompanySignature({ companyId, requesterEmail }),
      ]);

    const domain = fromEmail.includes("@")
      ? fromEmail.split("@")[1]
      : "dcctz.com";
    const confirmationMessageId = `<ticket-${ticketId}-created-${Date.now()}@${domain}>`;

    const customReplyBlock = autoReplyMessage
      ? `<p>${autoReplyMessage}</p>`
      : `<p>Your request has been received and a support ticket has been created.</p>`;

    const trimmedDescription = description?.trim() || "";
    const plainDescriptionText = trimmedDescription
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/gi, " ")
      .trim();
    const hasDescriptionContent =
      Boolean(plainDescriptionText) || /<(img|table|hr)\b/i.test(trimmedDescription);
    const formattedDescriptionHtml = hasDescriptionContent
      ? /<[a-z][\s\S]*>/i.test(trimmedDescription)
        ? trimmedDescription
        : trimmedDescription
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/\r?\n/g, "<br />")
      : "";

    const descriptionBlock = formattedDescriptionHtml
      ? `
        <div style="margin: 16px 0; padding: 12px 16px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 6px;">
          <p style="margin: 0 0 8px 0; font-size: 13px; font-weight: 600; color: #374151;">Description:</p>
          <div style="font-size: 14px; color: #374151; line-height: 1.5; word-break: break-word;">
            ${formattedDescriptionHtml}
          </div>
        </div>
      `
      : "";

    const companySignatureHtml = formatUserSignatureHtml(companySignature);

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; padding: 16px; color: #333; line-height: 1.5;">
        <h2 style="margin-top: 0; color: #1f2937;">Ticket Created Successfully</h2>
        <p>Hi ${requesterName || "Customer"},</p>
        ${customReplyBlock}
        <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 12px 16px; margin: 16px 0;">
          <p style="margin: 4px 0;"><b>Ticket Number:</b> #${ticketNumber}</p>
          <p style="margin: 4px 0;"><b>Subject:</b> ${subject}</p>
        </div>
        ${descriptionBlock}
        <p>Our team will review your request and respond shortly. Simply <strong>reply directly to this email</strong> to add comments or attachments to this ticket.</p>
        ${companySignatureHtml}
        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
        <small style="color: #6b7280;">Please keep the ticket reference [#${ticketNumber}] in the subject line when replying.</small>
      </div>
    `;

    const cleanSub = subject.replace(/^(Re:|RE:)\s*/i, "").trim();
    const threadedSubject = cleanSub.includes(`[#${ticketNumber}]`)
      ? `Re: ${cleanSub}`
      : `Re: ${cleanSub} [#${ticketNumber}]`;

    const headers: Record<string, string | string[]> = {
      "X-Ticket-ID": ticketNumber,
      "X-Ticket-DB-ID": ticketId.toString(),
      "Auto-Submitted": "auto-replied",
      Precedence: "auto_reply",
    };

    if (originalMessageId) {
      headers["In-Reply-To"] = originalMessageId;
      headers["References"] = originalMessageId;
      headers["X-Original-Message-ID"] = originalMessageId;
    }

    const info = await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      replyTo: fromEmail,
      to: requesterEmail.trim().toLowerCase(),
      ...(allowedCc.length > 0 ? { cc: allowedCc } : {}),
      subject: threadedSubject,
      html: htmlContent,
      messageId: confirmationMessageId,
      headers,
    });

    return info.messageId || confirmationMessageId;
  } catch (error) {
    console.error("❌ Error sending ticket created email:", error);
    return null;
  }
};
