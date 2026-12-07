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
const JWT_SECRET = process.env.JWT_SECRET;
const BASE_URL = process.env.PUBLIC_BASE_URL ||
    "https://ticketing_app_api.dcctz.com/api/v1";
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
              ${body !== "Resolved"
        ? `<p style="margin:0 0 10px 0; color:#475569;">The solution was generated and reviewed with the help of our AI assistant to speed up the process and give you a quicker response.</p>`
        : ""}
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
