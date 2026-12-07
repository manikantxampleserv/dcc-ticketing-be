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
// Email service for sending comments
const client_1 = require("@prisma/client");
const nodemailer_1 = __importDefault(require("nodemailer"));
const emailWhitelist_1 = require("../utils/emailWhitelist");
const userSignature_1 = require("../utils/userSignature");
const prisma = new client_1.PrismaClient();
class EmailService {
    constructor(logInst = 1) {
        this.transporter = null;
        this.cachedConfig = null;
        this.configFetchedAt = 0;
        this.logInst = logInst;
    }
    // ✅ Singleton pattern with dynamic configuration
    static getInstance(logInst = 1) {
        if (!EmailService.instance) {
            EmailService.instance = new EmailService(logInst);
        }
        return EmailService.instance;
    }
    // ✅ Dynamic transporter initialization
    initializeTransporter() {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                const emailConfiguration = yield this.loadEmailConfiguration();
                // Determine if using Gmail service or custom SMTP
                const isGmailService = ((_a = emailConfiguration.smtp_server) === null || _a === void 0 ? void 0 : _a.includes("gmail.com")) ||
                    ((_b = emailConfiguration.username) === null || _b === void 0 ? void 0 : _b.includes("@gmail.com"));
                const configuredPort = emailConfiguration.smtp_port;
                const smtpPort = configuredPort && configuredPort !== 993 && configuredPort !== 143
                    ? configuredPort
                    : isGmailService
                        ? 465
                        : 587;
                if (isGmailService) {
                    // ✅ Gmail-specific configuration - use direct SSL 465 when available for faster handshake
                    this.transporter = nodemailer_1.default.createTransport({
                        host: emailConfiguration.smtp_server || process.env.MAIL_HOST || "smtp.gmail.com",
                        port: smtpPort,
                        secure: smtpPort === 465,
                        auth: {
                            user: emailConfiguration.username || process.env.SMTP_USERNAME,
                            pass: emailConfiguration.password || process.env.SMTP_PASSWORD,
                        },
                        pool: true,
                        maxConnections: 5,
                        maxMessages: Infinity,
                        rateDelta: 20000,
                        rateLimit: 10,
                        socketTimeout: 60000,
                        connectionTimeout: 15000,
                        greetingTimeout: 10000,
                        tls: {
                            rejectUnauthorized: false,
                            minVersion: "TLSv1.2",
                        },
                    });
                }
                else {
                    // ✅ Custom SMTP configuration - FIXED: createTransport
                    const isSecurePort = smtpPort === 465; // Port 465 is SSL from start
                    this.transporter = nodemailer_1.default.createTransport({
                        host: emailConfiguration.smtp_server || process.env.MAIL_HOST,
                        port: smtpPort,
                        secure: isSecurePort, // true for 465 (SSL), false for other ports
                        auth: {
                            user: emailConfiguration.username || process.env.SMTP_USERNAME,
                            pass: emailConfiguration.password || process.env.SMTP_PASSWORD,
                        },
                        tls: {
                            rejectUnauthorized: false,
                            minVersion: "TLSv1.2",
                        },
                        pool: true,
                        maxConnections: 5,
                        maxMessages: Infinity,
                        socketTimeout: 60000,
                        connectionTimeout: 15000,
                        greetingTimeout: 10000,
                    });
                }
                if (this.transporter) {
                    console.log(`✅ Email transporter initialized successfully for logInst: ${this.logInst} (port ${smtpPort})`);
                }
            }
            catch (error) {
                console.error(`❌ Failed to initialize email transporter for logInst ${this.logInst}:`, error);
                this.transporter = null;
                throw error;
            }
        });
    }
    // ✅ Load email configuration from database (cached with 5-min TTL)
    loadEmailConfiguration() {
        return __awaiter(this, void 0, void 0, function* () {
            const now = Date.now();
            if (this.cachedConfig &&
                now - this.configFetchedAt < EmailService.CONFIG_TTL_MS) {
                return this.cachedConfig;
            }
            try {
                const emailConfiguration = yield prisma.email_configurations.findFirst({
                    where: {
                        log_inst: this.logInst,
                        is_active: { not: false },
                    },
                });
                if (!emailConfiguration) {
                    throw new Error(`No active email configuration found for logInst: ${this.logInst}`);
                }
                this.cachedConfig = emailConfiguration;
                this.configFetchedAt = now;
                console.log(`📧 Loaded email config for logInst: ${this.logInst}`);
                // ✅ Return the configuration as-is from database
                return this.cachedConfig;
            }
            catch (error) {
                console.error(`❌ Error loading email configuration for logInst ${this.logInst}:`, error);
                throw error;
            }
        });
    }
    // ✅ Ensure transporter is ready before sending with proper null checks
    ensureTransporter() {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.transporter) {
                yield this.initializeTransporter();
            }
            if (!this.transporter) {
                throw new Error("Failed to initialize email transporter");
            }
        });
    }
    partitionTicketCCs(ccList = []) {
        var _a;
        const userEmails = [];
        const externalEmails = [];
        for (const cc of ccList) {
            const userEmail = (cc === null || cc === void 0 ? void 0 : cc.email) || ((_a = cc === null || cc === void 0 ? void 0 : cc.user_of_ticket_cc) === null || _a === void 0 ? void 0 : _a.email);
            const externalEmail = (cc === null || cc === void 0 ? void 0 : cc.other_emails) || (cc === null || cc === void 0 ? void 0 : cc.others_of_ticket_cc);
            if (userEmail)
                userEmails.push(userEmail);
            if (externalEmail)
                externalEmails.push(externalEmail);
        }
        return {
            userCcEmails: (0, emailWhitelist_1.normalizeUniqueEmails)(userEmails),
            externalCcEmails: (0, emailWhitelist_1.normalizeUniqueEmails)(externalEmails),
        };
    }
    sendCommentEmailToCustomer(ticket, comment, additionalEmails) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
            try {
                const isSeparatedEmail = typeof comment === "string";
                const isInternal = isSeparatedEmail
                    ? true
                    : (comment === null || comment === void 0 ? void 0 : comment.mailInternal) === true ||
                        (comment === null || comment === void 0 ? void 0 : comment.mailInternal) === "true" ||
                        ((comment === null || comment === void 0 ? void 0 : comment.mailInternal) === undefined && (comment === null || comment === void 0 ? void 0 : comment.is_internal) === true);
                const disableCustomerEmails = process.env.DISABLE_CUSTOMER_EMAILS === "true";
                const assignedEmail = (_a = ticket === null || ticket === void 0 ? void 0 : ticket.agents_user) === null || _a === void 0 ? void 0 : _a.email;
                const { userCcEmails, externalCcEmails } = this.partitionTicketCCs((ticket === null || ticket === void 0 ? void 0 : ticket.cc_of_ticket) || []);
                // Users (assigned agent, @mentioned/tagged users, and CC users) always receive email without whitelist restriction
                const userToEmails = (0, emailWhitelist_1.normalizeUniqueEmails)([
                    assignedEmail,
                    ...(additionalEmails || []),
                ]);
                // Customer emails and external CCs apply only on public updates and are bound by ALLOWED_TICKET_EMAILS
                const includeCustomerRecipients = !isInternal && !disableCustomerEmails;
                const allowedCustomerEmails = includeCustomerRecipients
                    ? (0, emailWhitelist_1.filterAllowedEmails)([ticket === null || ticket === void 0 ? void 0 : ticket.customer_email, (_b = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _b === void 0 ? void 0 : _b.email])
                    : [];
                const allowedExternalCcEmails = includeCustomerRecipients
                    ? (0, emailWhitelist_1.filterAllowedEmails)(externalCcEmails)
                    : [];
                let toEmails = (0, emailWhitelist_1.normalizeUniqueEmails)([
                    ...allowedCustomerEmails,
                    ...userToEmails,
                ]);
                let ccEmails = (0, emailWhitelist_1.normalizeUniqueEmails)([
                    ...userCcEmails,
                    ...allowedExternalCcEmails,
                ]).filter((email) => !toEmails.includes(email));
                if (toEmails.length === 0 && ccEmails.length > 0) {
                    toEmails = ccEmails;
                    ccEmails = [];
                }
                if (toEmails.length === 0) {
                    console.log(`⏭️ Skipping email for ticket #${ticket.ticket_number}: no eligible user or allowed customer recipients`);
                    return null;
                }
                yield this.ensureTransporter();
                if (!this.transporter) {
                    throw new Error("Email transporter not available");
                }
                const config = yield this.loadEmailConfiguration();
                const fromEmail = config.from_email || config.username || process.env.SMTP_USERNAME || "";
                const fromName = config.from_name || "Doubleclick Consulting Limited";
                const domain = fromEmail.includes("@")
                    ? fromEmail.split("@")[1]
                    : "dcctz.com";
                const cleanSub = (ticket.subject || "Support Ticket")
                    .replace(/^(Re:|RE:)\s*/i, "")
                    .trim();
                const subject = (additionalEmails === null || additionalEmails === void 0 ? void 0 : additionalEmails.length) && isSeparatedEmail
                    ? `${comment}`
                    : cleanSub.includes(`[#${ticket.ticket_number}]`)
                        ? `Re: ${cleanSub}`
                        : `Re: ${cleanSub} [#${ticket.ticket_number}]`;
                const agentName = (comment === null || comment === void 0 ? void 0 : comment.ticket_comment_users)
                    ? `${comment.ticket_comment_users.first_name || ""} ${comment.ticket_comment_users.last_name || ""}`.trim()
                    : (comment === null || comment === void 0 ? void 0 : comment.users)
                        ? `${comment.users.first_name || ""} ${comment.users.last_name || ""}`.trim()
                        : "Support Team";
                // Unique RFC 5322 Message-ID for THIS outgoing email
                const newMessageId = `<ticket-${ticket.id}-comment-${(comment === null || comment === void 0 ? void 0 : comment.id) || "sys"}-${Date.now()}@${domain}>`;
                const commentMsgIds = Array.isArray(ticket.ticket_comments)
                    ? ticket.ticket_comments
                        .map((c) => c === null || c === void 0 ? void 0 : c.email_message_id)
                        .filter((m) => Boolean(m))
                        .slice(-5)
                    : [];
                const referenceIds = Array.from(new Set([
                    ticket.original_email_message_id,
                    ticket.email_thread_id,
                    ...commentMsgIds,
                ].filter((m) => Boolean(m))));
                const parentMessageId = referenceIds[referenceIds.length - 1] || `<ticket-${ticket.id}@${domain}>`;
                const referencesHeader = referenceIds.length > 0
                    ? referenceIds.join(" ")
                    : parentMessageId;
                const getImageMimeType = (fileName) => {
                    const extension = fileName.toLowerCase().split(".").pop();
                    const mimeTypes = {
                        jpg: "image/jpeg",
                        jpeg: "image/jpeg",
                        png: "image/png",
                        gif: "image/gif",
                        webp: "image/webp",
                        svg: "image/svg+xml",
                    };
                    return mimeTypes[extension || "jpg"] || "image/jpeg";
                };
                const imageUrls = Array.isArray(comment === null || comment === void 0 ? void 0 : comment.imageUrls)
                    ? comment.imageUrls
                    : [];
                const imageHtml = imageUrls.length > 0
                    ? `
    <div style="margin:20px 0;">
      <h3 style="font-size:16px;margin-bottom:10px;">📎 Attachments :</h3>
      <table cellpadding="0" cellspacing="0" width="100%">
        ${imageUrls
                        .map((url) => `
            <tr>
              <td style="padding:6px 0;">
                <div style="display:flex;align-items:center;gap:10px;background:#f6f8fa;border:1px solid #e1e4e8;border-radius:6px;padding:8px 12px;max-width:420px;">
                  <span style="font-size:18px;">📎</span>
                  <a href="${url}" target="_blank" style="font-size:14px;color:#0366d6;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:320px;display:inline-block;">
                    ${url.split("/").pop()}
                  </a>
                </div>
              </td>
            </tr>`)
                        .join("")}
      </table>
    </div>`
                    : "";
                const senderUserId = Number(((_c = comment === null || comment === void 0 ? void 0 : comment.ticket_comment_users) === null || _c === void 0 ? void 0 : _c.id) ||
                    ((_d = comment === null || comment === void 0 ? void 0 : comment.users) === null || _d === void 0 ? void 0 : _d.id) ||
                    (comment === null || comment === void 0 ? void 0 : comment.user_id) ||
                    (comment === null || comment === void 0 ? void 0 : comment.senderUserId) ||
                    0);
                const shouldIncludeSignature = !isSeparatedEmail && (comment === null || comment === void 0 ? void 0 : comment.includeSignature) !== false;
                const userSignature = shouldIncludeSignature
                    ? ((_h = (_f = (_e = comment === null || comment === void 0 ? void 0 : comment.ticket_comment_users) === null || _e === void 0 ? void 0 : _e.signature) !== null && _f !== void 0 ? _f : (_g = comment === null || comment === void 0 ? void 0 : comment.users) === null || _g === void 0 ? void 0 : _g.signature) !== null && _h !== void 0 ? _h : (senderUserId ? yield (0, userSignature_1.getUserSignatureById)(senderUserId) : null))
                    : null;
                const signatureHtml = (0, userSignature_1.formatUserSignatureHtml)(userSignature);
                const customerToList = allowedCustomerEmails;
                const customerCcList = allowedExternalCcEmails;
                const customerEmailSet = new Set([...customerToList, ...customerCcList]);
                const internalToList = userToEmails.filter((e) => !customerEmailSet.has(e));
                const internalCcList = userCcEmails.filter((e) => !customerEmailSet.has(e) && !internalToList.includes(e));
                const hasCustomerRecipients = customerToList.length > 0 || customerCcList.length > 0;
                const hasInternalRecipients = internalToList.length > 0 || internalCcList.length > 0;
                // Download attachments and build clean HTML variants in parallel
                const companyFooter = hasCustomerRecipients
                    ? yield (0, userSignature_1.getCompanyFooter)({
                        companyId: (_j = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _j === void 0 ? void 0 : _j.company_id,
                        requesterEmail: (ticket === null || ticket === void 0 ? void 0 : ticket.customer_email) || ((_k = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _k === void 0 ? void 0 : _k.email),
                    })
                    : null;
                const companyFooterHtml = (0, userSignature_1.formatCompanyFooterHtml)(companyFooter);
                const [downloadedAttachments, customerHtml, internalHtml] = yield Promise.all([
                    Promise.all(imageUrls.map((imageUrl, i) => __awaiter(this, void 0, void 0, function* () {
                        try {
                            const response = yield fetch(imageUrl);
                            if (!response.ok)
                                return null;
                            const buffer = Buffer.from(yield response.arrayBuffer());
                            const fileName = imageUrl.split("/").pop() || `ticket_${ticket.id}_${i + 1}.jpg`;
                            return {
                                filename: fileName,
                                content: buffer,
                                contentType: getImageMimeType(fileName),
                                disposition: "attachment",
                            };
                        }
                        catch (err) {
                            console.error("❌ Image download failed:", imageUrl, err);
                            return null;
                        }
                    }))),
                    hasCustomerRecipients
                        ? this.ticketCommentConversation(ticket, agentName, comment, imageHtml, signatureHtml, false, companyFooterHtml)
                        : Promise.resolve(""),
                    hasInternalRecipients || isInternal
                        ? this.ticketCommentConversation(ticket, agentName, comment, imageHtml, signatureHtml, true)
                        : Promise.resolve(""),
                ]);
                const emailAttachments = downloadedAttachments.filter(Boolean);
                const buildHeaders = (msgId) => ({
                    References: referencesHeader,
                    "In-Reply-To": parentMessageId,
                    "Thread-Topic": ticket.subject || cleanSub,
                    "Thread-Index": this.generateThreadIndex(ticket.id),
                    "X-Ticket-ID": ticket.ticket_number,
                    "X-Original-Message-ID": ticket.original_email_message_id || ticket.email_thread_id || msgId,
                });
                const sendTasks = [];
                if (hasCustomerRecipients) {
                    const custTo = customerToList.length > 0 ? customerToList : customerCcList;
                    const custCc = customerToList.length > 0 ? customerCcList : [];
                    const customerMailOptions = Object.assign(Object.assign({ from: `"${fromName}" <${fromEmail}>`, replyTo: fromEmail, to: custTo }, (custCc.length > 0 ? { cc: custCc } : {})), { subject, html: customerHtml, messageId: newMessageId, headers: buildHeaders(newMessageId) });
                    if (emailAttachments.length > 0) {
                        customerMailOptions.attachments = emailAttachments;
                    }
                    sendTasks.push(this.transporter.sendMail(customerMailOptions));
                }
                if (hasInternalRecipients) {
                    const intTo = internalToList.length > 0 ? internalToList : internalCcList;
                    const intCc = internalToList.length > 0 ? internalCcList : [];
                    const internalMessageId = hasCustomerRecipients
                        ? `<ticket-${ticket.id}-internal-${(comment === null || comment === void 0 ? void 0 : comment.id) || "sys"}-${Date.now()}@${domain}>`
                        : newMessageId;
                    const internalMailOptions = Object.assign(Object.assign({ from: `"${fromName}" <${fromEmail}>`, replyTo: fromEmail, to: intTo }, (intCc.length > 0 ? { cc: intCc } : {})), { subject, html: internalHtml, messageId: internalMessageId, headers: buildHeaders(internalMessageId) });
                    if (emailAttachments.length > 0) {
                        internalMailOptions.attachments = emailAttachments;
                    }
                    sendTasks.push(this.transporter.sendMail(internalMailOptions));
                }
                if (sendTasks.length === 0) {
                    const fallbackMailOptions = Object.assign(Object.assign({ from: `"${fromName}" <${fromEmail}>`, replyTo: fromEmail, to: toEmails }, (ccEmails.length > 0 ? { cc: ccEmails } : {})), { subject, html: internalHtml || customerHtml, messageId: newMessageId, headers: buildHeaders(newMessageId) });
                    if (emailAttachments.length > 0) {
                        fallbackMailOptions.attachments = emailAttachments;
                    }
                    sendTasks.push(this.transporter.sendMail(fallbackMailOptions));
                }
                yield Promise.all(sendTasks);
                if ((comment === null || comment === void 0 ? void 0 : comment.id) && !isSeparatedEmail) {
                    yield prisma.ticket_comments.update({
                        where: { id: comment.id },
                        data: { email_message_id: newMessageId },
                    });
                }
                console.log(`✅ Email sent to ${toEmails.join(", ")} for ticket #${ticket.ticket_number}`);
                return newMessageId;
            }
            catch (error) {
                console.error("❌ Error sending email:", error);
                return null;
            }
        });
    }
    // ✅ Helper method for thread indexing
    generateThreadIndex(ticketId) {
        const timestamp = Math.floor(Date.now() / 1000).toString(16);
        return `${ticketId}-${timestamp}`;
    }
    formatDate(dateStr) {
        return new Date(dateStr).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
        });
    }
    getBorderColors(isCustomer, sourceIsEmail) {
        const border = isCustomer ? "#56be5bff" : "#5299d7ff";
        const bg = isCustomer ? "#f4fbf5ff" : "#f8fcffff";
        const threadBorder = sourceIsEmail ? "#28a745" : "#3697feff";
        return { border, bg, threadBorder };
    }
    getStatusBadgeBg(status) {
        switch ((status || "").toLowerCase()) {
            case "open":
                return "#16a34a";
            case "in progress":
                return "#2563eb";
            case "resolved":
                return "#0d9488";
            case "closed":
                return "#475569";
            case "merged":
                return "#7c3aed";
            default:
                return "#d97706";
        }
    }
    getInitials(name) {
        const parts = (name || "S").trim().split(/\s+/).filter(Boolean);
        if (parts.length === 0)
            return "S";
        if (parts.length === 1)
            return parts[0].slice(0, 2).toUpperCase();
        return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    ticketCommentConversation(ticket_1, agentName_1, comment_1, imageHtml_1) {
        return __awaiter(this, arguments, void 0, function* (ticket, agentName, comment, imageHtml, signatureHtml = "", showStatus = false, companyFooterHtml = "") {
            try {
                const isSeparatedEmail = typeof comment === "string";
                const isInternalNote = isSeparatedEmail
                    ? true
                    : (comment === null || comment === void 0 ? void 0 : comment.mailInternal) === true ||
                        (comment === null || comment === void 0 ? void 0 : comment.mailInternal) === "true" ||
                        (comment === null || comment === void 0 ? void 0 : comment.is_internal) === true;
                const previousComments = isSeparatedEmail
                    ? null
                    : yield prisma.ticket_comments.findMany({
                        where: {
                            ticket_id: ticket.id,
                            is_internal: false,
                            id: { not: comment === null || comment === void 0 ? void 0 : comment.id },
                        },
                        include: {
                            ticket_comment_users: {
                                select: {
                                    first_name: true,
                                    last_name: true,
                                    avatar: true,
                                },
                            },
                            ticket_comment_customers: {
                                select: {
                                    first_name: true,
                                    last_name: true,
                                },
                            },
                        },
                        orderBy: {
                            created_at: "desc",
                        },
                        take: 20,
                    });
                const statusText = (ticket.status || "Open").toUpperCase();
                const statusBadgeHtml = showStatus
                    ? `<span style="display:inline-block; background-color:${this.getStatusBadgeBg(ticket.status)}; color:#ffffff; white-space:nowrap; padding:3px 10px; border-radius:999px; font-size:11px; font-weight:700; letter-spacing:0.4px;">${statusText}</span>`
                    : "";
                const commentBodyHtml = isSeparatedEmail
                    ? comment
                    : ((comment === null || comment === void 0 ? void 0 : comment.comment_text) || "").replace(/\n/g, "<br>");
                const currentDate = this.formatDate((comment === null || comment === void 0 ? void 0 : comment.created_at) || new Date().toISOString());
                const avatarBg = isInternalNote ? "#d97706" : "#2563eb";
                const cardAccent = isInternalNote ? "#d97706" : "#2563eb";
                const noteBg = isInternalNote ? "#fffbeb" : "#ffffff";
                const rolePill = isInternalNote
                    ? `<span style="display:inline-block; background-color:#fef3c7; color:#b45309; border:1px solid #fde68a; padding:1px 7px; border-radius:999px; font-size:10px; font-weight:700; margin-left:6px; vertical-align:middle;">INTERNAL NOTE</span>`
                    : `<span style="display:inline-block; background-color:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; padding:1px 7px; border-radius:999px; font-size:10px; font-weight:600; margin-left:6px; vertical-align:middle;">Support</span>`;
                const requesterDisplay = ticket.customer_name ||
                    (ticket.customers
                        ? `${ticket.customers.first_name || ""} ${ticket.customers.last_name || ""}`.trim()
                        : "") ||
                    ticket.customer_email ||
                    "Requester";
                const requesterDate = ticket.created_at
                    ? this.formatDate(ticket.created_at)
                    : "";
                let nestedThreadHtml = "";
                if (previousComments && previousComments.length > 0) {
                    nestedThreadHtml += previousComments
                        .map((pc) => {
                        var _a;
                        const isCustomer = !!pc.ticket_comment_customers;
                        const author = pc.ticket_comment_customers
                            ? `${pc.ticket_comment_customers.first_name || ""} ${pc.ticket_comment_customers.last_name || ""}`.trim()
                            : pc.ticket_comment_users
                                ? `${pc.ticket_comment_users.first_name || ""} ${pc.ticket_comment_users.last_name || ""}`.trim()
                                : "Support Team";
                        const authorLabel = author || "Support Team";
                        const date = this.formatDate(pc.created_at);
                        const itemAvatarBg = isCustomer ? "#16a34a" : "#2563eb";
                        const threadLineColor = isCustomer ? "#bbf7d0" : "#cbd5e1";
                        const roleTag = isCustomer
                            ? `<span style="display:inline-block; background-color:#f0fdf4; color:#15803d; padding:1px 6px; border-radius:999px; font-size:10px; font-weight:600; margin-left:6px;">Customer</span>`
                            : `<span style="display:inline-block; background-color:#f1f5f9; color:#475569; padding:1px 6px; border-radius:999px; font-size:10px; font-weight:600; margin-left:6px;">Agent</span>`;
                        let attHtml = "";
                        if (pc.attachment_urls) {
                            try {
                                const urls = JSON.parse(pc.attachment_urls || "[]");
                                if (Array.isArray(urls) && urls.length > 0) {
                                    attHtml = urls
                                        .map((url) => `
                        <div style="margin-top:6px;">
                          <a href="${url}" target="_blank" style="font-size:12px; color:#2563eb; text-decoration:none;">
                            📎 ${url.split("/").pop()}
                          </a>
                        </div>`)
                                        .join("");
                                }
                            }
                            catch (_b) {
                                attHtml = "";
                            }
                        }
                        return `
              <tr>
                <td style="padding:12px 0 12px 14px; border-left:2px solid ${threadLineColor}; border-bottom:1px solid #f1f5f9;">
                  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                    <tr>
                      <td width="30" valign="top" style="padding-right:10px;">
                        <div style="width:28px; height:28px; border-radius:999px; background-color:${itemAvatarBg}; color:#ffffff; font-size:11px; font-weight:700; line-height:28px; text-align:center;">
                          ${this.getInitials(authorLabel)}
                        </div>
                      </td>
                      <td valign="middle">
                        <div style="font-size:13px; font-weight:600; color:#0f172a; line-height:1.3;">
                          ${authorLabel}${roleTag}
                        </div>
                        <div style="font-size:11px; color:#64748b; margin-top:1px;">
                          ${date}
                        </div>
                      </td>
                    </tr>
                  </table>
                  <div class="zd-indent-sm" style="padding:8px 0 0 38px; font-size:13px; color:#334155; line-height:1.6; word-break:break-word;">
                    ${(_a = pc.comment_text) !== null && _a !== void 0 ? _a : ""}
                    ${attHtml}
                  </div>
                </td>
              </tr>`;
                    })
                        .join("");
                }
                const originalRequestHtml = ticket.description
                    ? `
          <tr>
            <td style="padding:14px 0 6px 14px; border-left:2px solid #e2e8f0;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                <tr>
                  <td width="30" valign="top" style="padding-right:10px;">
                    <div style="width:28px; height:28px; border-radius:999px; background-color:#475569; color:#ffffff; font-size:11px; font-weight:700; line-height:28px; text-align:center;">
                      ${this.getInitials(requesterDisplay)}
                    </div>
                  </td>
                  <td valign="middle">
                    <div style="font-size:13px; font-weight:600; color:#0f172a; line-height:1.3;">
                      ${requesterDisplay}
                      <span style="display:inline-block; background-color:#f1f5f9; color:#475569; padding:1px 6px; border-radius:999px; font-size:10px; font-weight:600; margin-left:6px;">Original Request</span>
                    </div>
                    ${requesterDate
                        ? `<div style="font-size:11px; color:#64748b; margin-top:1px;">${requesterDate}</div>`
                        : ""}
                  </td>
                </tr>
              </table>
              <div class="zd-indent-sm" style="padding:8px 0 0 38px; font-size:13px; color:#334155; line-height:1.6; word-break:break-word;">
                ${ticket.description}
              </div>
            </td>
          </tr>`
                    : "";
                return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    body { margin:0; padding:0; background-color:#ffffff; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
    img { max-width:100% !important; height:auto !important; }
    table { border-collapse:collapse; }
    @media only screen and (max-width: 600px) {
      .zd-outer-pad { padding: 12px 10px !important; }
      .zd-indent { padding-left: 0 !important; }
      .zd-indent-sm { padding-left: 0 !important; }
      .zd-stack { display:block !important; width:100% !important; text-align:left !important; margin-top:6px !important; }
    }
  </style>
</head>
<body style="margin:0; padding:0; background-color:#ffffff; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif; color:#1e293b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; background-color:#ffffff;">
    <tr>
      <td class="zd-outer-pad" style="padding:16px 24px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
          <!-- Subtle Zendesk-style Ticket Context Bar -->
          <tr>
            <td style="padding:0 0 12px 0; border-bottom:1px solid #e2e8f0;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <span style="font-size:13px; font-weight:700; color:#0f172a;">Ticket #${ticket.ticket_number}</span>
                    <span style="font-size:13px; color:#64748b; margin-left:6px;">· ${ticket.subject || "Support Ticket"}</span>
                  </td>
                  ${statusBadgeHtml
                    ? `<td class="zd-stack" style="text-align:right; vertical-align:middle;">${statusBadgeHtml}</td>`
                    : ""}
                </tr>
              </table>
            </td>
          </tr>

          <!-- Latest Reply / Internal Note -->
          <tr>
            <td style="padding:18px 0; background-color:${noteBg}; border-bottom:1px solid #e2e8f0; ${isInternalNote ? `border-left:3px solid ${cardAccent}; padding-left:14px;` : ""}">
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td width="44" valign="top" style="padding-right:12px;">
                    <div style="width:36px; height:36px; border-radius:999px; background-color:${avatarBg}; color:#ffffff; font-size:13px; font-weight:700; line-height:36px; text-align:center;">
                      ${this.getInitials(agentName)}
                    </div>
                  </td>
                  <td valign="middle">
                    <div style="font-size:14px; font-weight:700; color:#0f172a; line-height:1.3;">
                      ${agentName}${rolePill}
                    </div>
                    <div style="font-size:12px; color:#64748b; margin-top:2px;">
                      ${currentDate}
                    </div>
                  </td>
                </tr>
              </table>

              <div class="zd-indent" style="padding:12px 0 0 48px; font-size:14px; line-height:1.65; color:#1e293b; word-break:break-word;">
                ${commentBodyHtml}
                ${imageHtml || ""}
                ${signatureHtml || ""}
              </div>
            </td>
          </tr>

          <!-- Nested Conversation History (Zendesk Thread) -->
          ${nestedThreadHtml || originalRequestHtml
                    ? `
                <tr>
                  <td style="padding:16px 0 6px 0;">
                    <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.6px; color:#94a3b8; margin-bottom:10px;">
                      Ticket Thread
                    </div>
                    <table width="100%" cellpadding="0" cellspacing="0" border="0">
                      ${nestedThreadHtml}
                      ${originalRequestHtml}
                    </table>
                  </td>
                </tr>`
                    : ""}

          <!-- Zendesk-style Footer -->
          ${!isInternalNote
                    ? `
                <tr>
                  <td style="padding:16px 0 4px 0; border-top:1px solid #e2e8f0; font-size:12px; color:#64748b; line-height:1.5;">
                    Simply <strong>reply directly to this email</strong> to add comments or attachments to Ticket #${ticket.ticket_number}.
                    ${companyFooterHtml || ""}
                  </td>
                </tr>`
                    : ""}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
            }
            catch (error) {
                console.error("Error generating ticket conversation HTML:", error);
                return `<div style="color:#d32f2f; padding:20px;">Unable to load conversation history.</div>`;
            }
        });
    }
    sendTicketCreationEmailToCustomer(ticket, customerEmail) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const disableCustomerEmails = process.env.DISABLE_CUSTOMER_EMAILS === "true";
                const { userCcEmails, externalCcEmails } = this.partitionTicketCCs((ticket === null || ticket === void 0 ? void 0 : ticket.cc_of_ticket) || []);
                const userRecipients = (0, emailWhitelist_1.normalizeUniqueEmails)([(_a = ticket === null || ticket === void 0 ? void 0 : ticket.agents_user) === null || _a === void 0 ? void 0 : _a.email]);
                const allowedCustomerRecipients = disableCustomerEmails
                    ? []
                    : (0, emailWhitelist_1.filterAllowedEmails)([customerEmail]);
                const allowedExternalCcRecipients = disableCustomerEmails
                    ? []
                    : (0, emailWhitelist_1.filterAllowedEmails)(externalCcEmails);
                let allowedTo = (0, emailWhitelist_1.normalizeUniqueEmails)([
                    ...userRecipients,
                    ...allowedCustomerRecipients,
                ]);
                let allowedCc = (0, emailWhitelist_1.normalizeUniqueEmails)([
                    ...userCcEmails,
                    ...allowedExternalCcRecipients,
                ]).filter((email) => !allowedTo.includes(email));
                if (allowedTo.length === 0 && allowedCc.length > 0) {
                    allowedTo = allowedCc;
                    allowedCc = [];
                }
                if (allowedTo.length === 0) {
                    console.log(`⏭️ Skipping ticket creation email for #${ticket === null || ticket === void 0 ? void 0 : ticket.ticket_number}: no eligible user or allowed customer recipients`);
                    return null;
                }
                // ✅ Ensure transporter is initialized
                yield this.ensureTransporter();
                // ✅ Transporter is guaranteed to be non-null here due to ensureTransporter
                if (!this.transporter) {
                    throw new Error("Email transporter not available");
                }
                const subject = `Ticket Created: ${ticket.subject} [#${ticket.ticket_number}]`;
                // Generate unique message ID for this outgoing email
                const newMessageId = `<ticket-${ticket.id}-created-${Date.now()}@gmail.com>`;
                // For new tickets, this will be the thread starter
                const threadId = ticket.email_thread_id || newMessageId;
                const htmlContent = yield this.ticketCreationEmailTemplate(ticket);
                const mailOptions = {
                    from: `"Support Team" <${process.env.SMTP_USERNAME}>`,
                    to: allowedTo,
                    subject,
                    html: htmlContent,
                    messageId: newMessageId,
                    headers: {
                        "Thread-Topic": ticket.subject,
                        "Thread-Index": this.generateThreadIndex(ticket.id),
                        "X-Ticket-ID": ticket.ticket_number,
                        "X-Original-Message-ID": newMessageId,
                    },
                };
                // If ticket has CC users in ALLOWED_TICKET_EMAILS, include them
                if (allowedCc.length > 0) {
                    mailOptions.cc = allowedCc;
                }
                yield this.transporter.sendMail(mailOptions);
                console.log(`✅ Ticket creation email sent to ${customerEmail} for ticket #${ticket.ticket_number}`);
                return {
                    messageId: newMessageId,
                    threadId: threadId,
                };
            }
            catch (error) {
                console.error("❌ Error sending ticket creation email:", error);
                return null;
            }
        });
    }
    // Email template for ticket creation
    ticketCreationEmailTemplate(ticket) {
        return __awaiter(this, void 0, void 0, function* () {
            const ticketDate = new Date(ticket.created_at).toLocaleDateString("en-US", {
                year: "numeric",
                month: "long",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                hour12: true,
            });
            // Status color mapping
            const statusColors = {
                open: "#0066CC",
                pending: "#FF8C00",
                resolved: "#28A745",
                closed: "#6C757D",
            };
            const statusColor = statusColors[ticket.status.toLowerCase()] || "#0066CC";
            return `
<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="x-apple-disable-message-reformatting">
  <title>Support Ticket Created - #${ticket.ticket_number}</title>
  
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->

  <style>
    /* Reset styles for email clients */
    * { box-sizing: border-box; }
    body, table, td, p, a, li, blockquote { 
      -webkit-text-size-adjust: 100%; 
      -ms-text-size-adjust: 100%; 
    }
    table, td { 
      mso-table-lspace: 0pt; 
      mso-table-rspace: 0pt; 
    }
    img { 
      -ms-interpolation-mode: bicubic; 
      border: 0; 
      display: block; 
    }
    .main-container{
    }

    /* Responsive media queries */
    @media screen and (max-width: 600px) {
      /* Container adjustments */
      .email-container {
        width: 100% !important;
        max-width: 100% !important;
        margin: auto !important;
      }
      .main-container{
        padding: auto !important;
      }
      /* Padding adjustments for mobile */
      .mobile-padding {
        padding: 20px !important;
      }
      
      .mobile-padding-small {
        padding: 15px !important;
      }

      
      /* Text adjustments */
      .mobile-text-center {
        text-align: center !important;
      }
      
      .mobile-font-large {
        font-size: 24px !important;
        line-height: 30px !important;
      }
      
      .mobile-font-medium {
        font-size: 18px !important;
        line-height: 24px !important;
      }
      
      .mobile-font-small {
        font-size: 14px !important;
        line-height: 20px !important;
      }
      
      .mobile-font-tiny {
        font-size: 12px !important;
        line-height: 16px !important;
      }
      
      /* Table adjustments */
      .mobile-stack {
        display: block !important;
        width: 100% !important;
        text-align: center !important;
      }
      
      .mobile-stack td {
        display: block !important;
        width: 100% !important;
        text-align: center !important;
        padding-bottom: 10px !important;
      }
      
      /* Hide desktop-only elements */
      .mobile-hide {
        display: none !important;
      }
      
      /* Full width on mobile */
      .mobile-full-width {
        width: 100% !important;
        max-width: 100% !important;
      }
      
      /* Spacing adjustments */
      .mobile-spacing {
        margin-bottom: 15px !important;
      }
    }

    /* Dark mode support */
    @media (prefers-color-scheme: dark) {
      .dark-bg { background-color: #1a1a1a !important; }
      .dark-text { color: #ffffff !important; }
      .dark-border { border-color: #333333 !important; }
    }
  </style>
</head>

<body style="margin: 0; padding: 0; background-color: #F5F5F5; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
  
  <!-- Outer table for full width background -->
  <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="background-color: #F5F5F5;">
    <tr>
      <td align="center" class="main-container" style="padding: 16px 12px;">
        
        <!-- Main email container (full-width responsive) -->
        <div class="email-container" style="width: 100%; margin: 0; border: 1px solid #e2e8f0; background-color: #FFFFFF; border-radius: 8px; overflow: hidden;">
          
          <!-- Header Section -->
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
            <tr>
              <td style="background-color: #1e3a8a; padding: 24px 28px; text-align: left;" class="mobile-padding">
                <h1 class="mobile-font-large" style="color: #FFFFFF; margin: 0; font-size: 22px; font-weight: 600; letter-spacing: -0.3px;">
                  Support Ticket Confirmation
                </h1>
                <p class="mobile-font-small" style="color: #dbeafe; margin: 6px 0 0 0; font-size: 13px;">
                  Your request has been received by our support team
                </p>
              </td>
            </tr>
          </table>

          <!-- Ticket Summary Card -->
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
            <tr>
              <td style="padding: 30px; border-bottom: 1px solid #E5E5E5;" class="mobile-padding">
                <div style="background-color: #F8F9FA; border-radius: 6px; padding: 20px; border-left: 4px solid ${statusColor};" class="mobile-padding-small">
                  
                  <!-- Ticket ID and Status Row - Responsive Table -->
                  <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" class="mobile-stack">
                    <tr>
                      <td style="padding-bottom: 12px; vertical-align: top;" class="mobile-spacing">
                        <span class="mobile-font-tiny" style="color: #666666; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 600; display: block;">Ticket ID</span>
                        <div class="mobile-font-medium" style="color: #1A1A1A; font-size: 20px; font-weight: 700; margin-top: 4px;">#${ticket.ticket_number}</div>
                      </td>
                      <td style="text-align: right; padding-bottom: 12px; vertical-align: top;" class="mobile-text-center">
                        <span style="display: inline-block; background-color: ${statusColor}; color: #FFFFFF; padding: 6px 14px; border-radius: 4px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; white-space: nowrap;">
                          ${ticket.status}
                        </span>
                      </td>
                    </tr>
                  </table>
                  
                  <!-- Subject and Date Section -->
                  <div style="margin-top: 16px; padding-top: 16px; border-top: 1px solid #E5E5E5;">
                    <div class="mobile-font-small" style="color: #1A1A1A; font-size: 16px; font-weight: 600; margin-bottom: 8px; word-wrap: break-word; line-height: 1.4;">
                      ${ticket.subject}
                    </div>
                    <div class="mobile-font-tiny" style="color: #666666; font-size: 13px;">
                      Created on ${ticketDate}
                    </div>
                  </div>
                </div>
              </td>
            </tr>
          </table>

          <!-- Ticket Description Section -->
         ${ticket.description &&
                ` <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
            <tr>
              <td style="padding: 30px;" class="mobile-padding">
                <h2 class="mobile-font-small" style="color: #1A1A1A; font-size: 16px; font-weight: 600; margin: 0 0 16px 0; text-transform: uppercase; letter-spacing: 0.5px;">
                  Request Details
                </h2>
                <div style="background-color: #FAFAFA; border: 1px solid #E5E5E5; border-radius: 6px; padding: 20px;" class="mobile-padding-small">
                  <div class="mobile-font-small" style="color: #333333; font-size: 14px; line-height: 1.7; white-space: pre-wrap; word-wrap: break-word;">
                    ${ticket.description.replace(/\n/g, "<br>")}
                  </div>
                </div>
              </td>
            </tr>
          </table>`}

          <!-- Response Instructions Section -->
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
            <tr>
              <td style="padding: 0 30px 30px 30px;" class="mobile-padding">
                <div style="background-color: #FFF9E6; border-radius: 6px; padding: 20px; border-left: 4px solid #FF8C00;" class="mobile-padding-small">
                  <h3 class="mobile-font-small" style="color: #CC6F00; font-size: 15px; font-weight: 600; margin: 0 0 12px 0;">
                    Need to Add More Information?
                  </h3>
                  <p class="mobile-font-small" style="color: #333333; font-size: 14px; line-height: 1.6; margin: 0; word-wrap: break-word;">
                    Simply reply to this email with additional details. Please keep the ticket number <strong>#${ticket.ticket_number}</strong> in the subject line to ensure your message is properly tracked.
                  </p>
                </div>
              </td>
            </tr>
          </table>

          <!-- Footer Section -->
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
            <tr>
              <td style="background-color: #F8F9FA; padding: 30px; text-align: center; border-top: 1px solid #E5E5E5;" class="mobile-padding">
                <p class="mobile-font-small" style="color: #666666; font-size: 13px; line-height: 1.6; margin: 0 0 8px 0;">
                  If you have any questions, please don't hesitate to contact us.
                </p>
                <p class="mobile-font-tiny" style="color: #999999; font-size: 12px; margin: 0; line-height: 1.4;">
                  © ${new Date().getFullYear()} DoubleClick Support Team. All rights reserved.
                </p>
              </td>
            </tr>
          </table>

        </div>
        
        <!-- Mobile disclaimer -->
        <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="max-width: 600px; width: 100%; margin-top: 20px;" class="mobile-full-width">
          <tr>
            <td align="center" style="padding: 0 20px;">
              <p class="mobile-font-tiny" style="color: #999999; font-size: 11px; line-height: 1.4; margin: 0; text-align: center;">
                If you're having trouble viewing this email, please ensure images are enabled.<br class="mobile-hide">
                Add our email to your contacts for better delivery.
              </p>
            </td>
          </tr>
        </table>

      </td>
    </tr>
  </table>

</body>
</html>`;
        });
    }
    // private async ticketCommentConversation(
    //   ticket: any,
    //   agentName: string,
    //   comment: any,
    //   imageHtml: string
    // ): Promise<string> {
    //   try {
    //     const previousComments = await prisma.ticket_comments.findMany({
    //       where: {
    //         ticket_id: ticket.id,
    //         id: { not: comment.id }, // Exclude current comment
    //       },
    //       include: {
    //         ticket_comment_users: {
    //           select: {
    //             first_name: true,
    //             last_name: true,
    //             avatar: true,
    //           },
    //         },
    //         ticket_comment_customers: {
    //           select: {
    //             first_name: true,
    //             last_name: true,
    //           },
    //         },
    //       },
    //       orderBy: {
    //         created_at: "asc",
    //       },
    //     });
    //     console.log("Fetched previous comments for conversation history", ticket);
    //     const borderColor1 = ticket?.source == "Email" ? "#28a745" : "#007bff";
    //     const typeBgColor1 = ticket?.source == "Email" ? "#dbeafe" : "#dcfce7";
    //     const typeTextColor1 = ticket?.source == "Email" ? "#1e40af" : "#166534";
    //     // ✅ BUILD PREVIOUS CONVERSATION HTML
    //     let previousConversationHtml = "";
    //     if (previousComments.length > 0) {
    //       previousConversationHtml = `
    //       <div style="margin: 30px 0; padding: 20px; background-color: #f8f9fa; border-left: 4px solid #6c757d; border-radius: 5px;">
    //         <h3 style="color: #333; font-size: 16px; margin-bottom: 20px;">📋 Previous Conversation (${previousComments.length} messages)</h3>
    //       `;
    //       previousComments.forEach((prevComment: any) => {
    //         const author = prevComment.ticket_comment_customers
    //           ? `${prevComment.ticket_comment_customers.first_name} ${prevComment.ticket_comment_customers.last_name}`
    //           : prevComment.ticket_comment_users
    //           ? `${prevComment.ticket_comment_users.first_name} ${prevComment.ticket_comment_users.last_name}`
    //           : "Support Team";
    //         const commentDate = new Date(
    //           prevComment.created_at
    //         ).toLocaleDateString("en-US", {
    //           year: "numeric",
    //           month: "short",
    //           day: "numeric",
    //           hour: "2-digit",
    //           minute: "2-digit",
    //           hour12: true,
    //         });
    //         // Determine comment type and styling
    //         const isCustomer = !!prevComment.ticket_comment_customers;
    //         const commentTypeLabel = prevComment.is_internal
    //           ? "Internal"
    //           : "Email";
    //         // const commentTypeLabel =
    //         //   prevComment.comment_type || (isCustomer ? "customer" : "agent");
    //         const borderColor = isCustomer ? "#28a745" : "#007bff";
    //         const typeBgColor =
    //           prevComment.comment_type === "agent" ? "#dbeafe" : "#dcfce7";
    //         const typeTextColor =
    //           prevComment.comment_type === "agent" ? "#1e40af" : "#166534";
    //         // Handle attachments - using table layout for email compatibility
    //         let attachmentHtml = "";
    //         if (prevComment.attachment_urls) {
    //           const fileName =
    //             prevComment.attachment_urls.split("/").pop() || "Attachment";
    //           attachmentHtml = `
    //           <div style="margin-top: 10px; padding: 10px; background-color: #f8f9fa; border: 1px solid #dee2e6; border-radius: 4px;">
    //             <table style="width: 100%; border-collapse: collapse;">
    //               <tr>
    //                 <td style="width: 20px; vertical-align: middle;">
    //                   <div style="width: 16px; height: 16px; background-color: #6c757d; border-radius: 2px;"></div>
    //                 </td>
    //                 <td style="padding-left: 8px; vertical-align: middle;">
    //                   <span style="font-size: 12px; color: #333;">${fileName}</span>
    //                 </td>
    //                 <td style="text-align: right; vertical-align: middle;">
    //                   <a href="${prevComment.attachment_urls}" target="_blank" style="font-size: 12px; color: #007bff; text-decoration: none;">View</a>
    //                 </td>
    //               </tr>
    //             </table>
    //           </div>
    //         `;
    //         }
    //         // ${
    //         //                     prevComment.is_internal
    //         //                       ? `<span style="margin-left: 4px; padding: 2px 8px; font-size: 11px; border-radius: 12px; background-color: #fef3c7; color: #92400e;">Internal</span>`
    //         //                       : ""
    //         //                   }
    //         // Use table layout instead of flexbox for email compatibility
    //         previousConversationHtml += `
    //         <div style="margin-bottom: 15px; padding: 15px; background-color: white; border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); border-left: 4px solid ${borderColor};">
    //           <table style="width: 100%; border-collapse: collapse; margin-bottom: 8px;">
    //             <tr>
    //               <td style="width: 40px; vertical-align: top;">
    //                 <div style="width: 32px; height: 32px; background-color: #e9ecef; border-radius: 50%; text-align: center; line-height: 32px;">
    //                   ${
    //                     prevComment.ticket_comment_users?.avatar
    //                       ? `<img src="${prevComment.ticket_comment_users.avatar}" alt="avatar" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover;">`
    //                       : `<span style="font-size: 12px; color: #6c757d;">👤</span>`
    //                   }
    //                 </div>
    //               </td>
    //               <td style="padding-left: 10px; vertical-align: top;">
    //                 <div>
    //                   <span style="font-weight: 600; color: #333; font-size: 14px;">${author}</span>
    //                   <span style="margin-left: 8px; padding: 2px 8px; font-size: 11px; border-radius: 12px; background-color: ${typeBgColor}; color: ${typeTextColor};">
    //                     ${commentTypeLabel}
    //                   </span>
    //                 </div>
    //                 <div style="font-size: 12px; color: #6c757d; margin-top: 2px;">${commentDate}</div>
    //               </td>
    //             </tr>
    //           </table>
    //           <div style="color: #333; line-height: 1.6; font-size: 14px;">
    //             ${prevComment.comment_text.replace(/\n/g, "<br>")}
    //           </div>
    //           ${attachmentHtml}
    //         </div>
    //       `;
    //       });
    //       previousConversationHtml += `
    //         <div style="margin-bottom: 15px; padding: 15px; background-color: white; border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); border-left: 4px solid ${borderColor1};">
    //           <table style="width: 100%; border-collapse: collapse; margin-bottom: 8px;">
    //             <tr>
    //               <td style="width: 40px; vertical-align: top;">
    //                 <div style="width: 32px; height: 32px; background-color: #e9ecef; border-radius: 50%; text-align: center; line-height: 32px;">
    //                   ${`<span style="font-size: 12px; color: #6c757d;">👤</span>`}
    //                 </div>
    //               </td>
    //               <td style="padding-left: 10px; vertical-align: top;">
    //                 <div>
    //                   <span style="font-weight: 600; color: #333; font-size: 14px;">${
    //                     ticket?.source == "Email"
    //                       ? ticket?.customers?.first_name +
    //                         "  " +
    //                         ticket?.customers?.last_name
    //                       : "Admin"
    //                   }</span>
    //                    <span style="margin-left: 8px; padding: 2px 8px; font-size: 11px; border-radius: 12px; background-color: ${typeBgColor1}; color: ${typeTextColor1};">
    //                     ${ticket?.source == "Email" ? "Email" : "Internal"}
    //                   </span>
    //                 </div>
    //                 <div style="font-size: 12px; color: #6c757d; margin-top: 2px;">${new Date(
    //                   ticket?.created_at
    //                 ).toLocaleDateString("en-US", {
    //                   year: "numeric",
    //                   month: "short",
    //                   day: "numeric",
    //                   hour: "2-digit",
    //                   minute: "2-digit",
    //                   hour12: true,
    //                 })}</div>
    //               </td>
    //             </tr>
    //           </table>
    //           <div style="color: #333; line-height: 1.6; font-size: 14px;">
    //                   ${ticket.description}
    //           </div>
    //         </div>
    //       `;
    //       previousConversationHtml += `
    //       </div>
    //       <div style="margin: 10px 0; padding: 8px; background-color: #e3f2fd; border-radius: 4px; text-align: center;">
    //         <small style="color: #1976d2; font-style: italic;">
    //           ↑ Complete conversation history for your reference
    //         </small>
    //       </div>
    //     `;
    //     }
    //     // ✅ Build complete HTML content (removed flexbox, using table layout)
    //     const htmlContent = `
    //     <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 1000px; margin: 0 auto; background-color: #ffffff;">
    //       <!-- Header -->
    //       <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 25px; text-align: center; border-radius: 10px 10px 0 0;">
    //         <h1 style="color: white; margin: 0; font-size: 24px; font-weight: 300;">Ticket Update</h1>
    //       </div>
    //       <!-- Ticket Info -->
    //       <div style="background-color: #f8f9fa; padding: 20px; margin: 0; border-left: 5px solid #667eea;">
    //         <table style="width: 100%; border-collapse: collapse;">
    //           <tr>
    //             <td style="vertical-align: top;">
    //               <strong style="color: #333; font-size: 16px;">Ticket #${
    //                 ticket.ticket_number
    //               }</strong><br>
    //               <span style="color: #666; font-size: 14px;">Subject: ${
    //                 ticket.subject
    //               }</span>
    //             </td>
    //             <td style="text-align: right; vertical-align: top;">
    //               <span style="background-color: #28a745; color: white; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: bold;">
    //                 ${ticket.status.toUpperCase()}
    //               </span>
    //             </td>
    //           </tr>
    //         </table>
    //       </div>
    //       <!-- Latest Comment -->
    //       <div style="margin: 25px 20px;">
    //         <h2 style="color: #28a745; margin-bottom: 15px; font-size: 20px;">
    //           <span style="margin-right: 10px;">💬</span>
    //           Latest Comment from ${agentName}
    //         </h2>
    //         <div style="background-color: #fff; padding: 20px; border-left: 5px solid #28a745; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
    //           <div style="font-size: 15px; line-height: 1.6; color: #333;">
    //             ${comment.comment_text.replace(/\n/g, "<br>")}
    //           </div>
    //         </div>
    //       </div>
    //       ${imageHtml}
    //       <!-- Previous Conversation History -->
    //       ${previousConversationHtml}
    //       <!-- Footer -->
    //       <div style="margin: 30px 20px 20px 20px; padding: 20px; background-color: #f8f9fa; border-radius: 8px; border-left: 4px solid #6c757d;">
    //         <h4 style="color: #333; margin-bottom: 10px;">📧 How to Reply</h4>
    //         <p style="color: #666; font-size: 13px; margin: 0; line-height: 1.5;">
    //           To reply to this ticket, simply <strong>reply to this email</strong>.
    //           <br>⚠️ <em>Please do not change the subject line to keep the conversation threaded.</em>
    //         </p>
    //       </div>
    //       <!-- Signature -->
    //       <div style="text-align: center; padding: 15px; color: #999; font-size: 12px; border-top: 1px solid #eee; margin-top: 20px;">
    //         Best regards,<br>
    //         <strong>Support Team</strong>
    //       </div>
    //     </div>`;
    //     return htmlContent;
    //   } catch (error) {
    //     console.error("❌ Error generating ticket conversation HTML:", error);
    //     return `<div>Error loading conversation history</div>`;
    //   }
    // }
    // ✅ Test email connection
    testConnection() {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                // ✅ Ensure transporter is initialized
                yield this.ensureTransporter();
                // ✅ Transporter is guaranteed to be non-null here due to ensureTransporter
                if (!this.transporter) {
                    throw new Error("Email transporter not available");
                }
                yield this.transporter.verify();
                console.log("✅ Email service connection verified");
                return true;
            }
            catch (error) {
                console.error("❌ Email service connection failed:", error);
                return false;
            }
        });
    }
}
EmailService.CONFIG_TTL_MS = 5 * 60 * 1000;
const emailService = new EmailService();
exports.default = emailService;
