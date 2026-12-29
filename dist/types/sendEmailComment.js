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
const crypto_1 = __importDefault(require("crypto"));
const client_1 = require("@prisma/client");
const nodemailer_1 = __importDefault(require("nodemailer"));
const emailWhitelist_1 = require("../utils/emailWhitelist");
const userSignature_1 = require("../utils/userSignature");
const emailTemplate_1 = require("../utils/emailTemplate");
const prisma = new client_1.PrismaClient();
class EmailService {
    constructor(logInst = 1) {
        this.transporter = null;
        this.transportKey = null;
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
    clearConfigCache() {
        this.cachedConfig = null;
        this.configFetchedAt = 0;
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
                const nextTransportKey = `${emailConfiguration.smtp_server}:${smtpPort}:${emailConfiguration.username}:${emailConfiguration.password}`;
                if (this.transporter && this.transportKey === nextTransportKey) {
                    return;
                }
                if (this.transporter) {
                    try {
                        this.transporter.close();
                    }
                    catch (_c) { }
                }
                this.transportKey = nextTransportKey;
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
                if (emailConfiguration) {
                    this.cachedConfig = emailConfiguration;
                    this.configFetchedAt = now;
                    console.log(`📧 Loaded email config for logInst: ${this.logInst}`);
                    return this.cachedConfig;
                }
                if (process.env.SMTP_USERNAME && process.env.SMTP_PASSWORD) {
                    const envHost = process.env.SMTP_HOST || process.env.MAIL_HOST || "smtp.gmail.com";
                    const envPort = parseInt(process.env.SMTP_PORT || "587", 10) || 587;
                    this.cachedConfig = {
                        id: 0,
                        log_inst: this.logInst,
                        username: process.env.SMTP_USERNAME,
                        password: process.env.SMTP_PASSWORD,
                        smtp_server: envHost,
                        smtp_port: envPort,
                        enable_tls: true,
                        from_email: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USERNAME || "",
                        from_name: "Doubleclick Consulting Limited",
                    };
                    this.configFetchedAt = now;
                    return this.cachedConfig;
                }
                throw new Error(`No active email configuration found for logInst: ${this.logInst}`);
            }
            catch (error) {
                console.error(`❌ Error loading email configuration for logInst ${this.logInst}:`, error);
                throw error;
            }
        });
    }
    // ✅ Ensure transporter is ready and synced with refreshed DB config
    ensureTransporter() {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            const config = yield this.loadEmailConfiguration();
            const isGmailService = ((_a = config.smtp_server) === null || _a === void 0 ? void 0 : _a.includes("gmail.com")) ||
                ((_b = config.username) === null || _b === void 0 ? void 0 : _b.includes("@gmail.com"));
            const smtpPort = config.smtp_port && config.smtp_port !== 993 && config.smtp_port !== 143
                ? config.smtp_port
                : isGmailService
                    ? 465
                    : 587;
            const expectedKey = `${config.smtp_server}:${smtpPort}:${config.username}:${config.password}`;
            if (!this.transporter || this.transportKey !== expectedKey) {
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
                const isInternal = isSeparatedEmail ||
                    (comment === null || comment === void 0 ? void 0 : comment.is_internal) === true ||
                    (comment === null || comment === void 0 ? void 0 : comment.mailInternal) === true ||
                    (comment === null || comment === void 0 ? void 0 : comment.mailInternal) === "true";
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
                const envFromEmail = (process.env.SMTP_FROM_EMAIL || "").trim();
                const envReplyTo = (process.env.SMTP_REPLY_TO || "").trim();
                const fromEmail = envFromEmail ||
                    config.from_email ||
                    config.username ||
                    process.env.SMTP_USERNAME ||
                    "";
                const replyToEmail = envReplyTo || fromEmail;
                const fromName = (config.from_name || "Doubleclick Consulting Limited").replace(/[\r\n"]+/g, "");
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
                const rawAgentName = (comment === null || comment === void 0 ? void 0 : comment.ticket_comment_users)
                    ? `${comment.ticket_comment_users.first_name || ""} ${comment.ticket_comment_users.last_name || ""}`.trim()
                    : (comment === null || comment === void 0 ? void 0 : comment.users)
                        ? `${comment.users.first_name || ""} ${comment.users.last_name || ""}`.trim()
                        : "";
                const agentName = rawAgentName || "Support Team";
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
                const getAttachmentMimeType = (fileName) => {
                    const cleanName = fileName.split("?")[0].split("#")[0];
                    const extension = cleanName.toLowerCase().split(".").pop();
                    const mimeTypes = {
                        jpg: "image/jpeg",
                        jpeg: "image/jpeg",
                        png: "image/png",
                        gif: "image/gif",
                        webp: "image/webp",
                        pdf: "application/pdf",
                        doc: "application/msword",
                        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                        xls: "application/vnd.ms-excel",
                        xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        ppt: "application/vnd.ms-powerpoint",
                        pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                        txt: "text/plain",
                        csv: "text/csv",
                        zip: "application/zip",
                    };
                    return mimeTypes[extension || ""] || "application/octet-stream";
                };
                const isAllowedAttachmentUrl = (rawUrl) => {
                    try {
                        const parsed = new URL(rawUrl);
                        if (parsed.protocol !== "https:")
                            return false;
                        const bucketUrl = (process.env.BACKBLAZE_BUCKET_URL || "").trim();
                        if (bucketUrl) {
                            return parsed.origin === new URL(bucketUrl).origin;
                        }
                        return parsed.hostname.endsWith(".backblazeb2.com");
                    }
                    catch (_a) {
                        return false;
                    }
                };
                const imageUrls = Array.isArray(comment === null || comment === void 0 ? void 0 : comment.imageUrls)
                    ? comment.imageUrls
                    : [];
                const imageHtml = (0, emailTemplate_1.renderAttachmentsBlock)(imageUrls);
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
                const MAX_OUTBOUND_ATTACHMENT_BYTES = 10 * 1024 * 1024;
                const [downloadedAttachments, customerHtml, internalHtml] = yield Promise.all([
                    Promise.all(imageUrls.map((imageUrl, i) => __awaiter(this, void 0, void 0, function* () {
                        try {
                            if (!isAllowedAttachmentUrl(imageUrl)) {
                                console.warn("⏭️ Skipping untrusted attachment URL:", imageUrl);
                                return null;
                            }
                            const response = yield fetch(imageUrl, {
                                signal: AbortSignal.timeout(15000),
                            });
                            if (!response.ok)
                                return null;
                            const contentLength = Number(response.headers.get("content-length") || 0);
                            if (contentLength > MAX_OUTBOUND_ATTACHMENT_BYTES) {
                                console.warn("⏭️ Skipping oversized attachment:", imageUrl);
                                return null;
                            }
                            const buffer = Buffer.from(yield response.arrayBuffer());
                            if (buffer.length > MAX_OUTBOUND_ATTACHMENT_BYTES)
                                return null;
                            const rawName = imageUrl.split("?")[0].split("#")[0].split("/").pop() ||
                                `ticket_${ticket.id}_${i + 1}`;
                            const fileName = decodeURIComponent(rawName).replace(/[\r\n"]/g, "_");
                            return {
                                filename: fileName,
                                content: buffer,
                                contentType: getAttachmentMimeType(fileName),
                                disposition: "attachment",
                            };
                        }
                        catch (err) {
                            console.error("❌ Attachment download failed:", imageUrl, err);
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
                    "Auto-Submitted": "auto-generated",
                    "X-DCC-System-Email": "true",
                    "X-Ticket-ID": ticket.ticket_number,
                    "X-Original-Message-ID": ticket.original_email_message_id || ticket.email_thread_id || msgId,
                });
                const sendTasks = [];
                if (hasCustomerRecipients) {
                    const custTo = customerToList.length > 0 ? customerToList : customerCcList;
                    const custCc = customerToList.length > 0 ? customerCcList : [];
                    const customerMailOptions = Object.assign(Object.assign({ from: `"${fromName}" <${fromEmail}>`, replyTo: replyToEmail, to: custTo }, (custCc.length > 0 ? { cc: custCc } : {})), { subject, html: customerHtml, messageId: newMessageId, headers: buildHeaders(newMessageId) });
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
                    const internalMailOptions = Object.assign(Object.assign({ from: `"${fromName}" <${fromEmail}>`, replyTo: replyToEmail, to: intTo }, (intCc.length > 0 ? { cc: intCc } : {})), { subject, html: internalHtml, messageId: internalMessageId, headers: buildHeaders(internalMessageId) });
                    if (emailAttachments.length > 0) {
                        internalMailOptions.attachments = emailAttachments;
                    }
                    sendTasks.push(this.transporter.sendMail(internalMailOptions));
                }
                if (sendTasks.length === 0) {
                    const fallbackMailOptions = Object.assign(Object.assign({ from: `"${fromName}" <${fromEmail}>`, replyTo: replyToEmail, to: toEmails }, (ccEmails.length > 0 ? { cc: ccEmails } : {})), { subject, html: internalHtml || customerHtml, messageId: newMessageId, headers: buildHeaders(newMessageId) });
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
                const displayAgentName = (agentName || "").trim() || "Support Team";
                const rawCommentText = isSeparatedEmail
                    ? comment
                    : (comment === null || comment === void 0 ? void 0 : comment.comment_text) || "";
                const commentBodyHtml = (0, emailTemplate_1.formatEmailFragmentHtml)(rawCommentText);
                const currentDate = (0, emailTemplate_1.formatEmailDate)((comment === null || comment === void 0 ? void 0 : comment.created_at) || new Date().toISOString());
                const accentColor = isInternalNote ? "#d97706" : "#2563eb";
                const noteBg = isInternalNote ? "#fffdf5" : "#ffffff";
                const rolePill = isInternalNote
                    ? (0, emailTemplate_1.renderPillBadge)({
                        label: "INTERNAL NOTE",
                        bg: "#fef3c7",
                        color: "#b45309",
                        border: "#fde68a",
                    })
                    : (0, emailTemplate_1.renderPillBadge)({
                        label: "Support",
                        bg: "#eff6ff",
                        color: "#1d4ed8",
                        border: "#bfdbfe",
                    });
                const requesterDisplay = ticket.customer_name ||
                    (ticket.customers
                        ? `${ticket.customers.first_name || ""} ${ticket.customers.last_name || ""}`.trim()
                        : "") ||
                    ticket.customer_email ||
                    "Requester";
                const requesterDate = (0, emailTemplate_1.formatEmailDate)(ticket.created_at);
                const threadItems = [];
                if (previousComments && previousComments.length > 0) {
                    for (const pc of previousComments) {
                        const isCustomer = !!pc.ticket_comment_customers;
                        const rawAuthor = pc.ticket_comment_customers
                            ? `${pc.ticket_comment_customers.first_name || ""} ${pc.ticket_comment_customers.last_name || ""}`.trim()
                            : pc.ticket_comment_users
                                ? `${pc.ticket_comment_users.first_name || ""} ${pc.ticket_comment_users.last_name || ""}`.trim()
                                : "";
                        const authorLabel = rawAuthor || (isCustomer ? requesterDisplay : "Support Team");
                        const date = (0, emailTemplate_1.formatEmailDate)(pc.created_at);
                        const itemAvatarBg = isCustomer ? "#16a34a" : "#2563eb";
                        const threadBorderColor = isCustomer ? "#16a34a" : "#2563eb";
                        const roleTag = isCustomer
                            ? (0, emailTemplate_1.renderPillBadge)({
                                label: "Customer",
                                bg: "#f0fdf4",
                                color: "#15803d",
                                border: "#bbf7d0",
                            })
                            : (0, emailTemplate_1.renderPillBadge)({
                                label: "Support",
                                bg: "#eff6ff",
                                color: "#1d4ed8",
                                border: "#bfdbfe",
                            });
                        const attHtml = (0, emailTemplate_1.renderThreadAttachmentLinks)((0, emailTemplate_1.parseAttachmentUrlList)(pc.attachment_urls));
                        const itemBodyHtml = (0, emailTemplate_1.formatEmailFragmentHtml)(pc.comment_text);
                        threadItems.push(`
            <tr>
              <td>
                <div style="background-color:#ffffff; border:1px solid #e2e8f0; border-left:3px solid ${threadBorderColor}; border-radius:8px; overflow:hidden;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                    <tr>
                      <td class="dcc-thread-card" style="padding:14px 18px;">
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                          <tr>
                            <td width="28" valign="middle" style="width:28px; vertical-align:middle;">
                              ${(0, emailTemplate_1.renderAvatarCircle)((0, emailTemplate_1.getInitials)(authorLabel), itemAvatarBg, 28)}
                            </td>
                            <td valign="middle" style="padding-left:10px; vertical-align:middle;">
                              <div style="font-size:13px; font-weight:600; color:#0f172a; line-height:1.3;">
                                ${(0, emailTemplate_1.escapeEmailHtml)(authorLabel)}${roleTag}
                              </div>
                              ${date
                            ? `<div style="font-size:11px; color:#64748b; line-height:1.3; margin-top:1px;">${(0, emailTemplate_1.escapeEmailHtml)(date)}</div>`
                            : ""}
                            </td>
                          </tr>
                        </table>
                        ${itemBodyHtml
                            ? `<div class="dcc-prose" style="padding-top:10px; font-size:13px; color:#334155; line-height:1.55; word-break:break-word;">${itemBodyHtml}</div>`
                            : ""}
                        ${attHtml}
                      </td>
                    </tr>
                  </table>
                </div>
              </td>
            </tr>`);
                    }
                }
                const formattedDescription = (0, emailTemplate_1.formatEmailFragmentHtml)(ticket.description);
                if (formattedDescription) {
                    threadItems.push(`
          <tr>
            <td>
              <div style="background-color:#ffffff; border:1px solid #e2e8f0; border-left:3px solid #64748b; border-radius:8px; overflow:hidden;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                  <tr>
                    <td class="dcc-thread-card" style="padding:14px 18px;">
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                        <tr>
                          <td width="28" valign="middle" style="width:28px; vertical-align:middle;">
                            ${(0, emailTemplate_1.renderAvatarCircle)((0, emailTemplate_1.getInitials)(requesterDisplay), "#475569", 28)}
                          </td>
                          <td valign="middle" style="padding-left:10px; vertical-align:middle;">
                            <div style="font-size:13px; font-weight:600; color:#0f172a; line-height:1.3;">
                              ${(0, emailTemplate_1.escapeEmailHtml)(requesterDisplay)}${(0, emailTemplate_1.renderPillBadge)({
                        label: "Original Request",
                        bg: "#f1f5f9",
                        color: "#475569",
                        border: "#cbd5e1",
                    })}
                            </div>
                            ${requesterDate
                        ? `<div style="font-size:11px; color:#64748b; line-height:1.3; margin-top:1px;">${(0, emailTemplate_1.escapeEmailHtml)(requesterDate)}</div>`
                        : ""}
                          </td>
                        </tr>
                      </table>
                      <div class="dcc-prose" style="padding-top:10px; font-size:13px; color:#334155; line-height:1.55; word-break:break-word;">
                        ${formattedDescription}
                      </div>
                    </td>
                  </tr>
                </table>
              </div>
            </td>
          </tr>`);
                }
                const threadSeparatorRow = `
        <tr>
          <td height="10" style="height:10px; line-height:10px; font-size:0;">&nbsp;</td>
        </tr>`;
                const belowCardHtml = threadItems.length > 0
                    ? `
            <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.7px; color:#64748b; padding:0 2px 10px 2px;">
              Ticket Thread
            </div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
              ${threadItems.join(threadSeparatorRow)}
            </table>`
                    : "";
                const bodySectionsHtml = `
        <tr>
          <td class="dcc-card-body" style="padding:20px 22px; background-color:${noteBg};">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
              <tr>
                <td width="38" valign="middle" style="width:38px; vertical-align:middle;">
                  ${(0, emailTemplate_1.renderAvatarCircle)((0, emailTemplate_1.getInitials)(displayAgentName), accentColor, 38)}
                </td>
                <td valign="middle" style="padding-left:12px; vertical-align:middle;">
                  <div style="font-size:14px; font-weight:700; color:#0f172a; line-height:1.3;">
                    ${(0, emailTemplate_1.escapeEmailHtml)(displayAgentName)}${rolePill}
                  </div>
                  ${currentDate
                    ? `<div style="font-size:12px; color:#64748b; line-height:1.3; margin-top:2px;">${(0, emailTemplate_1.escapeEmailHtml)(currentDate)}</div>`
                    : ""}
                </td>
              </tr>
            </table>
            ${commentBodyHtml
                    ? `<div class="dcc-prose" style="padding-top:14px; font-size:14px; line-height:1.6; color:#1e293b; word-break:break-word;">${commentBodyHtml}</div>`
                    : ""}
            ${imageHtml || ""}
            ${signatureHtml || ""}
            ${!isInternalNote ? companyFooterHtml || "" : ""}
          </td>
        </tr>`;
                const cardFooterHtml = !isInternalNote
                    ? `Simply <strong style="color:#334155;">reply directly to this email</strong> to add comments or attachments to Ticket #${(0, emailTemplate_1.escapeEmailHtml)(ticket.ticket_number)}.`
                    : "";
                return (0, emailTemplate_1.renderEmailDocument)({
                    title: `Ticket #${ticket.ticket_number} - ${ticket.subject || "Support Ticket"}`,
                    emailType: "ticket-comment",
                    accentColor,
                    ticketNumber: ticket.ticket_number,
                    subject: ticket.subject || "Support Ticket",
                    headerBadge: showStatus ? (0, emailTemplate_1.getStatusBadgeStyle)(ticket.status) : null,
                    bodySectionsHtml,
                    cardFooterHtml,
                    belowCardHtml,
                });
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
                const config = yield this.loadEmailConfiguration();
                const envFromEmail = (process.env.SMTP_FROM_EMAIL || "").trim();
                const envReplyTo = (process.env.SMTP_REPLY_TO || "").trim();
                const fromEmail = envFromEmail ||
                    config.from_email ||
                    config.username ||
                    process.env.SMTP_USERNAME ||
                    "";
                const replyToEmail = envReplyTo || fromEmail;
                const fromName = (config.from_name || "Doubleclick Consulting Limited").replace(/[\r\n"]+/g, "");
                const domain = fromEmail.includes("@")
                    ? fromEmail.split("@")[1]
                    : "dcctz.com";
                const subject = `Ticket Created: ${ticket.subject} [#${ticket.ticket_number}]`;
                // Generate unique message ID for this outgoing email
                const newMessageId = `<ticket-${ticket.id}-created-${Date.now()}@${domain}>`;
                // For new tickets, this will be the thread starter
                const threadId = ticket.email_thread_id || newMessageId;
                const htmlContent = yield this.ticketCreationEmailTemplate(ticket);
                const mailOptions = {
                    from: `"${fromName}" <${fromEmail}>`,
                    replyTo: replyToEmail,
                    to: allowedTo,
                    subject,
                    html: htmlContent,
                    messageId: newMessageId,
                    headers: {
                        "Thread-Topic": ticket.subject,
                        "Thread-Index": this.generateThreadIndex(ticket.id),
                        "Auto-Submitted": "auto-generated",
                        "X-DCC-System-Email": "true",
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
            const ticketDate = (0, emailTemplate_1.formatEmailDate)(ticket.created_at) || "";
            const formattedDescription = (0, emailTemplate_1.formatEmailFragmentHtml)(ticket.description);
            const descriptionBlock = formattedDescription
                ? `
        <div style="margin-top:14px; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
          <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:#64748b; margin-bottom:6px;">
            Request Details
          </div>
          <div class="dcc-prose" style="font-size:13px; color:#334155; line-height:1.55; word-break:break-word;">
            ${formattedDescription}
          </div>
        </div>`
                : "";
            const bodySectionsHtml = `
      <tr>
        <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff;">
          <div style="font-size:14px; line-height:1.6; color:#1e293b;">
            <p style="margin:0 0 10px 0;">Your support ticket <strong>#${(0, emailTemplate_1.escapeEmailHtml)(ticket.ticket_number)}</strong> has been created${ticketDate ? ` on ${(0, emailTemplate_1.escapeEmailHtml)(ticketDate)}` : ""}.</p>
            <p style="margin:0; color:#475569;">Our support team has received your request and will respond shortly.</p>
          </div>
          ${descriptionBlock}
        </td>
      </tr>`;
            return (0, emailTemplate_1.renderEmailDocument)({
                title: `Support Ticket Created - #${ticket.ticket_number}`,
                emailType: "ticket-created",
                accentColor: "#2563eb",
                ticketNumber: ticket.ticket_number,
                subject: ticket.subject || "Support Ticket",
                headerBadge: (0, emailTemplate_1.getStatusBadgeStyle)(ticket.status),
                bodySectionsHtml,
                cardFooterHtml: `Simply <strong style="color:#334155;">reply directly to this email</strong> with additional details. Keep <strong style="color:#334155;">[#${(0, emailTemplate_1.escapeEmailHtml)(ticket.ticket_number)}]</strong> in the subject line.`,
            });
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
    /**
     * Sends a direct internal/group notification email using the active SMTP transporter.
     * Internal users are not filtered by customer email whitelist settings.
     */
    sendDirectEmail(options) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const recipients = (0, emailWhitelist_1.normalizeUniqueEmails)(options.to || []);
                if (recipients.length === 0)
                    return false;
                yield this.ensureTransporter();
                if (!this.transporter) {
                    throw new Error("Email transporter not available");
                }
                const config = yield this.loadEmailConfiguration();
                const envFromEmail = (process.env.SMTP_FROM_EMAIL || "").trim();
                const envReplyTo = (process.env.SMTP_REPLY_TO || "").trim();
                const fromEmail = envFromEmail ||
                    config.from_email ||
                    config.username ||
                    process.env.SMTP_FROM_EMAIL ||
                    process.env.SMTP_USERNAME ||
                    "";
                const replyToEmail = envReplyTo || fromEmail;
                const fromName = (config.from_name || "Doubleclick Consulting Limited").replace(/[\r\n"]+/g, "");
                const domain = fromEmail.includes("@")
                    ? fromEmail.split("@")[1]
                    : "dcctz.com";
                const systemMessageId = `<dcc-system-${Date.now()}-${crypto_1.default.randomBytes(6).toString("hex")}@${domain}>`;
                yield this.transporter.sendMail(Object.assign(Object.assign({ from: `"${fromName}" <${fromEmail}>`, replyTo: replyToEmail, to: recipients, subject: options.subject, html: options.html, messageId: systemMessageId }, (options.text ? { text: options.text } : {})), { headers: Object.assign(Object.assign({}, (options.headers || {})), { "Auto-Submitted": "auto-generated", "X-DCC-System-Email": "true" }) }));
                return true;
            }
            catch (error) {
                console.error("❌ Error sending direct group notification email:", error);
                return false;
            }
        });
    }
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
