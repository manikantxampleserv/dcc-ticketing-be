import nodemailer from "nodemailer";
import { PrismaClient } from "@prisma/client";
import { filterAllowedEmails, isEmailAllowed } from "../utils/emailWhitelist";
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

const prisma = new PrismaClient();

let cachedTransporter: nodemailer.Transporter | null = null;
let cachedTransportKey: string | null = null;
let cachedConfig: {
  fromEmail: string;
  fromName: string;
  replyTo: string;
  autoReplyMessage: string | null;
  fetchedAt: number;
} | null = null;
let refreshPromise: Promise<void> | null = null;

export function clearMailerCache(): void {
  cachedConfig = null;
}

const CONFIG_TTL_MS = 5 * 60 * 1000;

async function refreshMailerConfig(): Promise<{
  transporter: nodemailer.Transporter;
  fromEmail: string;
  fromName: string;
  replyTo: string;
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
  const envFromEmail = (process.env.SMTP_FROM_EMAIL || "").trim();
  const envReplyTo = (process.env.SMTP_REPLY_TO || "").trim();
  const fromEmail = envFromEmail || dbConfig?.from_email || user;
  const replyTo = envReplyTo || fromEmail;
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
    replyTo,
    autoReplyMessage: dbConfig?.auto_reply_message || null,
    fetchedAt: Date.now(),
  };

  return {
    transporter: cachedTransporter,
    fromEmail,
    fromName,
    replyTo,
    autoReplyMessage: cachedConfig.autoReplyMessage,
  };
}

export async function getMailer(): Promise<{
  transporter: nodemailer.Transporter;
  fromEmail: string;
  fromName: string;
  replyTo: string;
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
      replyTo: cachedConfig.replyTo,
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

    const [
      { transporter, fromEmail, fromName, replyTo, autoReplyMessage },
      companySignature,
      companyFooter,
    ] = await Promise.all([
      getMailer(),
      getCompanySignature({ companyId, requesterEmail }),
      getCompanyFooter({ companyId, requesterEmail }),
    ]);

    const domain = fromEmail.includes("@")
      ? fromEmail.split("@")[1]
      : "dcctz.com";
    const confirmationMessageId = `<ticket-${ticketId}-created-${Date.now()}@${domain}>`;

    const customReplyHtml = autoReplyMessage
      ? formatEmailFragmentHtml(autoReplyMessage)
      : "";
    const customReplyBlock = customReplyHtml
      ? `<div class="dcc-prose" style="margin:0 0 10px 0;">${customReplyHtml}</div>`
      : `<p style="margin:0 0 10px 0;">Your request has been received and a support ticket has been created.</p>`;

    const formattedDescriptionHtml = formatEmailFragmentHtml(description);
    const descriptionBlock = formattedDescriptionHtml
      ? `
        <div style="margin:14px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
          <div style="margin:0 0 6px 0; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:#64748b;">
            Request Summary
          </div>
          <div class="dcc-prose" style="font-size:13px; color:#334155; line-height:1.55; word-break:break-word;">
            ${formattedDescriptionHtml}
          </div>
        </div>`
      : "";

    const companySignatureHtml = formatUserSignatureHtml(companySignature);
    const companyFooterHtml = formatCompanyFooterHtml(companyFooter);

    const bodySectionsHtml = `
      <tr>
        <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
          <p style="margin:0 0 10px 0;">Hi ${escapeEmailHtml(requesterName || "Customer")},</p>
          ${customReplyBlock}
          <p style="margin:0 0 10px 0;">Your request has been logged as <strong>Ticket #${escapeEmailHtml(
            ticketNumber,
          )}</strong>. Our team will review it and respond shortly.</p>
          ${descriptionBlock}
          <p style="margin:0; color:#475569;">Simply <strong style="color:#1e293b;">reply directly to this email</strong> to add comments or attachments to this ticket.</p>
          ${companySignatureHtml}
        </td>
      </tr>`;

    const htmlContent = renderEmailDocument({
      title: `Ticket #${ticketNumber} - ${subject}`,
      emailType: "ticket-created-reply",
      accentColor: "#2563eb",
      ticketNumber,
      subject,
      headerBadge: {
        label: "RECEIVED",
        bg: "#dbeafe",
        color: "#1d4ed8",
        border: "#bfdbfe",
      },
      bodySectionsHtml,
      cardFooterHtml: `Please keep the ticket reference <strong style="color:#334155;">[#${escapeEmailHtml(
        ticketNumber,
      )}]</strong> in the subject line when replying.${companyFooterHtml}`,
    });

    const cleanSub = subject.replace(/^(Re:|RE:)\s*/i, "").trim();
    const threadedSubject = cleanSub.includes(`[#${ticketNumber}]`)
      ? `Re: ${cleanSub}`
      : `Re: ${cleanSub} [#${ticketNumber}]`;

    const headers: Record<string, string | string[]> = {
      "X-DCC-System-Email": "true",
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
      replyTo: replyTo || fromEmail,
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
