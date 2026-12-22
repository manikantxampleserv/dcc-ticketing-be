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
const nodemailer_1 = __importDefault(require("nodemailer"));
const emailWhitelist_1 = require("../utils/emailWhitelist");
const userSignature_1 = require("../utils/userSignature");
const emailTemplate_1 = require("../utils/emailTemplate");
const JWT_SECRET = process.env.JWT_SECRET;
const BASE_URL = process.env.PUBLIC_BASE_URL ||
    "https://ticketing-app-api.dcctz.com/api/v1";
function signFeedbackToken({ ticketId, email, }) {
    return jsonwebtoken_1.default.sign({ ticketId, email, purpose: "ticket_feedback" }, JWT_SECRET, {
        expiresIn: "1d",
    });
}
const sendSatisfactionEmail = (_a) => __awaiter(void 0, [_a], void 0, function* ({ body = "", ticketId, ticketNumber, requesterEmail, requesterName, companyId, }) {
    if (process.env.DISABLE_CUSTOMER_EMAILS === "true") {
        console.log(`🚫 Customer emails disabled (DISABLE_CUSTOMER_EMAILS=true); skipping satisfaction email for #${ticketNumber}`);
        return;
    }
    if (!requesterEmail || !(0, emailWhitelist_1.isEmailAllowed)(requesterEmail)) {
        console.log(`⏭️ Skipping satisfaction email for #${ticketNumber}: ${requesterEmail || "missing"} is not in ALLOWED_TICKET_EMAILS`);
        return;
    }
    const token = signFeedbackToken({ ticketId, email: requesterEmail });
    const yesUrl = `${BASE_URL}/feedback?t=${encodeURIComponent(token)}&v=1`;
    const noUrl = `${BASE_URL}/feedback?t=${encodeURIComponent(token)}&v=0`;
    const transporter = nodemailer_1.default.createTransport({
        host: process.env.SMTP_HOST,
        port: 587,
        secure: false,
        auth: {
            user: process.env.SMTP_USERNAME,
            pass: process.env.SMTP_PASSWORD,
        },
    });
    const [companySignature, companyFooter] = yield Promise.all([
        (0, userSignature_1.getCompanySignature)({ companyId, requesterEmail }),
        (0, userSignature_1.getCompanyFooter)({ companyId, requesterEmail }),
    ]);
    const companySignatureHtml = (0, userSignature_1.formatUserSignatureHtml)(companySignature);
    const companyFooterHtml = (0, userSignature_1.formatCompanyFooterHtml)(companyFooter);
    const formattedBody = body && body !== "Resolved" ? (0, emailTemplate_1.formatEmailFragmentHtml)(body) : "";
    const bodySectionsHtml = `
    <tr>
      <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
        ${formattedBody
        ? `<div class="dcc-prose" style="margin:0 0 14px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; font-size:13px; color:#334155;">${formattedBody}</div>`
        : ""}
        <p style="margin:0 0 10px 0;">Hi ${(0, emailTemplate_1.escapeEmailHtml)(requesterName || "Customer")},</p>
        <p style="margin:0 0 10px 0;">Your ticket <strong>#${(0, emailTemplate_1.escapeEmailHtml)(ticketNumber)}</strong> has been resolved.</p>
        ${body !== "Resolved"
        ? `<p style="margin:0 0 10px 0; color:#475569;">The solution was generated and reviewed with the help of our AI assistant to give you a quicker response.</p>`
        : ""}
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
    const html = (0, emailTemplate_1.renderEmailDocument)({
        title: `Ticket #${ticketNumber} Resolved - Feedback`,
        emailType: "ticket-satisfaction",
        accentColor: "#16a34a",
        ticketNumber,
        subject: "Quick Feedback on Your Resolved Ticket",
        headerBadge: (0, emailTemplate_1.getStatusBadgeStyle)("Resolved"),
        bodySectionsHtml,
        cardFooterHtml: `This is a one-click link to record your response.${companyFooterHtml}`,
    });
    const fromAddress = process.env.MAIL_FROM ||
        (process.env.SMTP_USERNAME
            ? `"Doubleclick Consulting Limited" <${process.env.SMTP_USERNAME}>`
            : undefined);
    yield transporter.sendMail({
        to: requesterName
            ? `"${requesterName.replace(/"/g, "")}" <${requesterEmail}>`
            : requesterEmail,
        from: fromAddress,
        // cc: ["shreyansh.tripathi@ampleserv.com", "anil.kumar@ampleserv.com"],
        subject: `Ticket #${ticketNumber} resolved — quick feedback`,
        html,
    });
});
exports.sendSatisfactionEmail = sendSatisfactionEmail;
