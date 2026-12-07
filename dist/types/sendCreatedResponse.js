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
exports.sendTicketCreatedEmail = void 0;
exports.warmMailerCache = warmMailerCache;
const nodemailer_1 = __importDefault(require("nodemailer"));
const client_1 = require("@prisma/client");
const emailWhitelist_1 = require("../utils/emailWhitelist");
const userSignature_1 = require("../utils/userSignature");
const prisma = new client_1.PrismaClient();
let cachedTransporter = null;
let cachedTransportKey = null;
let cachedConfig = null;
let refreshPromise = null;
const CONFIG_TTL_MS = 5 * 60 * 1000;
function refreshMailerConfig() {
    return __awaiter(this, void 0, void 0, function* () {
        const dbConfig = yield prisma.email_configurations.findFirst({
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
        const host = (dbConfig === null || dbConfig === void 0 ? void 0 : dbConfig.smtp_server) || process.env.SMTP_HOST || process.env.MAIL_HOST || "";
        const configuredPort = dbConfig === null || dbConfig === void 0 ? void 0 : dbConfig.smtp_port;
        const envSmtpPort = process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : NaN;
        const isImapPort = configuredPort === 993 || configuredPort === 143;
        // Prefer direct TLS (465) on Gmail when DB stores IMAP port 993, saving STARTTLS roundtrips (~1s faster)
        const port = configuredPort && !isImapPort
            ? configuredPort
            : host.toLowerCase() === "smtp.gmail.com"
                ? 465
                : !isNaN(envSmtpPort) && envSmtpPort !== 993 && envSmtpPort !== 143
                    ? envSmtpPort
                    : 587;
        const user = (dbConfig === null || dbConfig === void 0 ? void 0 : dbConfig.username) || process.env.SMTP_USERNAME || "";
        const pass = (dbConfig === null || dbConfig === void 0 ? void 0 : dbConfig.password) || process.env.SMTP_PASSWORD || "";
        const fromEmail = (dbConfig === null || dbConfig === void 0 ? void 0 : dbConfig.from_email) || process.env.SMTP_FROM_EMAIL || user;
        const fromName = (dbConfig === null || dbConfig === void 0 ? void 0 : dbConfig.from_name) || "Doubleclick Consulting Limited";
        const transportKey = `${host}:${port}:${user}:${pass}`;
        if (!cachedTransporter || cachedTransportKey !== transportKey) {
            if (cachedTransporter) {
                try {
                    cachedTransporter.close();
                }
                catch (_a) { }
            }
            cachedTransporter = nodemailer_1.default.createTransport({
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
            autoReplyMessage: (dbConfig === null || dbConfig === void 0 ? void 0 : dbConfig.auto_reply_message) || null,
            fetchedAt: Date.now(),
        };
        return {
            transporter: cachedTransporter,
            fromEmail,
            fromName,
            autoReplyMessage: cachedConfig.autoReplyMessage,
        };
    });
}
function getMailer() {
    return __awaiter(this, void 0, void 0, function* () {
        const now = Date.now();
        if (cachedTransporter && cachedConfig) {
            // Return existing warm pooled transporter immediately; refresh config asynchronously if stale
            if (now - cachedConfig.fetchedAt >= CONFIG_TTL_MS && !refreshPromise) {
                refreshPromise = refreshMailerConfig()
                    .catch(() => { })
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
        return yield refreshMailerConfig();
    });
}
function warmMailerCache() {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            const { transporter } = yield getMailer();
            transporter.verify().catch((err) => {
                console.warn("⚠️ SMTP mailer pre-warm verify warning:", (err === null || err === void 0 ? void 0 : err.message) || err);
            });
        }
        catch (error) {
            console.warn("⚠️ Could not pre-warm SMTP mailer cache:", (error === null || error === void 0 ? void 0 : error.message) || error);
        }
    });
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
const sendTicketCreatedEmail = (_a) => __awaiter(void 0, [_a], void 0, function* ({ ticketId, requesterEmail, ticketNumber, requesterName, subject, description, companyId, originalMessageId, cc, }) {
    try {
        if (process.env.DISABLE_CUSTOMER_EMAILS === "true") {
            console.log(`🚫 Customer emails disabled (DISABLE_CUSTOMER_EMAILS=true); skipping auto-reply for #${ticketNumber}`);
            return null;
        }
        if (!requesterEmail)
            return null;
        if (!(0, emailWhitelist_1.isEmailAllowed)(requesterEmail)) {
            console.log(`⏭️ Skipping auto-reply for #${ticketNumber}: ${requesterEmail} is not in ALLOWED_TICKET_EMAILS`);
            return null;
        }
        const allowedCc = cc ? (0, emailWhitelist_1.filterAllowedEmails)(cc) : [];
        const [{ transporter, fromEmail, fromName, autoReplyMessage }, companySignature, companyFooter,] = yield Promise.all([
            getMailer(),
            (0, userSignature_1.getCompanySignature)({ companyId, requesterEmail }),
            (0, userSignature_1.getCompanyFooter)({ companyId, requesterEmail }),
        ]);
        const domain = fromEmail.includes("@")
            ? fromEmail.split("@")[1]
            : "dcctz.com";
        const confirmationMessageId = `<ticket-${ticketId}-created-${Date.now()}@${domain}>`;
        const customReplyBlock = autoReplyMessage
            ? `<p>${autoReplyMessage}</p>`
            : `<p>Your request has been received and a support ticket has been created.</p>`;
        const trimmedDescription = (description === null || description === void 0 ? void 0 : description.trim()) || "";
        const plainDescriptionText = trimmedDescription
            .replace(/<[^>]*>/g, "")
            .replace(/&nbsp;/gi, " ")
            .trim();
        const hasDescriptionContent = Boolean(plainDescriptionText) || /<(img|table|hr)\b/i.test(trimmedDescription);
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
        const companySignatureHtml = (0, userSignature_1.formatUserSignatureHtml)(companySignature);
        const companyFooterHtml = (0, userSignature_1.formatCompanyFooterHtml)(companyFooter);
        const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    body { margin:0; padding:0; background-color:#ffffff; width:100% !important; -webkit-text-size-adjust:100%; }
    img { max-width:100% !important; height:auto !important; }
    @media only screen and (max-width: 600px) {
      .zd-pad { padding: 14px 12px !important; }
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
              <span style="font-size:13px; color:#64748b; margin-left:6px;">· ${subject}</span>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 0; font-size:14px; line-height:1.65; color:#1e293b;">
              <p style="margin:0 0 12px 0;">Hi ${requesterName || "Customer"},</p>
              ${customReplyBlock}
              <p style="margin:12px 0;">Your request has been logged as <strong>Ticket #${ticketNumber}</strong>. Our team will review it and respond shortly.</p>
              ${descriptionBlock}
              <p style="margin:12px 0 0 0;">Simply <strong>reply directly to this email</strong> to add comments or attachments to this ticket.</p>
              ${companySignatureHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:14px 0 4px 0; border-top:1px solid #e2e8f0; font-size:12px; color:#64748b;">
              Please keep the ticket reference [#${ticketNumber}] in the subject line when replying.
              ${companyFooterHtml}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
        const cleanSub = subject.replace(/^(Re:|RE:)\s*/i, "").trim();
        const threadedSubject = cleanSub.includes(`[#${ticketNumber}]`)
            ? `Re: ${cleanSub}`
            : `Re: ${cleanSub} [#${ticketNumber}]`;
        const headers = {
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
        const info = yield transporter.sendMail(Object.assign(Object.assign({ from: `"${fromName}" <${fromEmail}>`, replyTo: fromEmail, to: requesterEmail.trim().toLowerCase() }, (allowedCc.length > 0 ? { cc: allowedCc } : {})), { subject: threadedSubject, html: htmlContent, messageId: confirmationMessageId, headers }));
        return info.messageId || confirmationMessageId;
    }
    catch (error) {
        console.error("❌ Error sending ticket created email:", error);
        return null;
    }
});
exports.sendTicketCreatedEmail = sendTicketCreatedEmail;
