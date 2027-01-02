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
exports.sendSatisfactionEmail = void 0;
// mailer/sendSatisfactionEmail.ts
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const sendCreatedResponse_1 = require("./sendCreatedResponse");
const emailWhitelist_1 = require("../utils/emailWhitelist");
const supportEmail_1 = require("../utils/supportEmail");
const userSignature_1 = require("../utils/userSignature");
const emailTemplate_1 = require("../utils/emailTemplate");
const getJwtSecret = () => {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        throw new Error("JWT_SECRET is not configured for feedback email signing");
    }
    return secret;
};
const getBaseUrl = () => (process.env.PUBLIC_BASE_URL ||
    "https://ticketing-app-api.dcctz.com/api/v1")
    .trim()
    .replace(/\/+$/, "");
function signFeedbackToken({ ticketId, email, }) {
    return jsonwebtoken_1.default.sign({ ticketId, email, purpose: "ticket_feedback" }, getJwtSecret(), {
        expiresIn: "7d",
    });
}
const sendSatisfactionEmail = (_a) => __awaiter(void 0, [_a], void 0, function* ({ body = "", ticketId, ticketNumber, requesterEmail, requesterName, companyId, }) {
    if (process.env.DISABLE_CUSTOMER_EMAILS === "true") {
        console.log(`🚫 Customer emails disabled (DISABLE_CUSTOMER_EMAILS=true); skipping satisfaction email for #${ticketNumber}`);
        return;
    }
    const normalizedEmail = (requesterEmail || "").trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes("@")) {
        console.log(`⏭️ Skipping satisfaction email for #${ticketNumber}: missing or invalid requester email`);
        return;
    }
    if (!(0, emailWhitelist_1.isEmailAllowed)(normalizedEmail)) {
        console.log(`⏭️ Skipping satisfaction email for #${ticketNumber}: ${normalizedEmail} is not in ALLOWED_TICKET_EMAILS`);
        return;
    }
    const token = signFeedbackToken({ ticketId, email: normalizedEmail });
    const baseUrl = getBaseUrl();
    const yesUrl = `${baseUrl}/feedback?t=${encodeURIComponent(token)}&v=1`;
    const noUrl = `${baseUrl}/feedback?t=${encodeURIComponent(token)}&v=0`;
    const [{ transporter, fromEmail, fromName, replyTo }, companySignature, companyFooter] = yield Promise.all([
        (0, sendCreatedResponse_1.getMailer)(),
        (0, userSignature_1.getCompanySignature)({ companyId, requesterEmail: normalizedEmail }),
        (0, userSignature_1.getCompanyFooter)({ companyId, requesterEmail: normalizedEmail }),
    ]);
    const companySignatureHtml = (0, userSignature_1.formatUserSignatureHtml)(companySignature);
    const companyFooterHtml = (0, userSignature_1.formatCompanyFooterHtml)(companyFooter);
    const formattedBody = body && body !== "Resolved" ? (0, emailTemplate_1.formatEmailFragmentHtml)(body) : "";
    const bodySectionsHtml = `
    <tr>
      <td class="dcc-card-body" style="padding:0 0 12px 0; background-color:#ffffff; font-size:14px; line-height:1.5; color:#222222;">
        <p style="margin:0 0 6px 0;">Hi ${(0, emailTemplate_1.escapeEmailHtml)(requesterName || "Customer")},</p>
        <p style="margin:0 0 8px 0;">Your ticket <strong>#${(0, emailTemplate_1.escapeEmailHtml)(ticketNumber)}</strong> has been resolved.</p>
        ${formattedBody
        ? `<div class="dcc-prose" style="margin:0 0 10px 0; padding:8px 0; border-top:1px solid #e5e7eb; border-bottom:1px solid #e5e7eb; font-size:13px; color:#333333; line-height:1.45;">${formattedBody}</div>`
        : ""}
        ${body !== "Resolved"
        ? `<p style="margin:0 0 6px 0; font-size:13px; color:#555555;">This solution was generated and reviewed with the help of our AI assistant to provide a faster response.</p>`
        : ""}
        <p style="margin:0 0 10px 0;">Please let us know whether the solution worked for you:</p>
        <div style="margin:0 0 4px 0; font-size:13px;">
          <a href="${yesUrl}" style="display:inline-block; color:#222222; border:1px solid #d1d5db; padding:6px 12px; border-radius:4px; text-decoration:none; margin-right:8px;">&#10003; I&#39;m satisfied</a>
          <a href="${noUrl}" style="display:inline-block; color:#222222; border:1px solid #d1d5db; padding:6px 12px; border-radius:4px; text-decoration:none;">&#10005; Not satisfied</a>
        </div>
        ${companySignatureHtml}
      </td>
    </tr>`;
    const html = (0, supportEmail_1.sanitizeCustomerFacingEmailContent)((0, emailTemplate_1.renderEmailDocument)({
        title: `Ticket #${ticketNumber} Resolved - Feedback`,
        emailType: "ticket-satisfaction",
        bodySectionsHtml,
        cardFooterHtml: `This is a one-click link to record your response.${companyFooterHtml}`,
    }));
    const officialFromEmail = (0, supportEmail_1.getOfficialSupportEmail)({
        envFromEmail: fromEmail,
    });
    const officialReplyTo = (0, supportEmail_1.getOfficialReplyToEmail)({
        envReplyTo: replyTo,
        fromEmail: officialFromEmail,
    });
    const rawMailFrom = (process.env.MAIL_FROM || "").trim();
    const internalSet = (0, supportEmail_1.getInternalMailboxEmailSet)();
    const mailFromUsesInternal = Array.from(internalSet).some((addr) => rawMailFrom.toLowerCase().includes(addr));
    const fromAddress = rawMailFrom && !mailFromUsesInternal
        ? rawMailFrom
        : `"${fromName.replace(/"/g, "")}" <${officialFromEmail}>`;
    const domain = officialFromEmail && officialFromEmail.includes("@")
        ? officialFromEmail.split("@")[1]
        : "doubleclick.co.tz";
    const feedbackMessageId = `<ticket-${ticketId}-feedback-${Date.now()}@${domain}>`;
    yield transporter.sendMail({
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
});
exports.sendSatisfactionEmail = sendSatisfactionEmail;
