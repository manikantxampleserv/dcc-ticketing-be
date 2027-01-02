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
exports.SimpleEmailTicketSystem = void 0;
exports.getEmailSystemStatus = getEmailSystemStatus;
exports.ensureEmailSystemRunning = ensureEmailSystemRunning;
exports.main = main;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
const imap_1 = __importDefault(require("imap"));
const mailparser_1 = require("mailparser");
const client_1 = require("@prisma/client");
const p_limit_1 = __importDefault(require("p-limit"));
const GenerateTicket_1 = require("../utils/GenerateTicket");
const blackbaze_1 = require("../utils/blackbaze");
const slaMonitorService_1 = __importDefault(require("./slaMonitorService"));
const ticketController_controller_1 = require("../v1/controllers/ticketController.controller");
const emailImageExtractor_1 = require("./emailImageExtractor");
const sendCreatedResponse_1 = require("./sendCreatedResponse");
const SLAMonitoringService_1 = require("../utils/SLAMonitoringService");
const notification_1 = __importDefault(require("../v1/services/notification"));
const emailWhitelist_1 = require("../utils/emailWhitelist");
const realtime_1 = require("../utils/realtime");
const notificationText_1 = require("../utils/notificationText");
const env_1 = require("../utils/env");
const groupNotification_service_1 = __importDefault(require("../v1/services/groupNotification.service"));
const ticketTags_1 = require("../utils/ticketTags");
const ticketSpam_1 = require("../utils/ticketSpam");
(0, env_1.loadEnv)();
const prisma = new client_1.PrismaClient();
const emailBatchLimit = (0, p_limit_1.default)(5);
const attachmentUploadLimit = (0, p_limit_1.default)(5);
class SimpleEmailTicketSystem {
    isSpamFetchEnabled() {
        return process.env.EMAIL_FETCH_SPAM !== "false";
    }
    isSpamAutoReplyEnabled() {
        return process.env.EMAIL_AUTO_REPLY_SPAM === "true";
    }
    constructor(logInst = 1, configId) {
        this.imap = null;
        this.lastUid = 0;
        this.uidValidity = 0;
        this.spamFolderName = null;
        this.savedSpamFolder = null;
        this.spamFolderResolved = false;
        this.spamFolderNextDiscoveryAt = 0;
        this.spamLastUid = 0;
        this.spamUidValidity = 0;
        this.spamCursorLoaded = false;
        this.spamCursorColumnsChecked = false;
        this.activeMailbox = "INBOX";
        this.emailConfig = null;
        this.supportEmail = "";
        this.supportEmails = new Set();
        this.autoReplyEnabled = true;
        this.cachedSlaConfig = null;
        this.pollingInterval = null;
        this.reconnectTimeout = null;
        this.mailEventTimeout = null;
        this.isIdleSupported = false;
        this.isFetching = false;
        this.pendingFetch = false;
        this.pendingSpamFetch = false;
        this.isStopped = false;
        this.isConnected = false;
        this.isConnecting = false;
        this.lastMailEventAt = null;
        this.lastPollAt = null;
        this.lastSpamPollAt = null;
        this.lastError = null;
        this.lastSpamError = null;
        this.startFromDate = null;
        this.inFlightMessageIds = new Set();
        this.processedUids = new Set();
        this.failedUidAttempts = new Map();
        this.spamProcessedUids = new Set();
        this.spamFailedUidAttempts = new Map();
        this.logInst = logInst;
        this.configId = configId || 0;
        this.lastUidFilePath = path_1.default.join(__dirname, `lastUid_${logInst}.txt`);
    }
    loadEmailConfiguration() {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const emailConfiguration = yield prisma.email_configurations.findFirst({
                    where: this.configId
                        ? { id: this.configId }
                        : { log_inst: this.logInst, is_active: { not: false } },
                });
                if (!emailConfiguration) {
                    throw new Error(`No active email configuration found for logInst: ${this.logInst} or configId: ${this.configId}`);
                }
                if (emailConfiguration.id) {
                    this.configId = emailConfiguration.id;
                }
                this.autoReplyEnabled = emailConfiguration.auto_reply_enabled !== false;
                const envFromEmail = (process.env.SMTP_FROM_EMAIL || "").trim().toLowerCase();
                const envReplyTo = (process.env.SMTP_REPLY_TO || "").trim().toLowerCase();
                const envSapSupportEmails = (process.env.SAP_SUPPORT_EMAIL || "sapsupport@doubleclick.co.tz")
                    .split(",")
                    .map((e) => e.trim().toLowerCase())
                    .filter(Boolean);
                this.supportEmail = (envFromEmail ||
                    emailConfiguration.from_email ||
                    emailConfiguration.username ||
                    "").trim().toLowerCase();
                this.supportEmails = new Set([
                    this.supportEmail,
                    emailConfiguration.from_email,
                    emailConfiguration.username,
                    envFromEmail,
                    envReplyTo,
                    process.env.SMTP_USERNAME,
                    ...envSapSupportEmails,
                ]
                    .map((e) => (e || "").trim().toLowerCase())
                    .filter(Boolean));
                // Use IMAP port (993/143); avoid accidentally using SMTP ports (25/465/587)
                const configuredPort = emailConfiguration.smtp_port;
                const imapPort = configuredPort === 993 || configuredPort === 143
                    ? configuredPort
                    : parseInt(process.env.IMAP_PORT || "993", 10);
                const configuredHost = emailConfiguration.smtp_server || process.env.SMTP_HOST || "";
                const imapHost = process.env.IMAP_HOST ||
                    (configuredHost.toLowerCase() === "smtp.gmail.com"
                        ? "imap.gmail.com"
                        : configuredHost);
                return {
                    user: emailConfiguration.username || process.env.SMTP_USERNAME || "",
                    password: emailConfiguration.password || process.env.SMTP_PASSWORD || "",
                    host: imapHost,
                    port: imapPort,
                    connTimeout: 30000,
                    authTimeout: 20000,
                    tls: imapPort === 993,
                    keepalive: {
                        interval: 10000,
                        idleInterval: 120000,
                        forceNoop: false,
                    },
                    tlsOptions: Object.assign({ rejectUnauthorized: false }, (process.env.IMAP_DEBUG === "true" ? { debug: console.log } : {})),
                };
            }
            catch (error) {
                console.error("❌ Error loading email configuration:", error);
                throw error;
            }
        });
    }
    initializeConnection() {
        return __awaiter(this, void 0, void 0, function* () {
            this.emailConfig = yield this.loadEmailConfiguration();
            if (this.imap) {
                this.imap.removeAllListeners();
                this.imap.on("error", () => { });
                try {
                    this.imap.destroy();
                }
                catch (destroyErr) {
                    console.warn("⚠️ Error destroying previous IMAP connection:", destroyErr);
                }
            }
            this.imap = new imap_1.default(this.emailConfig);
        });
    }
    start() {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.isConnected || this.isConnecting) {
                return;
            }
            (0, env_1.loadEnv)();
            this.isStopped = false;
            this.isConnecting = true;
            this.isFetching = false;
            this.pendingFetch = false;
            this.pendingSpamFetch = false;
            this.activeMailbox = "INBOX";
            this.spamFolderResolved = false;
            this.spamFolderNextDiscoveryAt = 0;
            if (this.reconnectTimeout) {
                clearTimeout(this.reconnectTimeout);
                this.reconnectTimeout = null;
            }
            this.loadStartCutoff();
            try {
                yield Promise.all([
                    this.loadLastUid(),
                    this.loadSpamCursor(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                    this.getDefaultSlaConfigId().catch((err) => console.warn("⚠️ SLA cache pre-warm warning:", err)),
                    (0, sendCreatedResponse_1.warmMailerCache)(),
                ]);
                yield this.initializeConnection();
            }
            catch (initErr) {
                this.isConnecting = false;
                this.lastError = (initErr === null || initErr === void 0 ? void 0 : initErr.message) || String(initErr);
                throw initErr;
            }
            return new Promise((resolve, reject) => {
                if (!this.imap) {
                    this.isConnecting = false;
                    reject(new Error("IMAP connection not initialized"));
                    return;
                }
                let settled = false;
                this.imap.once("ready", () => {
                    var _a, _b;
                    console.log(`✅ Connected to email server (${(_a = this.emailConfig) === null || _a === void 0 ? void 0 : _a.host}:${(_b = this.emailConfig) === null || _b === void 0 ? void 0 : _b.port})`);
                    this.openInbox()
                        .then((boxInfo) => {
                        this.isConnected = true;
                        this.isConnecting = false;
                        this.activeMailbox = "INBOX";
                        this.lastError = null;
                        this.setupEmailListeners();
                        const hasNewInbox = boxInfo.uidnext - 1 > this.lastUid;
                        const shouldCheckSpam = this.isSpamFetchEnabled();
                        if (hasNewInbox || shouldCheckSpam) {
                            console.log(shouldCheckSpam
                                ? "🔍 Checking for new emails (INBOX + Spam) on startup..."
                                : "🔍 Checking for new emails on startup...");
                            this.fetchNewEmails({
                                prefetchedBox: boxInfo,
                                includeSpam: shouldCheckSpam,
                            }).catch((err) => console.error("❌ Startup fetch error:", err));
                        }
                        this.startPolling(30000);
                        if (!settled) {
                            settled = true;
                            resolve();
                        }
                    })
                        .catch((err) => {
                        this.isConnected = false;
                        this.isConnecting = false;
                        this.lastError = (err === null || err === void 0 ? void 0 : err.message) || String(err);
                        if (!settled) {
                            settled = true;
                            reject(err);
                        }
                    });
                });
                this.imap.on("error", (err) => {
                    console.error("❌ IMAP connection error:", err);
                    this.isConnected = false;
                    this.isConnecting = false;
                    this.isFetching = false;
                    this.pendingFetch = false;
                    this.pendingSpamFetch = false;
                    this.activeMailbox = "INBOX";
                    this.lastError = (err === null || err === void 0 ? void 0 : err.message) || String(err);
                    this.stopPolling();
                    if (!settled) {
                        settled = true;
                        reject(err);
                    }
                });
                this.imap.once("close", (hadError) => {
                    console.log(`📪 Connection closed${hadError ? " with error" : ""}`);
                    this.isConnected = false;
                    this.isConnecting = false;
                    this.isFetching = false;
                    this.pendingFetch = false;
                    this.pendingSpamFetch = false;
                    this.activeMailbox = "INBOX";
                    this.stopPolling();
                    if (this.isStopped) {
                        return;
                    }
                    this.scheduleReconnect(5000);
                });
                this.imap.connect();
            });
        });
    }
    scheduleReconnect(delayMs = 15000) {
        if (this.isStopped || this.reconnectTimeout || this.isConnecting) {
            return;
        }
        console.log(`🔄 Reconnecting email listener in ${Math.round(delayMs / 1000)} seconds...`);
        this.reconnectTimeout = setTimeout(() => {
            this.reconnectTimeout = null;
            if (!this.isStopped) {
                this.start().catch((err) => {
                    console.error("❌ Reconnection failed:", err);
                    this.scheduleReconnect(30000);
                });
            }
        }, delayMs);
    }
    getStatus() {
        return {
            connected: this.isConnected,
            connecting: this.isConnecting,
            stopped: this.isStopped,
            isFetching: this.isFetching,
            lastUid: this.lastUid,
            uidValidity: this.uidValidity,
            activeMailbox: this.activeMailbox,
            spamFetchEnabled: this.isSpamFetchEnabled(),
            spamAutoReplyEnabled: this.isSpamAutoReplyEnabled(),
            spamFolder: this.spamFolderName,
            spamLastUid: this.spamLastUid,
            spamUidValidity: this.spamUidValidity,
            spamCursorLoaded: this.spamCursorLoaded,
            lastSpamPollAt: this.lastSpamPollAt,
            lastSpamError: this.lastSpamError,
            supportEmail: this.supportEmail,
            lastMailEventAt: this.lastMailEventAt,
            lastPollAt: this.lastPollAt,
            lastError: this.lastError,
            startCutoff: this.startFromDate ? this.startFromDate.toISOString() : null,
            allowedEmailsCount: (process.env.ALLOWED_TICKET_EMAILS || "")
                .split(",")
                .map((e) => e.trim())
                .filter(Boolean).length,
            customerEmailsDisabled: process.env.DISABLE_CUSTOMER_EMAILS === "true",
        };
    }
    loadStartCutoff() {
        var _a;
        const raw = (_a = process.env.EMAIL_START_FROM) === null || _a === void 0 ? void 0 : _a.trim();
        if (!raw) {
            this.startFromDate = null;
            return;
        }
        if (raw.toLowerCase() === "now") {
            if (!this.startFromDate) {
                this.startFromDate = new Date();
            }
            console.log(`📅 Email start cutoff active (startup time): ${this.startFromDate.toISOString()}`);
            return;
        }
        const parsed = new Date(raw);
        if (!isNaN(parsed.getTime())) {
            this.startFromDate = parsed;
            console.log(`📅 Email start cutoff active: ${this.startFromDate.toISOString()}`);
        }
        else {
            console.warn(`⚠️ Invalid EMAIL_START_FROM value "${raw}", cutoff disabled`);
            this.startFromDate = null;
        }
    }
    isBeforeStartCutoff(emailDate) {
        if (!this.startFromDate || !emailDate)
            return false;
        const ts = new Date(emailDate).getTime();
        if (isNaN(ts))
            return false;
        return ts < this.startFromDate.getTime();
    }
    loadLastUid() {
        return __awaiter(this, void 0, void 0, function* () {
            const skipBacklogOnInit = process.env.EMAIL_SKIP_BACKLOG_ON_INIT !== "false";
            try {
                let configRecord = null;
                try {
                    configRecord = yield prisma.email_configurations.findFirst({
                        where: this.configId
                            ? { id: this.configId }
                            : { log_inst: this.logInst, is_active: { not: false } },
                        select: {
                            id: true,
                            last_uid: true,
                            uid_validity: true,
                        },
                    });
                }
                catch (prismaErr) {
                    // Fallback for production if @prisma/client wasn't regenerated after schema changes
                    console.warn("⚠️ Prisma select(last_uid) failed, falling back to raw SQL:", (prismaErr === null || prismaErr === void 0 ? void 0 : prismaErr.message) || prismaErr);
                    const rows = this.configId
                        ? yield prisma.$queryRaw `SELECT TOP 1 id, last_uid, uid_validity FROM email_configurations WHERE id = ${this.configId}`
                        : yield prisma.$queryRaw `SELECT TOP 1 id, last_uid, uid_validity FROM email_configurations WHERE log_inst = ${this.logInst} AND (is_active IS NULL OR is_active = 1)`;
                    configRecord = (rows === null || rows === void 0 ? void 0 : rows[0]) || null;
                }
                if (configRecord === null || configRecord === void 0 ? void 0 : configRecord.id) {
                    this.configId = configRecord.id;
                }
                this.uidValidity = Number((configRecord === null || configRecord === void 0 ? void 0 : configRecord.uid_validity) || 0);
                if ((configRecord === null || configRecord === void 0 ? void 0 : configRecord.last_uid) && configRecord.last_uid > 0) {
                    this.lastUid = Number(configRecord.last_uid);
                    console.log(`📥 Loaded lastUid from email_configurations: ${this.lastUid} (uidValidity: ${this.uidValidity})`);
                    return;
                }
                // When skipping backlog on init, do NOT import stale UIDs from legacy lastUid_*.txt
                if (!skipBacklogOnInit && fs_1.default.existsSync(this.lastUidFilePath)) {
                    const content = yield fs_1.default.promises.readFile(this.lastUidFilePath, "utf-8");
                    this.lastUid = parseInt(content, 10) || 0;
                    console.log(`📥 Migrating lastUid ${this.lastUid} from legacy file to email_configurations`);
                    yield this.saveLastUid(this.lastUid);
                }
                else {
                    this.lastUid = 0;
                    console.log("📥 No lastUid in email_configurations, will sync to latest inbox UID (no back emails)");
                }
            }
            catch (err) {
                console.error("❌ Error loading lastUid from email_configurations:", err);
                this.lastError = `loadLastUid: ${(err === null || err === void 0 ? void 0 : err.message) || err}`;
                this.lastUid = 0;
                this.uidValidity = 0;
            }
        });
    }
    saveLastUid(newUid, newUidValidity) {
        return __awaiter(this, void 0, void 0, function* () {
            // Always keep in-memory cursor up to date even if DB persistence hits an error
            this.lastUid = newUid;
            if (newUidValidity !== undefined) {
                this.uidValidity = newUidValidity;
            }
            try {
                const data = {
                    last_uid: newUid,
                    updated_at: new Date(),
                };
                if (newUidValidity !== undefined) {
                    data.uid_validity = BigInt(newUidValidity);
                }
                try {
                    if (this.configId) {
                        yield prisma.email_configurations.update({
                            where: { id: this.configId },
                            data,
                        });
                    }
                    else {
                        yield prisma.email_configurations.updateMany({
                            where: { log_inst: this.logInst },
                            data,
                        });
                    }
                }
                catch (prismaErr) {
                    // Fallback to raw SQL if @prisma/client in production lacks last_uid/uid_validity fields
                    console.warn("⚠️ Prisma update(last_uid) failed, falling back to raw SQL:", (prismaErr === null || prismaErr === void 0 ? void 0 : prismaErr.message) || prismaErr);
                    const now = new Date();
                    const validityVal = newUidValidity !== undefined ? BigInt(newUidValidity) : null;
                    if (this.configId) {
                        if (validityVal !== null) {
                            yield prisma.$executeRaw `UPDATE email_configurations SET last_uid = ${newUid}, uid_validity = ${validityVal}, updated_at = ${now} WHERE id = ${this.configId}`;
                        }
                        else {
                            yield prisma.$executeRaw `UPDATE email_configurations SET last_uid = ${newUid}, updated_at = ${now} WHERE id = ${this.configId}`;
                        }
                    }
                    else if (validityVal !== null) {
                        yield prisma.$executeRaw `UPDATE email_configurations SET last_uid = ${newUid}, uid_validity = ${validityVal}, updated_at = ${now} WHERE log_inst = ${this.logInst}`;
                    }
                    else {
                        yield prisma.$executeRaw `UPDATE email_configurations SET last_uid = ${newUid}, updated_at = ${now} WHERE log_inst = ${this.logInst}`;
                    }
                }
                console.log(`💾 Saved lastUid to email_configurations: ${this.lastUid} (uidValidity: ${this.uidValidity})`);
            }
            catch (err) {
                console.error("❌ Error saving lastUid to email_configurations:", err);
                this.lastError = `saveLastUid: ${(err === null || err === void 0 ? void 0 : err.message) || err}`;
            }
        });
    }
    ensureSpamCursorColumns() {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.spamCursorColumnsChecked)
                return;
            try {
                yield prisma.$executeRawUnsafe(`IF COL_LENGTH('email_configurations', 'spam_folder') IS NULL
           ALTER TABLE email_configurations ADD spam_folder NVARCHAR(255) NULL;
         IF COL_LENGTH('email_configurations', 'spam_last_uid') IS NULL
           ALTER TABLE email_configurations ADD spam_last_uid INT NULL DEFAULT 0;
         IF COL_LENGTH('email_configurations', 'spam_uid_validity') IS NULL
           ALTER TABLE email_configurations ADD spam_uid_validity BIGINT NULL DEFAULT 0;`);
                this.spamCursorColumnsChecked = true;
            }
            catch (err) {
                console.warn("⚠️ Could not verify spam cursor columns on email_configurations:", (err === null || err === void 0 ? void 0 : err.message) || err);
            }
        });
    }
    loadSpamCursor() {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                yield this.ensureSpamCursorColumns();
                let configRecord = null;
                try {
                    configRecord = yield prisma.email_configurations.findFirst({
                        where: this.configId
                            ? { id: this.configId }
                            : { log_inst: this.logInst, is_active: { not: false } },
                        select: {
                            id: true,
                            spam_folder: true,
                            spam_last_uid: true,
                            spam_uid_validity: true,
                        },
                    });
                }
                catch (prismaErr) {
                    console.warn("⚠️ Prisma select(spam_last_uid) failed, falling back to raw SQL:", (prismaErr === null || prismaErr === void 0 ? void 0 : prismaErr.message) || prismaErr);
                    const rows = this.configId
                        ? yield prisma.$queryRaw `SELECT TOP 1 id, spam_folder, spam_last_uid, spam_uid_validity FROM email_configurations WHERE id = ${this.configId}`
                        : yield prisma.$queryRaw `SELECT TOP 1 id, spam_folder, spam_last_uid, spam_uid_validity FROM email_configurations WHERE log_inst = ${this.logInst} AND (is_active IS NULL OR is_active = 1)`;
                    configRecord = (rows === null || rows === void 0 ? void 0 : rows[0]) || null;
                }
                if ((configRecord === null || configRecord === void 0 ? void 0 : configRecord.id) && !this.configId) {
                    this.configId = configRecord.id;
                }
                this.savedSpamFolder = ((_a = configRecord === null || configRecord === void 0 ? void 0 : configRecord.spam_folder) === null || _a === void 0 ? void 0 : _a.trim()) || null;
                this.spamUidValidity = Number((configRecord === null || configRecord === void 0 ? void 0 : configRecord.spam_uid_validity) || 0);
                this.spamLastUid =
                    (configRecord === null || configRecord === void 0 ? void 0 : configRecord.spam_last_uid) && configRecord.spam_last_uid > 0
                        ? Number(configRecord.spam_last_uid)
                        : 0;
                this.spamCursorLoaded = true;
                this.lastSpamError = null;
                if (this.spamLastUid > 0) {
                    console.log(`📥 Loaded spamLastUid from email_configurations: ${this.spamLastUid} (folder: ${this.savedSpamFolder || "unknown"}, uidValidity: ${this.spamUidValidity})`);
                }
                else {
                    console.log("📥 No spamLastUid in email_configurations yet; will initialize when Spam folder opens");
                }
            }
            catch (err) {
                console.error("❌ Error loading spam cursor from email_configurations:", err);
                this.lastSpamError = `loadSpamCursor: ${(err === null || err === void 0 ? void 0 : err.message) || err}`;
                this.spamCursorLoaded = false;
            }
        });
    }
    saveSpamCursor(newUid, newUidValidity, folderName) {
        return __awaiter(this, void 0, void 0, function* () {
            this.spamLastUid = newUid;
            if (newUidValidity !== undefined) {
                this.spamUidValidity = newUidValidity;
            }
            if (folderName !== undefined) {
                this.savedSpamFolder = folderName;
            }
            try {
                yield this.ensureSpamCursorColumns();
                const data = {
                    spam_last_uid: newUid,
                    updated_at: new Date(),
                };
                if (newUidValidity !== undefined) {
                    data.spam_uid_validity = BigInt(newUidValidity);
                }
                if (folderName !== undefined) {
                    data.spam_folder = folderName.slice(0, 255);
                }
                try {
                    if (this.configId) {
                        yield prisma.email_configurations.update({
                            where: { id: this.configId },
                            data,
                        });
                    }
                    else {
                        yield prisma.email_configurations.updateMany({
                            where: { log_inst: this.logInst },
                            data,
                        });
                    }
                }
                catch (prismaErr) {
                    console.warn("⚠️ Prisma update(spam_last_uid) failed, falling back to raw SQL:", (prismaErr === null || prismaErr === void 0 ? void 0 : prismaErr.message) || prismaErr);
                    const now = new Date();
                    const validityVal = newUidValidity !== undefined ? BigInt(newUidValidity) : this.spamUidValidity;
                    const folderVal = folderName !== undefined ? folderName.slice(0, 255) : this.savedSpamFolder;
                    if (this.configId) {
                        yield prisma.$executeRaw `UPDATE email_configurations SET spam_last_uid = ${newUid}, spam_uid_validity = ${BigInt(validityVal)}, spam_folder = ${folderVal}, updated_at = ${now} WHERE id = ${this.configId}`;
                    }
                    else {
                        yield prisma.$executeRaw `UPDATE email_configurations SET spam_last_uid = ${newUid}, spam_uid_validity = ${BigInt(validityVal)}, spam_folder = ${folderVal}, updated_at = ${now} WHERE log_inst = ${this.logInst}`;
                    }
                }
                console.log(`💾 Saved spamLastUid to email_configurations: ${this.spamLastUid} (folder: ${this.savedSpamFolder || "unknown"}, uidValidity: ${this.spamUidValidity})`);
            }
            catch (err) {
                console.error("❌ Error saving spam cursor to email_configurations:", err);
                this.lastSpamError = `saveSpamCursor: ${(err === null || err === void 0 ? void 0 : err.message) || err}`;
            }
        });
    }
    getBoxesWithTimeout(timeoutMs = 15000) {
        return new Promise((resolve, reject) => {
            if (!this.imap) {
                reject(new Error("IMAP not initialized"));
                return;
            }
            let settled = false;
            const timer = setTimeout(() => {
                if (settled)
                    return;
                settled = true;
                reject(new Error(`IMAP getBoxes timed out after ${timeoutMs / 1000}s`));
            }, timeoutMs);
            this.imap.getBoxes((err, boxes) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                if (err) {
                    reject(err);
                    return;
                }
                resolve(boxes);
            });
        });
    }
    collectSelectableBoxes(boxes, parentPath = "", parentDelimiter = "/") {
        const collected = [];
        if (!boxes || typeof boxes !== "object")
            return collected;
        for (const [name, box] of Object.entries(boxes)) {
            if (!box || typeof box !== "object")
                continue;
            const delimiter = typeof box.delimiter === "string" && box.delimiter.length > 0
                ? box.delimiter
                : parentDelimiter || "/";
            const fullPath = parentPath ? `${parentPath}${parentDelimiter}${name}` : name;
            const attribs = Array.isArray(box.attribs)
                ? box.attribs.map((a) => String(a).toLowerCase())
                : [];
            const isNoSelect = attribs.includes("\\noselect");
            if (!isNoSelect) {
                collected.push({
                    path: fullPath,
                    leafName: name,
                    attribs,
                });
            }
            if (box.children && typeof box.children === "object") {
                collected.push(...this.collectSelectableBoxes(box.children, fullPath, delimiter));
            }
        }
        return collected;
    }
    discoverSpamFolder() {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            const configuredOverride = ((_a = process.env.IMAP_SPAM_FOLDER) === null || _a === void 0 ? void 0 : _a.trim()) || "";
            let resolved = null;
            try {
                const boxes = yield this.getBoxesWithTimeout();
                const selectable = this.collectSelectableBoxes(boxes);
                if (configuredOverride) {
                    const overrideLower = configuredOverride.toLowerCase();
                    const exactMatch = selectable.find((b) => b.path.toLowerCase() === overrideLower);
                    resolved = exactMatch ? exactMatch.path : configuredOverride;
                }
                else {
                    // Prefer RFC 6154 SPECIAL-USE \Junk attribute (works for Gmail, localized Gmail, Exchange, Dovecot, etc.)
                    const specialUseMatches = selectable.filter((b) => b.attribs.includes("\\junk"));
                    if (specialUseMatches.length > 0) {
                        resolved = specialUseMatches[0].path;
                    }
                    else {
                        for (const candidate of SimpleEmailTicketSystem.SPAM_FOLDER_FALLBACKS) {
                            const byPath = selectable.find((b) => b.path.toLowerCase() === candidate);
                            if (byPath) {
                                resolved = byPath.path;
                                break;
                            }
                        }
                        if (!resolved) {
                            for (const candidate of SimpleEmailTicketSystem.SPAM_FOLDER_FALLBACKS) {
                                const byLeaf = selectable.find((b) => b.leafName.toLowerCase() === candidate);
                                if (byLeaf) {
                                    resolved = byLeaf.path;
                                    break;
                                }
                            }
                        }
                    }
                }
            }
            catch (err) {
                if (configuredOverride) {
                    console.warn(`⚠️ IMAP getBoxes failed (${(err === null || err === void 0 ? void 0 : err.message) || err}); using configured IMAP_SPAM_FOLDER="${configuredOverride}"`);
                    resolved = configuredOverride;
                }
                else {
                    console.warn("⚠️ Could not list IMAP folders to locate Spam folder:", (err === null || err === void 0 ? void 0 : err.message) || err);
                    this.lastSpamError = `discoverSpamFolder: ${(err === null || err === void 0 ? void 0 : err.message) || err}`;
                    this.spamFolderResolved = false;
                    this.spamFolderNextDiscoveryAt =
                        Date.now() + SimpleEmailTicketSystem.SPAM_REDISCOVERY_INTERVAL_MS;
                    return null;
                }
            }
            this.spamFolderResolved = true;
            this.spamFolderName = resolved;
            if (!resolved) {
                this.spamFolderNextDiscoveryAt =
                    Date.now() + SimpleEmailTicketSystem.SPAM_REDISCOVERY_INTERVAL_MS;
                console.warn("⚠️ No Spam/Junk folder found on IMAP server. Set IMAP_SPAM_FOLDER to configure it explicitly.");
                return null;
            }
            this.spamFolderNextDiscoveryAt = 0;
            if (this.savedSpamFolder &&
                this.savedSpamFolder.toLowerCase() !== resolved.toLowerCase()) {
                console.warn(`⚠️ Spam folder changed (${this.savedSpamFolder} -> ${resolved}). Resetting spam UID cursor.`);
                this.spamProcessedUids.clear();
                this.spamFailedUidAttempts.clear();
                this.spamLastUid = 0;
                this.spamUidValidity = 0;
            }
            console.log(`🛡️ Monitoring Spam/Junk folder: "${resolved}"`);
            return resolved;
        });
    }
    reopenInboxSilently() {
        return new Promise((resolve) => {
            if (!this.imap || this.isStopped || !this.isConnected) {
                this.activeMailbox = "INBOX";
                resolve();
                return;
            }
            let settled = false;
            const timer = setTimeout(() => {
                if (settled)
                    return;
                settled = true;
                console.warn("⚠️ Re-opening INBOX after Spam check timed out");
                resolve();
            }, 15000);
            this.imap.openBox("INBOX", true, (err) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                if (err) {
                    console.warn("⚠️ Failed to re-open INBOX after Spam check:", err);
                }
                else {
                    this.activeMailbox = "INBOX";
                }
                resolve();
            });
        });
    }
    openInbox() {
        return new Promise((resolve, reject) => {
            if (!this.imap) {
                reject(new Error("IMAP not initialized"));
                return;
            }
            this.imap.openBox("INBOX", true, (err, box) => __awaiter(this, void 0, void 0, function* () {
                var _a;
                if (err) {
                    console.error("❌ Failed to open inbox:", err);
                    return reject(err);
                }
                try {
                    console.log(`📬 Inbox opened: total=${box.messages.total} unseen=${box.messages.unseen || 0} uidnext=${box.uidnext} uidvalidity=${box.uidvalidity}`);
                    if (((_a = this.imap) === null || _a === void 0 ? void 0 : _a.serverSupports) && this.imap.serverSupports("IDLE")) {
                        this.isIdleSupported = true;
                        console.log("✅ IMAP IDLE active (with 60s fallback polling)");
                    }
                    else {
                        console.log("⚠️ IMAP IDLE not supported, using polling only");
                    }
                    const boxUidValidity = Number(box.uidvalidity) || 0;
                    const skipBacklogOnInit = process.env.EMAIL_SKIP_BACKLOG_ON_INIT !== "false";
                    if (this.uidValidity > 0 && boxUidValidity !== this.uidValidity) {
                        const baselineUid = skipBacklogOnInit
                            ? Math.max(0, box.uidnext - 1)
                            : 0;
                        console.warn(`⚠️ IMAP UIDVALIDITY changed (${this.uidValidity} -> ${boxUidValidity}). Setting lastUid to ${baselineUid}.`);
                        yield this.saveLastUid(baselineUid, boxUidValidity);
                    }
                    else if (this.uidValidity === 0 && boxUidValidity > 0 && this.lastUid > 0) {
                        yield this.saveLastUid(this.lastUid, boxUidValidity);
                    }
                    if (this.lastUid === 0) {
                        const initialUid = Math.max(0, box.uidnext - 1);
                        yield this.saveLastUid(initialUid, boxUidValidity || undefined);
                        console.log(`📝 Initial lastUid set to ${this.lastUid} (skipping historical emails)`);
                    }
                    resolve({ uidnext: box.uidnext, uidvalidity: boxUidValidity });
                }
                catch (boxErr) {
                    reject(boxErr);
                }
            }));
        });
    }
    setupEmailListeners() {
        if (!this.imap)
            return;
        console.log("👂 Setting up email listeners...");
        this.imap.on("mail", (numNewMsgs) => {
            this.lastMailEventAt = new Date().toISOString();
            console.log(`📧 Mail event triggered (${this.activeMailbox}): ${numNewMsgs} new email(s)`);
            if (this.activeMailbox === "SPAM") {
                if (!this.isFetching) {
                    this.fetchNewEmails({ includeSpam: true }).catch((err) => console.error("❌ Spam mail event fetch error:", err));
                }
                else {
                    this.pendingSpamFetch = true;
                }
                return;
            }
            if (!this.isFetching) {
                this.fetchNewEmails({ includeSpam: false }).catch((err) => console.error("❌ Mail event fetch error:", err));
            }
            else {
                this.pendingFetch = true;
            }
        });
        console.log("✅ Email listeners configured for immediate IDLE push");
    }
    startPolling(intervalMs = 30000) {
        this.stopPolling();
        console.log(`🔄 Starting fallback polling every ${intervalMs / 1000} seconds...`);
        this.pollingInterval = setInterval(() => {
            this.lastPollAt = new Date().toISOString();
            const shouldCheckSpam = this.isSpamFetchEnabled();
            if (!this.isFetching) {
                this.fetchNewEmails({ includeSpam: shouldCheckSpam }).catch((err) => console.error("❌ Polling fetch error:", err));
            }
            else if (shouldCheckSpam) {
                this.pendingSpamFetch = true;
            }
        }, intervalMs);
    }
    stopPolling() {
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
            this.pollingInterval = null;
            console.log("⏹️ Polling stopped");
        }
        if (this.mailEventTimeout) {
            clearTimeout(this.mailEventTimeout);
            this.mailEventTimeout = null;
        }
    }
    fetchNewEmails(options) {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.imap || this.isStopped)
                return;
            const includeSpam = Boolean(options === null || options === void 0 ? void 0 : options.includeSpam);
            if (this.isFetching) {
                this.pendingFetch = true;
                if (includeSpam) {
                    this.pendingSpamFetch = true;
                }
                return;
            }
            this.isFetching = true;
            try {
                yield this.fetchMailboxEmails("INBOX", "INBOX", options === null || options === void 0 ? void 0 : options.prefetchedBox);
                if (includeSpam && this.isSpamFetchEnabled() && !this.isStopped) {
                    yield this.fetchSpamEmails();
                }
            }
            catch (error) {
                console.error("❌ Error in fetchNewEmails:", error);
            }
            finally {
                if (this.activeMailbox !== "INBOX" &&
                    this.imap &&
                    this.isConnected &&
                    !this.isStopped) {
                    yield this.reopenInboxSilently();
                }
                this.isFetching = false;
            }
            if ((this.pendingFetch || this.pendingSpamFetch) && !this.isStopped) {
                const runSpam = this.pendingSpamFetch && this.isSpamFetchEnabled();
                console.log(runSpam
                    ? "🔄 Executing pending fetch (INBOX + Spam)..."
                    : "🔄 Executing pending fetch...");
                this.pendingFetch = false;
                this.pendingSpamFetch = false;
                yield this.fetchNewEmails({ includeSpam: runSpam });
            }
        });
    }
    fetchSpamEmails() {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.imap || this.isStopped || !this.isSpamFetchEnabled())
                return;
            this.lastSpamPollAt = new Date().toISOString();
            if (!this.spamCursorLoaded) {
                yield this.loadSpamCursor();
                if (!this.spamCursorLoaded) {
                    return;
                }
            }
            const now = Date.now();
            if (!this.spamFolderResolved ||
                (!this.spamFolderName &&
                    this.spamFolderNextDiscoveryAt > 0 &&
                    now >= this.spamFolderNextDiscoveryAt)) {
                yield this.discoverSpamFolder();
            }
            if (!this.spamFolderName) {
                return;
            }
            try {
                yield this.fetchMailboxEmails(this.spamFolderName, "SPAM");
                this.lastSpamError = null;
            }
            catch (spamErr) {
                const message = (spamErr === null || spamErr === void 0 ? void 0 : spamErr.message) || String(spamErr);
                this.lastSpamError = message;
                console.error(`❌ Error fetching Spam folder "${this.spamFolderName}" (INBOX unaffected):`, message);
                // Re-discover on the next backoff interval in case the folder was renamed or deleted
                this.spamFolderResolved = false;
                this.spamFolderName = null;
                this.spamFolderNextDiscoveryAt =
                    Date.now() + SimpleEmailTicketSystem.SPAM_REDISCOVERY_INTERVAL_MS;
            }
        });
    }
    fetchMailboxEmails(folderName, mailboxKind, prefetchedBox) {
        const isSpam = mailboxKind === "SPAM";
        const getLastUid = () => (isSpam ? this.spamLastUid : this.lastUid);
        const getUidValidity = () => isSpam ? this.spamUidValidity : this.uidValidity;
        const processedSet = isSpam ? this.spamProcessedUids : this.processedUids;
        const failedAttempts = isSpam
            ? this.spamFailedUidAttempts
            : this.failedUidAttempts;
        const saveCursor = (uid, validity) => isSpam
            ? this.saveSpamCursor(uid, validity, folderName)
            : this.saveLastUid(uid, validity);
        return new Promise((resolve, reject) => {
            let settled = false;
            const finishResolve = () => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(fetchTimeout);
                resolve();
            };
            const finishReject = (err) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(fetchTimeout);
                reject(err);
            };
            const fetchTimeout = setTimeout(() => {
                finishReject(new Error(`IMAP fetch (${folderName}) timed out after 120s`));
            }, 120000);
            const handleBox = (boxUidNext, boxUidValidity) => __awaiter(this, void 0, void 0, function* () {
                try {
                    const skipBacklog = process.env.EMAIL_SKIP_BACKLOG_ON_INIT !== "false";
                    const currentValidity = getUidValidity();
                    if (currentValidity > 0 && boxUidValidity !== currentValidity) {
                        const resetUid = skipBacklog ? Math.max(0, boxUidNext - 1) : 0;
                        console.warn(`⚠️ IMAP UIDVALIDITY changed for ${folderName} (${currentValidity} -> ${boxUidValidity}). Setting cursor to ${resetUid}.`);
                        processedSet.clear();
                        failedAttempts.clear();
                        yield saveCursor(resetUid, boxUidValidity);
                    }
                    const currentUidNext = Math.max(0, boxUidNext - 1);
                    const lastUid = getLastUid();
                    if (lastUid === 0 && skipBacklog) {
                        if (currentUidNext > 0) {
                            console.log(`📝 Skipping historical backlog in ${folderName} up to UID ${currentUidNext}`);
                            yield saveCursor(currentUidNext, boxUidValidity || undefined);
                        }
                        else if (boxUidValidity > 0 && getUidValidity() === 0) {
                            yield saveCursor(0, boxUidValidity);
                        }
                        finishResolve();
                        return;
                    }
                    if (isSpam &&
                        boxUidValidity > 0 &&
                        (getUidValidity() === 0 || this.savedSpamFolder !== folderName)) {
                        yield saveCursor(lastUid, boxUidValidity);
                    }
                    if (currentUidNext <= lastUid) {
                        finishResolve();
                        return;
                    }
                    // Cap batch size so a large backlog never spikes memory or blocks polling
                    const maxBatch = 50;
                    const targetEndUid = Math.min(currentUidNext, lastUid + maxBatch);
                    if (targetEndUid < currentUidNext) {
                        if (isSpam) {
                            this.pendingSpamFetch = true;
                        }
                        else {
                            this.pendingFetch = true;
                        }
                    }
                    const uidRange = `${lastUid + 1}:${targetEndUid}`;
                    if (!this.imap) {
                        finishReject(new Error("IMAP disconnected"));
                        return;
                    }
                    if (isSpam) {
                        console.log(`🛡️ Checking Spam folder "${folderName}" UID range ${uidRange}`);
                    }
                    const fetcher = this.imap.fetch(uidRange, {
                        bodies: "",
                    });
                    const messagePromises = [];
                    fetcher.on("message", (msg, seqno) => {
                        // Synchronously attach IMAP message stream listeners before p-limit schedules async work
                        const capturePromise = this.captureEmailMessage(msg, seqno);
                        messagePromises.push(capturePromise.then((captured) => emailBatchLimit(() => this.processCapturedEmail(captured, seqno, mailboxKind))));
                    });
                    fetcher.once("error", (fetchErr) => {
                        console.error(`❌ Fetch error (${folderName}):`, fetchErr);
                        finishReject(fetchErr);
                    });
                    fetcher.once("end", () => __awaiter(this, void 0, void 0, function* () {
                        try {
                            const latestSavedUid = getLastUid();
                            if (messagePromises.length === 0) {
                                // Messages in range may have been deleted/expunged in mailbox; advance cursor so we don't loop forever
                                if (targetEndUid > latestSavedUid) {
                                    yield saveCursor(targetEndUid, boxUidValidity || undefined);
                                }
                                finishResolve();
                                return;
                            }
                            const results = yield Promise.all(messagePromises);
                            const missingUidFailures = results.filter((r) => r.uid === null && !r.ok);
                            const sorted = results
                                .filter((r) => r.uid !== null)
                                .sort((a, b) => a.uid - b.uid);
                            let newLastUid = latestSavedUid;
                            let allSucceeded = missingUidFailures.length === 0;
                            for (const r of sorted) {
                                const uid = r.uid;
                                if (r.ok) {
                                    failedAttempts.delete(uid);
                                    if (uid > newLastUid) {
                                        newLastUid = uid;
                                    }
                                    continue;
                                }
                                const attempts = (failedAttempts.get(uid) || 0) + 1;
                                failedAttempts.set(uid, attempts);
                                if (attempts >= SimpleEmailTicketSystem.MAX_UID_RETRIES) {
                                    console.error(`⏭️ Skipping ${folderName} email UID ${uid} after ${attempts} failed attempts so newer emails are not blocked`);
                                    failedAttempts.delete(uid);
                                    if (uid > newLastUid) {
                                        newLastUid = uid;
                                    }
                                    continue;
                                }
                                console.warn(`⚠️ Will retry ${folderName} email UID ${uid} (attempt ${attempts}/${SimpleEmailTicketSystem.MAX_UID_RETRIES})`);
                                allSucceeded = false;
                                break;
                            }
                            if (allSucceeded && targetEndUid > newLastUid) {
                                newLastUid = targetEndUid;
                            }
                            if (newLastUid > latestSavedUid) {
                                yield saveCursor(newLastUid, boxUidValidity || undefined);
                            }
                        }
                        catch (endErr) {
                            console.error(`❌ Error finalizing email batch (${folderName}):`, endErr);
                        }
                        finally {
                            finishResolve();
                        }
                    }));
                }
                catch (innerErr) {
                    finishReject(innerErr);
                }
            });
            if (prefetchedBox && !isSpam) {
                this.activeMailbox = "INBOX";
                void handleBox(prefetchedBox.uidnext, prefetchedBox.uidvalidity);
                return;
            }
            if (!this.imap) {
                finishReject(new Error("IMAP not initialized"));
                return;
            }
            this.activeMailbox = mailboxKind;
            this.imap.openBox(folderName, true, (err, box) => {
                if (err) {
                    console.error(`❌ Error opening mailbox "${folderName}":`, err);
                    if (isSpam) {
                        this.activeMailbox = "INBOX";
                    }
                    finishReject(err);
                    return;
                }
                this.activeMailbox = mailboxKind;
                void handleBox(box.uidnext, Number(box.uidvalidity) || 0);
            });
        });
    }
    captureEmailMessage(msg, seqno) {
        return new Promise((resolve) => {
            const chunks = [];
            let messageUid = null;
            let imapInternalDate = undefined;
            let hasBody = false;
            let bodyEnded = false;
            let msgEnded = false;
            let settled = false;
            const tryResolve = (err) => {
                if (settled)
                    return;
                if (err) {
                    settled = true;
                    resolve({
                        uid: messageUid,
                        internalDate: imapInternalDate,
                        rawBuffer: null,
                        error: err,
                    });
                    return;
                }
                if (msgEnded && (!hasBody || bodyEnded)) {
                    settled = true;
                    resolve({
                        uid: messageUid,
                        internalDate: imapInternalDate,
                        rawBuffer: hasBody ? Buffer.concat(chunks) : null,
                    });
                }
            };
            msg.once("attributes", (attrs) => {
                if (attrs === null || attrs === void 0 ? void 0 : attrs.uid) {
                    messageUid = Number(attrs.uid);
                }
                if (attrs === null || attrs === void 0 ? void 0 : attrs.date) {
                    imapInternalDate = new Date(attrs.date);
                }
            });
            msg.on("body", (stream) => {
                hasBody = true;
                stream.on("data", (chunk) => {
                    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
                });
                stream.once("error", (streamErr) => tryResolve(streamErr));
                stream.once("end", () => {
                    bodyEnded = true;
                    tryResolve();
                });
            });
            msg.once("error", (err) => {
                console.error(`❌ Message stream error #${seqno} (UID: ${messageUid}):`, err);
                tryResolve(err);
            });
            msg.once("end", () => {
                msgEnded = true;
                tryResolve();
            });
        });
    }
    processCapturedEmail(captured_1, seqno_1) {
        return __awaiter(this, arguments, void 0, function* (captured, seqno, mailboxKind = "INBOX") {
            const { uid: messageUid, internalDate: imapInternalDate, rawBuffer, error } = captured;
            const processedSet = mailboxKind === "SPAM" ? this.spamProcessedUids : this.processedUids;
            if (error || !rawBuffer || rawBuffer.length === 0) {
                console.error(`❌ Incomplete ${mailboxKind} email payload for #${seqno} (UID: ${messageUid}) — will retry`, error || "empty body");
                return { uid: messageUid, ok: false };
            }
            try {
                if (imapInternalDate && this.isBeforeStartCutoff(imapInternalDate)) {
                    console.log(`⏭️ Skipping back email in ${mailboxKind} #${seqno} (UID: ${messageUid}, date: ${imapInternalDate.toISOString()})`);
                    return { uid: messageUid, ok: true };
                }
                if (messageUid !== null && processedSet.has(messageUid)) {
                    return { uid: messageUid, ok: true };
                }
                const parsedEmail = (yield (0, mailparser_1.simpleParser)(rawBuffer));
                if (imapInternalDate) {
                    parsedEmail.internalDate = imapInternalDate;
                }
                yield this.handleParsedEmail(parsedEmail, mailboxKind);
                if (messageUid !== null) {
                    if (processedSet.size > 500) {
                        processedSet.clear();
                    }
                    processedSet.add(messageUid);
                }
                return { uid: messageUid, ok: true };
            }
            catch (err) {
                console.error(`❌ Error processing ${mailboxKind} email #${seqno} (UID: ${messageUid}):`, err);
                return { uid: messageUid, ok: false };
            }
        });
    }
    isSenderAllowed(senderEmail) {
        return (0, emailWhitelist_1.isEmailAllowed)(senderEmail);
    }
    getHeaderValues(headers, name) {
        if (!headers || typeof headers.get !== "function")
            return [];
        const raw = headers.get(name);
        if (raw === undefined || raw === null)
            return [];
        const items = Array.isArray(raw) ? raw : [raw];
        return items
            .map((item) => {
            var _a, _b;
            if (typeof item === "string")
                return item;
            if (typeof item === "object" && item !== null) {
                return String((_b = (_a = item.text) !== null && _a !== void 0 ? _a : item.value) !== null && _b !== void 0 ? _b : "");
            }
            return String(item);
        })
            .map((v) => v.trim().toLowerCase())
            .filter(Boolean);
    }
    extractEmailsFromValue(value, out) {
        if (!value)
            return;
        if (typeof value === "string") {
            const matches = value.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi);
            if (matches) {
                for (const match of matches) {
                    out.add(match.toLowerCase());
                }
            }
            return;
        }
        if (Array.isArray(value)) {
            for (const item of value) {
                this.extractEmailsFromValue(item, out);
            }
            return;
        }
        if (typeof value === "object") {
            if (typeof value.address === "string") {
                out.add(value.address.trim().toLowerCase());
            }
            if (Array.isArray(value.value)) {
                this.extractEmailsFromValue(value.value, out);
            }
            if (typeof value.text === "string") {
                this.extractEmailsFromValue(value.text, out);
            }
        }
    }
    isSupportMailboxAddress(email) {
        if (!email || typeof email !== "string")
            return false;
        const normalized = email.trim().toLowerCase();
        if (!normalized)
            return false;
        if (this.supportEmails.has(normalized))
            return true;
        const atIdx = normalized.indexOf("@");
        if (atIdx <= 0)
            return false;
        const localPart = normalized.slice(0, atIdx);
        const domain = normalized.slice(atIdx + 1);
        const plusIdx = localPart.indexOf("+");
        if (plusIdx > 0) {
            return this.supportEmails.has(`${localPart.slice(0, plusIdx)}@${domain}`);
        }
        return false;
    }
    extractListHeaderCandidates(headers) {
        const listIds = [];
        const listPostEmails = new Set();
        if (!headers || typeof headers.get !== "function") {
            return { listIds, listPostEmails };
        }
        // Standard raw headers (in case headers weren't folded by mailparser)
        for (const raw of this.getHeaderValues(headers, "list-id")) {
            const bracketed = raw.match(/<([^>]+)>/g);
            const tokens = (bracketed
                ? bracketed.map((t) => t.slice(1, -1))
                : raw.split(/\s+/))
                .map((t) => t.trim().toLowerCase())
                .filter(Boolean);
            listIds.push(...tokens);
        }
        this.extractEmailsFromValue(headers.get("list-post"), listPostEmails);
        // mailparser folds List-Id / List-Post into a structured "list" header object
        // e.g. { id: { name: "SAP Support", id: "sapsupport.doubleclick.co.tz" }, post: { mail: "sapsupport@doubleclick.co.tz" } }
        const listObj = headers.get("list");
        if (listObj && typeof listObj === "object") {
            const listIdEntry = listObj.id;
            if (typeof listIdEntry === "string" && listIdEntry.trim()) {
                listIds.push(listIdEntry.trim().toLowerCase());
            }
            else if (listIdEntry && typeof listIdEntry === "object") {
                if (typeof listIdEntry.id === "string" && listIdEntry.id.trim()) {
                    listIds.push(listIdEntry.id.trim().toLowerCase());
                }
                if (typeof listIdEntry.name === "string" && listIdEntry.name.trim()) {
                    listIds.push(listIdEntry.name.trim().toLowerCase());
                }
                if (typeof listIdEntry.text === "string" && listIdEntry.text.trim()) {
                    listIds.push(listIdEntry.text.trim().toLowerCase());
                }
            }
            const listPostEntry = listObj.post;
            if (listPostEntry) {
                if (typeof listPostEntry === "object" && typeof listPostEntry.mail === "string") {
                    listPostEmails.add(listPostEntry.mail.trim().toLowerCase());
                }
                this.extractEmailsFromValue(listPostEntry, listPostEmails);
            }
        }
        return { listIds, listPostEmails };
    }
    extractListIdMatchesSupport(headers) {
        if (!headers || typeof headers.get !== "function" || this.supportEmails.size === 0) {
            return false;
        }
        const { listIds, listPostEmails } = this.extractListHeaderCandidates(headers);
        const supportListIds = new Set(Array.from(this.supportEmails)
            .filter((addr) => addr.includes("@"))
            .map((addr) => addr.replace("@", ".")));
        for (const token of listIds) {
            if (supportListIds.has(token) || this.isSupportMailboxAddress(token)) {
                return true;
            }
        }
        for (const addr of listPostEmails) {
            if (this.isSupportMailboxAddress(addr)) {
                return true;
            }
        }
        return false;
    }
    isSupportGroupDelivery(email) {
        if (this.supportEmails.size === 0)
            return false;
        const headers = email.headers;
        if (!headers || typeof headers.get !== "function")
            return false;
        if (this.extractListIdMatchesSupport(headers)) {
            return true;
        }
        const groupHeaders = ["x-beenthere", "mailing-list", "list-post", "sender"];
        const addresses = new Set();
        for (const headerName of groupHeaders) {
            this.extractEmailsFromValue(headers.get(headerName), addresses);
        }
        for (const addr of addresses) {
            if (this.isSupportMailboxAddress(addr)) {
                return true;
            }
        }
        return false;
    }
    extractAddressEntries(value, out) {
        if (!value)
            return;
        if (typeof value === "string") {
            const emailMatches = value.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi);
            if (emailMatches) {
                const cleanedText = value.trim();
                for (const match of emailMatches) {
                    let name = "";
                    if (emailMatches.length === 1) {
                        const angleIdx = cleanedText.indexOf("<");
                        if (angleIdx > 0) {
                            name = cleanedText
                                .slice(0, angleIdx)
                                .trim()
                                .replace(/^["']+|["']+$/g, "");
                        }
                    }
                    out.push({ address: match.toLowerCase(), name: name || undefined });
                }
            }
            return;
        }
        if (Array.isArray(value)) {
            for (const item of value) {
                this.extractAddressEntries(item, out);
            }
            return;
        }
        if (typeof value === "object") {
            if (typeof value.address === "string") {
                out.push({
                    address: value.address.trim().toLowerCase(),
                    name: typeof value.name === "string" && value.name.trim()
                        ? value.name.trim()
                        : undefined,
                });
            }
            if (Array.isArray(value.value)) {
                this.extractAddressEntries(value.value, out);
            }
            if (typeof value.text === "string" && !value.address && !Array.isArray(value.value)) {
                this.extractAddressEntries(value.text, out);
            }
        }
    }
    cleanGroupRewrittenName(rawName) {
        const trimmed = (rawName || "").trim();
        if (!trimmed)
            return "";
        const viaMatch = trimmed.match(/^["']?(.+?)["']?\s+via\s+.+$/i);
        if (viaMatch === null || viaMatch === void 0 ? void 0 : viaMatch[1]) {
            return viaMatch[1].trim().replace(/^["']+|["']+$/g, "");
        }
        return trimmed.replace(/^["']+|["']+$/g, "");
    }
    resolveSender(email) {
        var _a, _b, _c;
        const rawFrom = (_b = (_a = email.from) === null || _a === void 0 ? void 0 : _a.value) === null || _b === void 0 ? void 0 : _b[0];
        const rawFromEmail = ((rawFrom === null || rawFrom === void 0 ? void 0 : rawFrom.address) || "").trim().toLowerCase();
        const rawFromName = ((rawFrom === null || rawFrom === void 0 ? void 0 : rawFrom.name) || "").trim();
        if (!rawFromEmail) {
            return { email: "", name: rawFromName };
        }
        if (!this.isSupportMailboxAddress(rawFromEmail)) {
            return { email: rawFromEmail, name: rawFromName };
        }
        // Google Groups rewrites From: to "<group@domain>" (e.g. "'Alice' via SAP Support <sapsupport@...>")
        // for external senders with strict DMARC policies, putting the real sender in X-Original-Sender / Reply-To.
        const headers = email.headers;
        const hasOriginalSenderHeaders = headers &&
            typeof headers.get === "function" &&
            (headers.has("x-original-sender") ||
                headers.has("x-original-from") ||
                headers.has("x-google-original-from"));
        const hasGroupRewriteSignal = Boolean(hasOriginalSenderHeaders) ||
            this.isSupportGroupDelivery(email) ||
            /\bvia\b/i.test(rawFromName);
        if (!hasGroupRewriteSignal) {
            return { email: rawFromEmail, name: rawFromName };
        }
        const candidates = [];
        if (headers && typeof headers.get === "function") {
            this.extractAddressEntries(headers.get("x-original-sender"), candidates);
            this.extractAddressEntries(headers.get("x-original-from"), candidates);
            this.extractAddressEntries(headers.get("x-google-original-from"), candidates);
        }
        this.extractAddressEntries(email.replyTo, candidates);
        if (headers && typeof headers.get === "function") {
            this.extractAddressEntries(headers.get("reply-to"), candidates);
        }
        const original = candidates.find((entry) => Boolean(entry.address) && !this.isSupportMailboxAddress(entry.address));
        if (!(original === null || original === void 0 ? void 0 : original.address)) {
            return { email: rawFromEmail, name: rawFromName };
        }
        const matchingName = (_c = candidates.find((entry) => entry.address === original.address && Boolean(entry.name))) === null || _c === void 0 ? void 0 : _c.name;
        const resolvedName = matchingName ||
            this.cleanGroupRewrittenName(rawFromName) ||
            original.address.split("@")[0];
        return {
            email: original.address,
            name: resolvedName,
        };
    }
    isAddressedToSupportEmail(email) {
        if (this.supportEmails.size === 0)
            return false;
        const recipients = new Set();
        this.extractEmailsFromValue(email.to, recipients);
        this.extractEmailsFromValue(email.cc, recipients);
        const headers = email.headers;
        if (headers && typeof headers.get === "function") {
            const recipientHeaders = [
                "to",
                "cc",
                "resent-to",
                "resent-cc",
                "delivered-to",
                "envelope-to",
                "x-envelope-to",
                "x-original-to",
                "x-gm-original-to",
                "x-forwarded-to",
                "x-forwarded-for",
                "x-beenthere",
                "mailing-list",
                "list-post",
            ];
            for (const headerName of recipientHeaders) {
                this.extractEmailsFromValue(headers.get(headerName), recipients);
            }
            if (this.extractListIdMatchesSupport(headers)) {
                return true;
            }
        }
        for (const addr of recipients) {
            if (this.isSupportMailboxAddress(addr)) {
                return true;
            }
        }
        return false;
    }
    getAutoGeneratedOrLoopSkipReason(email, senderEmail) {
        if ((this.supportEmail && senderEmail === this.supportEmail) ||
            this.isSupportMailboxAddress(senderEmail)) {
            return "sender-is-support-mailbox";
        }
        if (/^(mailer-daemon|postmaster|noreply|no-reply|donotreply|do-not-reply|bounces?)@/i.test(senderEmail)) {
            return "automated-sender";
        }
        const messageId = (email.messageId || "").trim();
        if (messageId && SimpleEmailTicketSystem.SYSTEM_MESSAGE_ID_REGEX.test(messageId)) {
            return "system-message-id";
        }
        const headers = email.headers;
        if (headers && typeof headers.get === "function") {
            const systemFlagValues = this.getHeaderValues(headers, "x-dcc-system-email");
            if (systemFlagValues.some((v) => ["true", "1", "yes"].includes(v))) {
                return "header:x-dcc-system-email";
            }
            const systemPresenceHeaders = [
                "x-group-purpose",
                "x-ticket-id",
                "x-ticket-db-id",
                "x-original-message-id",
                "x-zendesk-ticket-id",
                "x-zendesk-id",
            ];
            const matchedSystemHeader = systemPresenceHeaders.find((headerName) => this.getHeaderValues(headers, headerName).length > 0);
            if (matchedSystemHeader) {
                return `header:${matchedSystemHeader}`;
            }
            const autoSubmittedValues = this.getHeaderValues(headers, "auto-submitted");
            if (autoSubmittedValues.some((v) => v !== "no")) {
                return `header:auto-submitted=${autoSubmittedValues.join(",")}`;
            }
            const precedenceValues = this.getHeaderValues(headers, "precedence");
            if (precedenceValues.length > 0) {
                const isSupportGroup = this.isSupportGroupDelivery(email);
                const blockedPrecedence = precedenceValues.find((v) => {
                    if (["bulk", "auto_reply", "junk"].includes(v))
                        return true;
                    // Google Groups tags relayed customer mail with "Precedence: list".
                    if (v === "list")
                        return !isSupportGroup;
                    return false;
                });
                if (blockedPrecedence) {
                    return `header:precedence=${blockedPrecedence}`;
                }
            }
            const autoReplyValues = [
                ...this.getHeaderValues(headers, "x-autoreply"),
                ...this.getHeaderValues(headers, "x-autorespond"),
            ];
            if (autoReplyValues.some((v) => v === "yes")) {
                return "header:auto-reply";
            }
            const returnPathValues = this.getHeaderValues(headers, "return-path");
            if (returnPathValues.includes("<>")) {
                return "header:return-path=<>";
            }
            const contentTypeValues = this.getHeaderValues(headers, "content-type");
            if (contentTypeValues.some((v) => v.includes("delivery-status"))) {
                return "header:delivery-status";
            }
        }
        return null;
    }
    normalizeMessageId(messageId) {
        const trimmed = (messageId || "").trim();
        if (!trimmed)
            return undefined;
        return trimmed.slice(0, 255);
    }
    isUniqueConstraintError(err) {
        if (!err)
            return false;
        if ((err === null || err === void 0 ? void 0 : err.code) === "P2002")
            return true;
        const msg = String((err === null || err === void 0 ? void 0 : err.message) || "");
        return /\b(?:2601|2627)\b/.test(msg) || /duplicate key/i.test(msg);
    }
    acquireMessageLock(tx, normalizedMessageId) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            const digest = crypto_1.default
                .createHash("sha256")
                .update(normalizedMessageId.toLowerCase())
                .digest("hex");
            const resource = `dcc_email_msgid_${digest}`;
            const rows = yield tx.$queryRaw(client_1.Prisma.sql `
      SET NOCOUNT ON;
      DECLARE @result INT;
      EXEC @result = sp_getapplock
        @Resource = ${resource},
        @LockMode = 'Exclusive',
        @LockOwner = 'Transaction',
        @LockTimeout = 8000;
      SELECT @result AS lockResult;
    `);
            const lockResult = Number((_b = (_a = rows === null || rows === void 0 ? void 0 : rows[0]) === null || _a === void 0 ? void 0 : _a.lockResult) !== null && _b !== void 0 ? _b : -999);
            if (!Number.isFinite(lockResult) || lockResult < 0) {
                throw new Error(`Could not acquire email deduplication lock (sp_getapplock=${lockResult})`);
            }
        });
    }
    findDuplicateByMessageId(normalizedMessageId_1) {
        return __awaiter(this, arguments, void 0, function* (normalizedMessageId, db = prisma) {
            var _a;
            if (!normalizedMessageId)
                return null;
            const [existingTicket, existingComment] = yield Promise.all([
                db.tickets.findFirst({
                    where: { original_email_message_id: normalizedMessageId },
                    select: { id: true, ticket_number: true, tags: true, isSpam: true },
                }),
                db.ticket_comments.findFirst({
                    where: { email_message_id: normalizedMessageId },
                    select: {
                        id: true,
                        ticket_id: true,
                        ticket_comments: {
                            select: { ticket_number: true, tags: true, isSpam: true },
                        },
                    },
                }),
            ]);
            if (existingTicket) {
                return {
                    source: "ticket",
                    ticketId: existingTicket.id,
                    ticketNumber: existingTicket.ticket_number,
                    isSpam: (0, ticketTags_1.isSpamFlagged)(existingTicket),
                };
            }
            if (existingComment) {
                return {
                    source: "comment",
                    ticketId: existingComment.ticket_id,
                    ticketNumber: (_a = existingComment.ticket_comments) === null || _a === void 0 ? void 0 : _a.ticket_number,
                    isSpam: (0, ticketTags_1.isSpamFlagged)(existingComment.ticket_comments),
                };
            }
            return null;
        });
    }
    logDuplicateSkip(duplicate, messageId, isFromSpam) {
        const refLabel = duplicate.ticketNumber
            ? `#${duplicate.ticketNumber}`
            : `ID ${duplicate.ticketId}`;
        const origin = isFromSpam
            ? "Spam"
            : duplicate.isSpam
                ? "INBOX (previously ingested from Spam)"
                : "INBOX";
        const kind = duplicate.source === "ticket" ? "ticket" : "reply on ticket";
        console.log(`⏭️ Skipping duplicate ${origin} email already ingested as ${kind} ${refLabel} (Message-ID: ${messageId})`);
    }
    hasSpamHeaders(email) {
        const subject = (email.subject || "").trim();
        if (/^(?:\*{3}\s*spam\s*\*{3}|\[spam\])\s*/i.test(subject)) {
            return true;
        }
        const headers = email.headers;
        if (!headers || typeof headers.get !== "function") {
            return false;
        }
        const xSpamFlag = this.getHeaderValues(headers, "x-spam-flag");
        if (xSpamFlag.some((v) => v === "yes" || v === "true" || v === "1")) {
            return true;
        }
        const xSpamStatus = this.getHeaderValues(headers, "x-spam-status");
        if (xSpamStatus.some((v) => /^yes\b/.test(v))) {
            return true;
        }
        const antispamReport = this.getHeaderValues(headers, "x-forefront-antispam-report");
        if (antispamReport.some((v) => /\b(?:sfv|cat):spm\b/.test(v))) {
            return true;
        }
        const gmLabels = this.getHeaderValues(headers, "x-gm-labels");
        if (gmLabels.some((v) => /(?:^|[\s,])\\?spam(?:$|[\s,])/.test(v))) {
            return true;
        }
        return false;
    }
    handleParsedEmail(email_1) {
        return __awaiter(this, arguments, void 0, function* (email, mailboxKind = "INBOX") {
            var _a, _b;
            const isFromSpam = mailboxKind === "SPAM" || this.hasSpamHeaders(email);
            let lockedMessageKey = null;
            try {
                const effectiveEmailDate = email.internalDate || email.date;
                if (this.isBeforeStartCutoff(effectiveEmailDate)) {
                    console.log(`⏭️ Skipping historical email before ${(_a = this.startFromDate) === null || _a === void 0 ? void 0 : _a.toISOString()} (received: ${effectiveEmailDate === null || effectiveEmailDate === void 0 ? void 0 : effectiveEmailDate.toISOString()})`);
                    return;
                }
                const resolvedSender = this.resolveSender(email);
                const senderEmail = resolvedSender.email;
                if (!senderEmail) {
                    console.error("❌ No sender email found");
                    return;
                }
                const skipReason = this.getAutoGeneratedOrLoopSkipReason(email, senderEmail);
                if (skipReason) {
                    console.log(`⏭️ Skipping auto-generated/loop email (${skipReason}) from: ${senderEmail}, subject="${email.subject || ""}"`);
                    return;
                }
                if (!this.isAddressedToSupportEmail(email)) {
                    console.log(`⏭️ Skipping email not addressed to support mailbox (${Array.from(this.supportEmails).join(", ")}): from=${senderEmail}, subject="${email.subject || ""}"`);
                    return;
                }
                if (!this.isSenderAllowed(senderEmail)) {
                    console.log(`⏭️ Skipping email from non-whitelisted sender: ${senderEmail}, subject="${email.subject || ""}"`);
                    return;
                }
                const messageId = this.normalizeMessageId(email.messageId);
                if (messageId) {
                    const messageLockKey = messageId.toLowerCase();
                    if (this.inFlightMessageIds.has(messageLockKey)) {
                        console.log(`⏭️ Skipping duplicate in-flight ${isFromSpam ? "Spam" : "INBOX"} email (From: ${senderEmail}, Subject: "${email.subject || ""}", Message-ID: ${messageId})`);
                        return;
                    }
                    this.inFlightMessageIds.add(messageLockKey);
                    lockedMessageKey = messageLockKey;
                    const existingDuplicate = yield this.findDuplicateByMessageId(messageId);
                    if (existingDuplicate) {
                        this.logDuplicateSkip(existingDuplicate, messageId, isFromSpam);
                        return;
                    }
                }
                const senderName = resolvedSender.name ||
                    senderEmail.split("@")[0] ||
                    "Unknown Sender";
                const subject = email.subject || "No Subject";
                const bodyText = email.text || "";
                const escapePlainText = (text) => text
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;");
                let body = (typeof email.html === "string" && email.html) ||
                    (email.text ? `<pre>${escapePlainText(email.text)}</pre>` : "");
                const referencesList = Array.isArray(email.references)
                    ? email.references
                    : email.references
                        ? [email.references]
                        : [];
                const candidateThreadIds = [
                    email.inReplyTo,
                    ...referencesList,
                ].filter((id) => Boolean(id));
                const threadId = referencesList[0] || email.inReplyTo || messageId;
                // Look up existing conversation thread and customer (Message-ID deduplication already ran above
                // and is re-checked under an exclusive SQL Server app lock when persisting).
                const [existingTicket, customer] = yield Promise.all([
                    this.findExistingTicket(candidateThreadIds, subject, senderEmail),
                    this.findCustomer(senderEmail),
                ]);
                const hasBase64Images = body.includes("data:image");
                const hasRawAttachments = Boolean((_b = email.attachments) === null || _b === void 0 ? void 0 : _b.length);
                let attachments = [];
                if (hasBase64Images || hasRawAttachments) {
                    const dateKey = new Date().toISOString().slice(0, 10);
                    const senderSlug = (0, blackbaze_1.sanitizeStorageSegment)(senderEmail.split("@")[0], "sender").slice(0, 40);
                    const inboundRef = `${dateKey}_${senderSlug}_${crypto_1.default.randomBytes(4).toString("hex")}`;
                    const attachmentFolder = (existingTicket === null || existingTicket === void 0 ? void 0 : existingTicket.ticket_number)
                        ? (0, blackbaze_1.buildBackblazeFolder)("ticket-comment-attachment", existingTicket.ticket_number)
                        : (0, blackbaze_1.buildBackblazeFolder)("email-inbound-attachment", inboundRef);
                    const inlineFolder = (existingTicket === null || existingTicket === void 0 ? void 0 : existingTicket.ticket_number)
                        ? (0, blackbaze_1.buildBackblazeFolder)("ticket-comment-inline-image", existingTicket.ticket_number)
                        : (0, blackbaze_1.buildBackblazeFolder)("email-inbound-inline-image", inboundRef);
                    const [base64Result, attachmentResult] = yield Promise.all([
                        hasBase64Images
                            ? (0, emailImageExtractor_1.replaceBase64ImagesWithUrls)(body, (existingTicket === null || existingTicket === void 0 ? void 0 : existingTicket.ticket_number) || inboundRef, inlineFolder)
                            : Promise.resolve(null),
                        hasRawAttachments
                            ? this.processEmailAttachments(email, existingTicket === null || existingTicket === void 0 ? void 0 : existingTicket.ticket_number, { attachmentFolder, inlineFolder }, body)
                            : Promise.resolve({ attachments: [], cidUrlMap: {} }),
                    ]);
                    if (base64Result) {
                        body = base64Result.html;
                    }
                    attachments = attachmentResult.attachments;
                    console.log(`📎 Found ${attachments.length} attachment(s)`);
                    // Replace cid: inline image references with uploaded Backblaze URLs
                    for (const [cid, url] of Object.entries(attachmentResult.cidUrlMap)) {
                        const escapedCid = cid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                        body = body.replace(new RegExp(`cid:${escapedCid}`, "gi"), url);
                    }
                }
                if (existingTicket) {
                    console.log(`✅ Adding reply${isFromSpam ? " [SPAM]" : ""} to existing ticket #${existingTicket.ticket_number}`);
                    yield this.createCommentFromEmail(existingTicket, senderEmail, body, bodyText, messageId, attachments, isFromSpam);
                    return;
                }
                const ticket = yield this.createTicket(customer, subject, body, bodyText, senderEmail, messageId, threadId || "", email, senderName, attachments, isFromSpam);
                if (!ticket) {
                    return;
                }
                console.log(`🎫 Ticket created${isFromSpam ? " [SPAM]" : ""}: #${ticket.ticket_number} for ${customer
                    ? `${customer.first_name} ${customer.last_name}`
                    : senderEmail}`);
            }
            catch (error) {
                console.error("❌ Error handling email:", error);
                throw error;
            }
            finally {
                if (lockedMessageKey) {
                    this.inFlightMessageIds.delete(lockedMessageKey);
                }
            }
        });
    }
    findExistingTicket(candidateThreadIds, subject, senderEmail) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c;
            try {
                if (candidateThreadIds.length > 0) {
                    const byThread = yield prisma.tickets.findFirst({
                        where: {
                            is_deleted: false,
                            OR: [
                                { email_thread_id: { in: candidateThreadIds } },
                                { original_email_message_id: { in: candidateThreadIds } },
                                {
                                    ticket_comments: {
                                        some: {
                                            email_message_id: { in: candidateThreadIds },
                                        },
                                    },
                                },
                            ],
                        },
                        include: {
                            customers: true,
                        },
                    });
                    if (byThread)
                        return byThread;
                }
                // Strict subject fallback: only match explicit ticket references (never bare "#123" like "Invoice #123")
                // and verify the sender belongs to the ticket to avoid cross-customer ticket hijacking.
                const ticketMatch = subject.match(/(?:\[#((?:TCKT|ZEN|ZD)-?\d+|\d+)\]|Ticket\s*(?:Created\s*-\s*|#)((?:TCKT|ZEN|ZD)-?\d+|\d+)|\b((?:TCKT|ZEN|ZD)-\d+)\b)/i);
                const matchedNumber = (ticketMatch === null || ticketMatch === void 0 ? void 0 : ticketMatch[1]) || (ticketMatch === null || ticketMatch === void 0 ? void 0 : ticketMatch[2]) || (ticketMatch === null || ticketMatch === void 0 ? void 0 : ticketMatch[3]);
                if (matchedNumber) {
                    const upperMatched = matchedNumber.toUpperCase();
                    const candidateNumbers = Array.from(new Set([
                        upperMatched,
                        upperMatched.replace(/^(TCKT|ZEN|ZD)(\d+)$/, "$1-$2"),
                    ]));
                    const byNumber = yield prisma.tickets.findFirst({
                        where: {
                            is_deleted: false,
                            ticket_number: { in: candidateNumbers },
                        },
                        include: {
                            customers: true,
                            cc_of_ticket: {
                                include: {
                                    user_of_ticket_cc: {
                                        select: { email: true },
                                    },
                                },
                            },
                        },
                    });
                    if (byNumber) {
                        const normalizedSender = senderEmail.trim().toLowerCase();
                        const isTicketOwner = ((_a = byNumber.customer_email) === null || _a === void 0 ? void 0 : _a.toLowerCase()) === normalizedSender ||
                            ((_c = (_b = byNumber.customers) === null || _b === void 0 ? void 0 : _b.email) === null || _c === void 0 ? void 0 : _c.toLowerCase()) === normalizedSender;
                        const isTicketCc = Array.isArray(byNumber.cc_of_ticket)
                            ? byNumber.cc_of_ticket.some((cc) => {
                                var _a, _b, _c;
                                return ((_a = cc === null || cc === void 0 ? void 0 : cc.others_of_ticket_cc) === null || _a === void 0 ? void 0 : _a.toLowerCase()) === normalizedSender ||
                                    ((_c = (_b = cc === null || cc === void 0 ? void 0 : cc.user_of_ticket_cc) === null || _b === void 0 ? void 0 : _b.email) === null || _c === void 0 ? void 0 : _c.toLowerCase()) ===
                                        normalizedSender;
                            })
                            : false;
                        if (isTicketOwner || isTicketCc) {
                            return byNumber;
                        }
                        const internalUser = yield prisma.users.findFirst({
                            where: { email: normalizedSender, is_active: true },
                            select: { id: true },
                        });
                        if (internalUser) {
                            return byNumber;
                        }
                        console.warn(`⚠️ Ignoring subject ticket match #${byNumber.ticket_number} for unrelated sender: ${normalizedSender}`);
                    }
                }
                return null;
            }
            catch (error) {
                console.error("❌ Error finding existing ticket:", error);
                return null;
            }
        });
    }
    createCommentFromEmail(ticket_1, senderEmail_1, body_1, bodyText_1, messageId_1, attachments_1) {
        return __awaiter(this, arguments, void 0, function* (ticket, senderEmail, body, bodyText, messageId, attachments, isFromSpam = false) {
            var _a, _b, _c, _d, _e;
            const normalizedSender = (senderEmail || "").trim().toLowerCase();
            const isCustomerEmail = ((_b = (_a = ticket.customers) === null || _a === void 0 ? void 0 : _a.email) === null || _b === void 0 ? void 0 : _b.trim().toLowerCase()) === normalizedSender ||
                ((_c = ticket.customer_email) === null || _c === void 0 ? void 0 : _c.trim().toLowerCase()) === normalizedSender;
            const agentUser = !isCustomerEmail
                ? yield prisma.users.findFirst({
                    where: { email: normalizedSender, is_active: true },
                    select: { id: true, first_name: true, last_name: true, email: true },
                })
                : null;
            // Treat replies from the requester or any non-agent external sender (e.g. CC'd customer colleague)
            // as customer replies so notifications and reply indicators trigger reliably.
            const isCustomerReply = isCustomerEmail || !agentUser;
            const normalizedMessageId = this.normalizeMessageId(messageId);
            const cleanedBody = this.stripQuotedEmailReply(body);
            const attachment_urls = JSON.stringify((attachments === null || attachments === void 0 ? void 0 : attachments.map((val) => val.fileUrl)) || []);
            let commentTxResult;
            try {
                commentTxResult = yield prisma.$transaction((tx) => __awaiter(this, void 0, void 0, function* () {
                    var _a;
                    if (normalizedMessageId) {
                        yield this.acquireMessageLock(tx, normalizedMessageId);
                        const duplicate = yield this.findDuplicateByMessageId(normalizedMessageId, tx);
                        if (duplicate) {
                            return { created: false, duplicate };
                        }
                    }
                    yield tx.ticket_comments.create({
                        data: {
                            ticket_id: ticket.id,
                            customer_id: isCustomerEmail ? ((_a = ticket.customers) === null || _a === void 0 ? void 0 : _a.id) || null : null,
                            user_id: (agentUser === null || agentUser === void 0 ? void 0 : agentUser.id) || null,
                            comment_text: cleanedBody,
                            email_body_text: bodyText,
                            comment_type: "Email",
                            is_internal: false,
                            email_message_id: normalizedMessageId,
                            attachment_urls,
                        },
                    });
                    return { created: true, duplicate: null };
                }), { maxWait: 10000, timeout: 15000 });
            }
            catch (err) {
                if (normalizedMessageId && this.isUniqueConstraintError(err)) {
                    console.log(`⏭️ Skipping duplicate reply blocked by DB unique constraint (ticket #${ticket.ticket_number}, Message-ID: ${normalizedMessageId})`);
                    return;
                }
                throw err;
            }
            if (!commentTxResult.created) {
                if (commentTxResult.duplicate && normalizedMessageId) {
                    this.logDuplicateSkip(commentTxResult.duplicate, normalizedMessageId, isFromSpam);
                }
                return;
            }
            const safeBodyText = this.stripQuotedPlainText(bodyText || "");
            const words = safeBodyText ? safeBodyText.split(/\s+/) : [];
            const rawSortComment = words.length > 30 ? words.slice(0, 30).join(" ") + "..." : safeBodyText;
            const sortComment = rawSortComment.slice(0, 950);
            const updateData = {
                updated_at: new Date(),
                sort_comment: sortComment,
            };
            if (isFromSpam) {
                updateData.isSpam = "Y";
                ticket.isSpam = "Y";
                if (!(0, ticketTags_1.hasSpamTag)(ticket.tags)) {
                    const updatedTags = (0, ticketTags_1.appendTicketTag)(ticket.tags, ticketTags_1.SPAM_TAG);
                    updateData.tags = updatedTags;
                    ticket.tags = updatedTags;
                }
            }
            // Zendesk behavior: reopen or resume SLA when customer replies
            const shouldReopen = isCustomerEmail &&
                ["Waiting for Customer Response", "Resolved", "Closed"].includes(ticket.status);
            if (shouldReopen) {
                updateData.status = "Open";
                if (ticket.status === "Resolved" || ticket.status === "Closed") {
                    updateData.reopen_count = (ticket.reopen_count || 0) + 1;
                    updateData.last_reopened_at = new Date();
                }
            }
            // Comment is already persisted with email_message_id above; isolate post-write tasks
            // so a transient secondary failure cannot stall lastUid and cause infinite duplicate-skip retries.
            const postTasks = [
                prisma.tickets
                    .update({
                    where: { id: ticket.id },
                    data: updateData,
                })
                    .catch((err) => console.error(`❌ Failed to update ticket #${ticket.ticket_number} metadata after email reply:`, err)),
            ];
            if (attachments && attachments.length > 0) {
                postTasks.push(this.saveTicketAttachments(ticket.id, attachments).catch((err) => console.error(`❌ Failed to save attachments for email reply on #${ticket.ticket_number}:`, err)));
            }
            if (isCustomerEmail &&
                ticket.status === "Waiting for Customer Response") {
                postTasks.push(SLAMonitoringService_1.BusinessHoursAwareSLAMonitoringService.resumeTicketSLA(ticket.id).catch((err) => console.error(`❌ Failed to resume SLA for ticket #${ticket.ticket_number}:`, err)));
            }
            const custDisplayName = ticket.customer_name ||
                `${((_d = ticket.customers) === null || _d === void 0 ? void 0 : _d.first_name) || ""} ${((_e = ticket.customers) === null || _e === void 0 ? void 0 : _e.last_name) || ""}`.trim() ||
                senderEmail;
            const senderDisplayName = agentUser
                ? `${agentUser.first_name || ""} ${agentUser.last_name || ""}`.trim() || senderEmail
                : senderEmail;
            postTasks.push(notification_1.default
                .notifyNewComment({
                ticket,
                commentText: safeBodyText || cleanedBody,
                authorName: isCustomerEmail ? custDisplayName : senderDisplayName,
                authorUserId: isCustomerReply ? null : (agentUser === null || agentUser === void 0 ? void 0 : agentUser.id) || null,
                isCustomerReply,
                isInternal: false,
                isFromSpam,
            })
                .catch((err) => console.error("❌ Failed to notify recipients of email reply:", err)));
            yield Promise.all(postTasks);
            (0, realtime_1.emitTicketUpdated)(ticket, isFromSpam ? "email_comment_spam" : "email_comment");
            if (isCustomerReply) {
                void groupNotification_service_1.default.notifyGroupByPurpose("customer_reply_received", Object.assign(Object.assign({ ticket, customerName: isCustomerEmail ? custDisplayName : senderDisplayName, customerEmail: normalizedSender, performedByName: isCustomerEmail ? custDisplayName : senderDisplayName, performedByEmail: normalizedSender }, (isFromSpam
                    ? {
                        extraFields: [
                            { label: "Folder", value: "Spam" },
                            { label: "Tag", value: ticketTags_1.SPAM_TAG },
                        ],
                    }
                    : {})), { actionSummary: `Customer reply received${isFromSpam ? " (from Spam folder)" : ""} on Ticket #${ticket.ticket_number} from ${isCustomerEmail ? custDisplayName : senderDisplayName}.`, detailsHtml: cleanedBody }));
            }
            else {
                void groupNotification_service_1.default.notifyGroupByPurpose("ticket_comment_added", {
                    ticket,
                    performedByName: senderDisplayName,
                    performedByEmail: normalizedSender,
                    extraFields: [
                        { label: "Comment Type", value: "Email Reply" },
                        ...(isFromSpam ? [{ label: "Folder", value: "Spam" }] : []),
                    ],
                    actionSummary: `Email reply added${isFromSpam ? " (from Spam folder)" : ""} to Ticket #${ticket.ticket_number} by ${senderDisplayName}.`,
                    detailsHtml: cleanedBody,
                });
            }
            if (shouldReopen) {
                void groupNotification_service_1.default.notifyGroupByPurpose("ticket_status_changed", {
                    ticket: Object.assign(Object.assign({}, ticket), { status: "Open" }),
                    status: "Open",
                    previousStatus: ticket.status,
                    performedByEmail: senderEmail,
                    actionSummary: `Ticket #${ticket.ticket_number} status changed from "${ticket.status}" to "Open" following customer reply.`,
                });
                if (ticket.status === "Resolved" || ticket.status === "Closed") {
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_reopened", {
                        ticket: Object.assign(Object.assign({}, ticket), { status: "Open" }),
                        status: "Open",
                        previousStatus: ticket.status,
                        performedByEmail: senderEmail,
                        actionSummary: `Ticket #${ticket.ticket_number} was automatically reopened from "${ticket.status}" by customer email reply.`,
                    });
                }
            }
        });
    }
    inferExtensionFromMime(mimeType) {
        const map = {
            "image/jpeg": ".jpg",
            "image/jpg": ".jpg",
            "image/png": ".png",
            "image/gif": ".gif",
            "image/webp": ".webp",
            "image/bmp": ".bmp",
            "image/tiff": ".tif",
            "image/svg+xml": ".svg",
            "application/pdf": ".pdf",
            "application/msword": ".doc",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
            "application/vnd.ms-excel": ".xls",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
            "application/vnd.ms-powerpoint": ".ppt",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
            "application/zip": ".zip",
            "application/x-rar-compressed": ".rar",
            "application/x-7z-compressed": ".7z",
            "application/json": ".json",
            "application/xml": ".xml",
            "text/plain": ".txt",
            "text/csv": ".csv",
            "text/html": ".html",
            "message/rfc822": ".eml",
        };
        return map[mimeType.toLowerCase()] || "";
    }
    processEmailAttachments(email_1, ticketNumber_1, folders_1) {
        return __awaiter(this, arguments, void 0, function* (email, ticketNumber, folders, htmlBody = "") {
            const attachments = [];
            const cidUrlMap = {};
            try {
                if (email.attachments && email.attachments.length > 0) {
                    console.log(`📎 Processing ${email.attachments.length} attachment(s)`);
                    const maxSize = parseInt(process.env.MAX_ATTACHMENT_SIZE || "26214400", 10);
                    const allowedInlineMimes = new Set([
                        "image/jpeg",
                        "image/jpg",
                        "image/png",
                        "image/gif",
                        "image/webp",
                    ]);
                    yield Promise.all(email.attachments.map((attachment, idx) => attachmentUploadLimit(() => __awaiter(this, void 0, void 0, function* () {
                        var _a, _b;
                        try {
                            const mimeLower = (attachment.contentType || "")
                                .trim()
                                .toLowerCase();
                            const effectiveMime = mimeLower || "application/octet-stream";
                            const rawCid = String(attachment.cid || "")
                                .trim()
                                .replace(/^<|>$/g, "");
                            const escapedCid = rawCid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                            const isReferencedInBody = Boolean(rawCid) &&
                                Boolean(htmlBody) &&
                                new RegExp(`cid:${escapedCid}`, "i").test(htmlBody);
                            // Only treat as inline-embedded if the HTML body references its cid
                            // and it is a renderable image; otherwise preserve it as a downloadable attachment.
                            const isInlineCid = isReferencedInBody &&
                                (attachment.contentDisposition === "inline" ||
                                    attachment.related === true) &&
                                allowedInlineMimes.has(mimeLower);
                            const actualSize = Math.max(Number(attachment.size) || 0, ((_a = attachment.content) === null || _a === void 0 ? void 0 : _a.length) || 0);
                            if (actualSize > maxSize) {
                                console.warn(`❌ Skipping oversized file: ${attachment.filename} (${actualSize} bytes > ${maxSize} bytes)`);
                                return;
                            }
                            if (!attachment.content || attachment.content.length === 0) {
                                console.warn(`⏭️ Skipping empty attachment: ${attachment.filename || `attachment_${idx + 1}`}`);
                                return;
                            }
                            const inferredExt = this.inferExtensionFromMime(effectiveMime);
                            const originalName = String(attachment.filename || "").trim() ||
                                `attachment_${idx + 1}${inferredExt}`;
                            const uniquePrefix = `${Date.now()}_${idx}_${crypto_1.default.randomBytes(3).toString("hex")}`;
                            const sanitizedName = originalName.replace(/[^a-zA-Z0-9._-]+/g, "_");
                            const targetFolder = isInlineCid
                                ? (folders === null || folders === void 0 ? void 0 : folders.inlineFolder) ||
                                    (ticketNumber
                                        ? (0, blackbaze_1.buildBackblazeFolder)("ticket-inline-image", ticketNumber)
                                        : (0, blackbaze_1.buildBackblazeFolder)("email-inbound-inline-image", "general"))
                                : (folders === null || folders === void 0 ? void 0 : folders.attachmentFolder) ||
                                    (ticketNumber
                                        ? (0, blackbaze_1.buildBackblazeFolder)("ticket-attachment", ticketNumber)
                                        : (0, blackbaze_1.buildBackblazeFolder)("email-inbound-attachment", "general"));
                            const fileName = `${targetFolder}/${uniquePrefix}_${sanitizedName}`;
                            const fileUrl = yield (0, blackbaze_1.uploadFile)(attachment.content, fileName, effectiveMime);
                            if (isInlineCid && rawCid) {
                                cidUrlMap[rawCid] = fileUrl;
                                return;
                            }
                            attachments.push({
                                originalName,
                                fileName,
                                fileUrl,
                                mimeType: effectiveMime,
                                size: attachment.size || ((_b = attachment.content) === null || _b === void 0 ? void 0 : _b.length) || 0,
                                uploadedAt: new Date(),
                            });
                        }
                        catch (attachmentError) {
                            console.error(`❌ Error processing attachment ${attachment.filename}:`, attachmentError);
                        }
                    }))));
                }
            }
            catch (error) {
                console.error("❌ Error processing email attachments:", error);
            }
            return { attachments, cidUrlMap };
        });
    }
    getDefaultSlaConfigId() {
        return __awaiter(this, void 0, void 0, function* () {
            const now = Date.now();
            if (this.cachedSlaConfig &&
                now - this.cachedSlaConfig.fetchedAt < SimpleEmailTicketSystem.SLA_CACHE_TTL_MS) {
                return this.cachedSlaConfig.id;
            }
            let slaConfig = yield prisma.sla_configurations.findFirst({
                where: { priority: "Medium", is_active: true },
                select: { id: true },
            });
            if (!slaConfig) {
                slaConfig = yield prisma.sla_configurations.findFirst({
                    where: { is_active: true },
                    orderBy: { id: "asc" },
                    select: { id: true },
                });
            }
            if (!slaConfig) {
                throw new Error("No active SLA configuration found to assign ticket priority");
            }
            this.cachedSlaConfig = { id: slaConfig.id, fetchedAt: now };
            return slaConfig.id;
        });
    }
    createTicket(customer_1, subject_1, body_1, bodyText_1, senderEmail_1, emailMessageId_1, threadId_1, fullEmail_1, senderNames_1, attachments_1) {
        return __awaiter(this, arguments, void 0, function* (customer, subject, body, bodyText, senderEmail, emailMessageId, threadId, fullEmail, senderNames, attachments, isFromSpam = false) {
            var _a, _b;
            const normalizedMessageId = this.normalizeMessageId(emailMessageId);
            const tempTicketNumber = `TMP-${Date.now()}-${crypto_1.default.randomBytes(4).toString("hex")}`;
            const slaPriorityId = yield this.getDefaultSlaConfigId();
            const cleanedBody = this.cleanBody(body);
            const attachment_urls = JSON.stringify((attachments === null || attachments === void 0 ? void 0 : attachments.map((val) => val.fileUrl)) || []);
            const safeBodyText = (bodyText || "").trim();
            const words = safeBodyText ? safeBodyText.split(/\s+/) : [];
            const rawSortDescription = words.length > 30 ? words.slice(0, 30).join(" ") + "..." : safeBodyText;
            const sortDescription = rawSortDescription.slice(0, 950);
            let ticketTxResult;
            try {
                ticketTxResult = yield prisma.$transaction((tx) => __awaiter(this, void 0, void 0, function* () {
                    if (normalizedMessageId) {
                        yield this.acquireMessageLock(tx, normalizedMessageId);
                        const duplicate = yield this.findDuplicateByMessageId(normalizedMessageId, tx);
                        if (duplicate) {
                            return { ticket: null, duplicate };
                        }
                    }
                    const created = yield tx.tickets.create({
                        data: {
                            ticket_number: tempTicketNumber,
                            customer_id: (customer === null || customer === void 0 ? void 0 : customer.id) || null,
                            customer_name: senderNames || "",
                            customer_email: senderEmail,
                            subject: this.cleanSubject(subject),
                            description: cleanedBody,
                            email_body_text: bodyText || "",
                            sort_description: sortDescription,
                            priority: slaPriorityId,
                            category_id: (customer === null || customer === void 0 ? void 0 : customer.support_type) || undefined,
                            status: "New",
                            source: "Email",
                            tags: isFromSpam ? ticketTags_1.SPAM_TAG : undefined,
                            isSpam: isFromSpam ? "Y" : "N",
                            original_email_message_id: normalizedMessageId,
                            email_thread_id: (threadId || normalizedMessageId)
                                ? String(threadId || normalizedMessageId).slice(0, 255)
                                : undefined,
                            attachment_urls,
                        },
                    });
                    const numbered = yield tx.tickets.update({
                        where: { id: created.id },
                        data: {
                            ticket_number: (0, GenerateTicket_1.generateTicketNumber)(created.id),
                        },
                    });
                    return { ticket: numbered, duplicate: null };
                }), { maxWait: 10000, timeout: 15000 });
            }
            catch (err) {
                if (normalizedMessageId && this.isUniqueConstraintError(err)) {
                    console.log(`⏭️ Skipping duplicate ticket blocked by DB unique constraint (Message-ID: ${normalizedMessageId})`);
                    return null;
                }
                throw err;
            }
            if (!ticketTxResult.ticket) {
                if (ticketTxResult.duplicate && normalizedMessageId) {
                    this.logDuplicateSkip(ticketTxResult.duplicate, normalizedMessageId, isFromSpam);
                }
                return null;
            }
            const updatedTicket = ticketTxResult.ticket;
            const finalTicketNumber = updatedTicket.ticket_number;
            const ticketCreatedAt = updatedTicket.created_at || new Date();
            const postCreateTasks = [
                (0, ticketController_controller_1.generateSLAHistory)(updatedTicket.id, slaPriorityId, ticketCreatedAt).catch((slaError) => console.error("Error generating SLA history:", slaError)),
            ];
            if ((_b = (_a = fullEmail === null || fullEmail === void 0 ? void 0 : fullEmail.cc) === null || _a === void 0 ? void 0 : _a.value) === null || _b === void 0 ? void 0 : _b.length) {
                postCreateTasks.push(this.syncTicketCCs(updatedTicket.id, fullEmail.cc.value, senderEmail));
            }
            if (attachments && attachments.length > 0) {
                postCreateTasks.push(this.saveTicketAttachments(updatedTicket.id, attachments));
            }
            const postCreatePromise = Promise.all(postCreateTasks);
            const requesterEmail = ((customer === null || customer === void 0 ? void 0 : customer.email) || senderEmail).trim().toLowerCase();
            const isSupportMailboxRequester = this.isSupportMailboxAddress(requesterEmail) ||
                this.isSupportMailboxAddress(senderEmail);
            const allowAutoReply = this.autoReplyEnabled &&
                process.env.DISABLE_CUSTOMER_EMAILS !== "true" &&
                !isSupportMailboxRequester &&
                (!isFromSpam || this.isSpamAutoReplyEnabled());
            if (isFromSpam && !this.isSpamAutoReplyEnabled()) {
                console.log(`🚫 Skipping auto-reply for Spam-folder ticket #${finalTicketNumber} (set EMAIL_AUTO_REPLY_SPAM=true to enable)`);
            }
            if (allowAutoReply) {
                // Dispatch auto-reply concurrently with post-create DB tasks so neither stalls the other
                void (0, sendCreatedResponse_1.sendTicketCreatedEmail)({
                    ticketId: updatedTicket.id,
                    requesterEmail: (customer === null || customer === void 0 ? void 0 : customer.email) || senderEmail,
                    ticketNumber: finalTicketNumber,
                    requesterName: senderNames || "",
                    subject: updatedTicket.subject,
                    description: updatedTicket.description || bodyText,
                    companyId: (customer === null || customer === void 0 ? void 0 : customer.company_id) || null,
                    originalMessageId: normalizedMessageId,
                })
                    .then((systemMessageId) => __awaiter(this, void 0, void 0, function* () {
                    if (systemMessageId && !updatedTicket.email_thread_id) {
                        yield postCreatePromise;
                        yield prisma.tickets.update({
                            where: { id: updatedTicket.id },
                            data: { email_thread_id: systemMessageId },
                        });
                    }
                }))
                    .catch((err) => {
                    console.error("❌ Error sending background auto-reply email:", err);
                });
            }
            yield postCreatePromise;
            (0, realtime_1.emitTicketCreated)(updatedTicket);
            void notification_1.default.notifyNewTicket({
                ticket: updatedTicket,
                customerName: senderNames || "",
                customerEmail: senderEmail,
                source: "Email",
                actorUserId: null,
                isFromSpam,
            });
            void groupNotification_service_1.default.notifyGroupByPurpose("ticket_created", Object.assign(Object.assign({ ticket: updatedTicket, customerName: senderNames || "", customerEmail: senderEmail, source: "Email", performedByName: senderNames || senderEmail, performedByEmail: senderEmail }, (isFromSpam
                ? {
                    extraFields: [
                        { label: "Folder", value: "Spam" },
                        { label: "Tag", value: ticketTags_1.SPAM_TAG },
                    ],
                }
                : {})), { actionSummary: isFromSpam
                    ? `New ticket #${updatedTicket.ticket_number} created from an email in the Spam folder by ${senderNames || senderEmail}.`
                    : `New ticket #${updatedTicket.ticket_number} created from inbound email by ${senderNames || senderEmail}.`, detailsHtml: updatedTicket.description || bodyText }));
            return updatedTicket;
        });
    }
    syncTicketCCs(ticketId, ccEntries, senderEmail) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const ccEmails = Array.from(new Set(ccEntries
                    .map((e) => { var _a; return (_a = e.address) === null || _a === void 0 ? void 0 : _a.toLowerCase(); })
                    .filter((addr) => typeof addr === "string" &&
                    addr.length > 0 &&
                    addr !== senderEmail &&
                    addr !== this.supportEmail &&
                    !this.isSupportMailboxAddress(addr))));
                if (ccEmails.length === 0)
                    return;
                const internalUsers = yield prisma.users.findMany({
                    where: { email: { in: ccEmails }, is_active: true },
                    select: { id: true, email: true },
                });
                const userByEmail = new Map(internalUsers.map((u) => [u.email.toLowerCase(), u.id]));
                const ccRecords = ccEmails.map((email) => {
                    const userId = userByEmail.get(email);
                    return {
                        ticket_id: ticketId,
                        user_id: userId || null,
                        others_of_ticket_cc: userId ? null : email,
                    };
                });
                yield prisma.cc_of_ticket.createMany({ data: ccRecords });
            }
            catch (err) {
                console.error("❌ Error syncing ticket CCs:", err);
            }
        });
    }
    saveTicketAttachments(ticketId, attachments) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const attachmentRecords = attachments.map((att) => ({
                    ticket_id: ticketId,
                    file_name: att.originalName,
                    original_file_name: att.originalName,
                    file_path: att.fileUrl,
                    file_size: att.size,
                    content_type: att.mimeType,
                    uploaded_by_type: "Customer",
                    uploaded_by: null,
                    created_at: att.uploadedAt,
                }));
                yield prisma.ticket_attachments.createMany({
                    data: attachmentRecords,
                });
                console.log(`✅ Saved ${attachments.length} attachment(s) for ticket ${ticketId}`);
            }
            catch (error) {
                console.error("❌ Error saving ticket attachments:", error);
            }
        });
    }
    isAllowedFileType(_filename, _mimeType) {
        return true;
    }
    cleanSubject(subject) {
        return (subject
            .replace(/^(Re:|RE:|Fwd:|FWD:|Fw:)\s*/i, "")
            .replace(/\[.*?\]/g, "")
            .trim()
            .substring(0, 255) || "No Subject");
    }
    findCustomer(email) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                return yield prisma.customers.findFirst({
                    where: { email },
                    select: {
                        id: true,
                        email: true,
                        first_name: true,
                        last_name: true,
                        company_id: true,
                        support_type: true,
                    },
                });
            }
            catch (error) {
                console.error("❌ Database error while finding customer:", error);
                return null;
            }
        });
    }
    cleanBody(body) {
        return body.replace(/\r\n/g, "\n").trim() || "No content available";
    }
    hasMeaningfulEmailContent(htmlOrText) {
        const plain = (htmlOrText || "")
            .replace(/<[^>]*>/g, " ")
            .replace(/&nbsp;/gi, " ")
            .trim();
        return Boolean(plain) || /<img\s/i.test(htmlOrText || "");
    }
    stripQuotedPlainText(text) {
        return (0, notificationText_1.stripQuotedPlainText)(text);
    }
    /**
     * Removes quoted previous email history from incoming reply emails so comments
     * store only the newly written message (with full raw backup kept in email_body_text).
     */
    stripQuotedEmailReply(body) {
        const normalized = this.cleanBody(body);
        if (!normalized || normalized === "No content available") {
            return normalized;
        }
        const quoteStartPatterns = [
            /<div[^>]*class=["'][^"']*(?:gmail_quote|gmail_extra|gmail_attr|yahoo_quoted)[^"']*["'][^>]*>/i,
            /<div[^>]*id=["'](?:appendonsend|divRplyFwdMsg)["'][^>]*>/i,
            /<hr[^>]*tabindex=["']-1["'][^>]*>/i,
            /<div[^>]*style=["'][^"']*border-top:\s*solid\s*#(?:e1e1e1|b5c4df)[^"']*["'][^>]*>/i,
            /<blockquote[^>]*type=["']cite["'][^>]*>/i,
            /<blockquote[^>]*class=["'][^"']*gmail_quote[^"']*["'][^>]*>/i,
            /(?:<(?:div|p|span)[^>]*>|<br\s*\/?>|[\s\n])\s*On\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|\d{1,2}[\/.-]\d{1,2}|\d{4}[\/.-]\d{1,2}|[A-Z][a-z]{2,8}\.?\s+\d{1,2}|\d{1,2}\s+[A-Z][a-z]{2,8}\.?)\s*[\s\S]{0,260}?wrote:\s*(?:<\/(?:div|p|span)>|<br\s*\/?>|\n|$)/i,
            /(?:<(?:div|p|span)[^>]*>|<br\s*\/?>|\n)\s*-{2,}\s*Original Message\s*-{2,}/i,
            /(?:<(?:div|p|span)[^>]*>|<br\s*\/?>|\n)\s*_{6,}/i,
            /(?:<(?:div|p|span)[^>]*>|<br\s*\/?>|\n)\s*(?:<b>|<strong>)?From:(?:<\/b>|<\/strong>)?\s*[\s\S]{3,160}?(?:<b>|<strong>)?(?:Sent|Date):(?:<\/b>|<\/strong>)?/i,
            /<table[^>]*data-dcc-email=["']ticket-[^"']+["'][^>]*>/i,
            /<div[^>]*border-left:\s*4px solid #2563eb[^>]*>[\s\S]{0,400}?Ticket\s*#/i,
            /<h2[^>]*>\s*(?:💬\s*)?(?:Latest Comment from|Ticket Created Successfully)/i,
        ];
        let earliestCut = -1;
        for (const pattern of quoteStartPatterns) {
            const match = pattern.exec(normalized);
            if (match && match.index > 0) {
                if (earliestCut === -1 || match.index < earliestCut) {
                    earliestCut = match.index;
                }
            }
        }
        if (earliestCut <= 0) {
            return normalized;
        }
        let candidate = normalized
            .slice(0, earliestCut)
            .replace(/(?:<br\s*\/?>|\s|<(?:p|div)[^>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/(?:p|div)>)+$/gi, "")
            .trim();
        if (this.hasMeaningfulEmailContent(candidate)) {
            return candidate;
        }
        return normalized;
    }
    stop() {
        console.log("🔄 Shutting down email service...");
        this.isStopped = true;
        this.isConnected = false;
        this.isConnecting = false;
        this.pendingFetch = false;
        this.pendingSpamFetch = false;
        this.activeMailbox = "INBOX";
        this.stopPolling();
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }
        if (this.imap) {
            this.imap.removeAllListeners();
            this.imap.end();
            this.imap = null;
        }
        console.log("📪 Email service stopped");
    }
}
exports.SimpleEmailTicketSystem = SimpleEmailTicketSystem;
SimpleEmailTicketSystem.SLA_CACHE_TTL_MS = 5 * 60 * 1000;
SimpleEmailTicketSystem.SPAM_REDISCOVERY_INTERVAL_MS = 5 * 60 * 1000;
SimpleEmailTicketSystem.SPAM_FOLDER_FALLBACKS = [
    "[gmail]/spam",
    "[google mail]/spam",
    "spam",
    "junk",
    "junk email",
    "junk e-mail",
    "bulk mail",
    "bulk",
    "inbox.spam",
    "inbox.junk",
    "inbox/spam",
    "inbox/junk",
];
SimpleEmailTicketSystem.MAX_UID_RETRIES = 3;
SimpleEmailTicketSystem.SYSTEM_MESSAGE_ID_REGEX = /^<(?:ticket-\d+-(?:created|comment|internal|zendesk|feedback)|dcc-(?:system|reset))-[^>]+>$/i;
let emailSystemInstance = null;
let sigintRegistered = false;
function getOrCreateEmailSystem() {
    if (!emailSystemInstance) {
        emailSystemInstance = new SimpleEmailTicketSystem();
    }
    return emailSystemInstance;
}
function getEmailSystemStatus() {
    if (!emailSystemInstance) {
        return {
            initialized: false,
            connected: false,
            connecting: false,
            stopped: false,
            lastError: null,
        };
    }
    return Object.assign({ initialized: true }, emailSystemInstance.getStatus());
}
function ensureEmailSystemRunning() {
    return __awaiter(this, void 0, void 0, function* () {
        const emailSystem = getOrCreateEmailSystem();
        const status = emailSystem.getStatus();
        if (status.connected || status.connecting || status.stopped) {
            return;
        }
        try {
            yield emailSystem.start();
        }
        catch (err) {
            console.error("❌ Email system reconnect error (API stays up):", err);
            emailSystem.scheduleReconnect(15000);
        }
    });
}
function main() {
    return __awaiter(this, void 0, void 0, function* () {
        const emailSystem = getOrCreateEmailSystem();
        if (!sigintRegistered) {
            sigintRegistered = true;
            process.on("SIGINT", () => __awaiter(this, void 0, void 0, function* () {
                console.log("\n🔄 Shutting down...");
                emailSystem.stop();
                slaMonitorService_1.default.stop();
                yield prisma.$disconnect();
                process.exit(0);
            }));
        }
        try {
            yield emailSystem.start();
        }
        catch (error) {
            // Never crash the HTTP/IIS server if initial IMAP connection fails; keep retrying
            console.error("❌ Failed to start email system (scheduling retry):", error);
            emailSystem.scheduleReconnect(15000);
        }
    });
}
// import fs from "fs";
// import path from "path";
// import Imap from "imap";
// import { simpleParser } from "mailparser";
// import { PrismaClient } from "@prisma/client";
// import * as dotenv from "dotenv";
// import { generateTicketNumber } from "../utils/GenerateTicket.js";
// import { uploadFile } from "../utils/blackbaze.js";
// import slaMonitor from "./slaMonitorService.js";
// dotenv.config();
// // TypeScript Interfaces
// interface EmailConfig {
//   user: string;
//   password: string;
//   host: string;
//   port: number;
//   connTimeout: number;
//   tls: boolean;
//   authTimeout: number;
//   tlsOptions: {
//     rejectUnauthorized: boolean;
//     debug: (msg: string) => void;
//   };
// }
// interface ParsedEmail {
//   from: {
//     value: Array<{
//       address: string;
//       name?: string;
//     }>;
//   };
//   subject?: string;
//   text?: string;
//   html?: string;
//   messageId?: string;
//   references?: string[];
//   inReplyTo?: string;
//   body?: any;
//   attachments?: any;
// }
// interface EmailConfigurationRecord {
//   id: number;
//   log_inst: number | null;
//   username: string | null;
//   password: string | null;
//   smtp_server: string;
//   smtp_port: number | null;
//   is_active: boolean | null;
// }
// const prisma = new PrismaClient();
// class SimpleEmailTicketSystem {
//   private imap: Imap | null = null;
//   private lastUid = 0;
//   private lastUidFilePath: string;
//   private emailConfig: EmailConfig | null = null;
//   private configId: number;
//   private logInst: number;
//   private pollingInterval: NodeJS.Timeout | null = null;
//   private isIdleSupported = false;
//   // Dynamic constructor - accepts configuration parameters
//   constructor(logInst: number = 1, configId?: number) {
//     this.logInst = logInst;
//     this.configId = configId || 0;
//     this.lastUidFilePath = path.join(__dirname, `lastUid_${logInst}.txt`);
//   }
//   // Dynamic configuration loader
//   private async loadEmailConfiguration(): Promise<EmailConfig> {
//     try {
//       let emailConfiguration: Partial<EmailConfigurationRecord> | null;
//       emailConfiguration = await prisma.email_configurations.findFirst({
//         where: { log_inst: 1 },
//       });
//       if (!emailConfiguration) {
//         throw new Error(
//           `No email configuration found for logInst: ${this.logInst} or configId: ${this.configId}`
//         );
//       }
//       return {
//         user: emailConfiguration.username || process.env.SMTP_USERNAME!,
//         password: emailConfiguration.password || process.env.SMTP_PASSWORD!,
//         host: emailConfiguration.smtp_server || process.env.MAIL_HOST!,
//         port: emailConfiguration.smtp_port || 993,
//         connTimeout: 60000,
//         authTimeout: 30000,
//         tls: true,
//         tlsOptions: {
//           rejectUnauthorized: false,
//           debug: console.log,
//         },
//       };
//     } catch (error) {
//       console.error("? Error loading email configuration:", error);
//       throw error;
//     }
//   }
//   // Initialize with dynamic configuration
//   private async initializeConnection(): Promise<void> {
//     if (!this.emailConfig) {
//       this.emailConfig = await this.loadEmailConfiguration();
//     }
//     if (this.imap) {
//       this.imap.destroy();
//     }
//     this.imap = new Imap(this.emailConfig);
//   }
//   async start(): Promise<void> {
//     await this.loadLastUid();
//     await this.initializeConnection();
//     return new Promise((resolve, reject) => {
//       if (!this.imap) {
//         reject(new Error("IMAP connection not initialized"));
//         return;
//       }
//       this.imap.once("ready", () => {
//         console.log("? Connected to email server");
//         this.openInbox()
//           .then(() => {
//             this.listenForNewEmails();
//             // Check for new emails immediately on startup
//             console.log("?? Checking for emails on startup...");
//             this.fetchNewEmails();
//             // Start polling every 30 seconds as primary method
//             this.startPolling(30000);
//             resolve();
//           })
//           .catch(reject);
//       });
//       this.imap.once("error", (err: any) => {
//         console.error("? IMAP connection error:", err);
//         this.stopPolling();
//         reject(err);
//       });
//       // Handle connection closure
//       this.imap.once("close", (hadError: boolean) => {
//         console.log(`?? Connection closed${hadError ? " with error" : ""}`);
//         this.stopPolling();
//         // Reconnect after 5 seconds
//         console.log("?? Reconnecting in 5 seconds...");
//         setTimeout(() => {
//           this.start().catch((err) => {
//             console.error("? Reconnection failed:", err);
//           });
//         }, 5000);
//       });
//       this.imap.connect();
//     });
//   }
//   private async loadLastUid(): Promise<void> {
//     try {
//       if (fs.existsSync(this.lastUidFilePath)) {
//         const content = await fs.promises.readFile(
//           this.lastUidFilePath,
//           "utf-8"
//         );
//         this.lastUid = parseInt(content, 10) || 0;
//         console.log(`?? Loaded lastUid: ${this.lastUid}`);
//       } else {
//         this.lastUid = 0;
//         console.log("?? lastUid file does not exist, starting from 0");
//       }
//     } catch (err) {
//       console.error("? Error loading lastUid file:", err);
//       this.lastUid = 0;
//     }
//   }
//   private async saveLastUid(newUid: number): Promise<void> {
//     try {
//       await fs.promises.writeFile(
//         this.lastUidFilePath,
//         newUid.toString(),
//         "utf-8"
//       );
//       this.lastUid = newUid;
//       console.log(`?? Saved lastUid: ${this.lastUid}`);
//     } catch (err) {
//       console.error("? Error saving lastUid file:", err);
//     }
//   }
//   private openInbox(): Promise<void> {
//     return new Promise((resolve, reject) => {
//       if (!this.imap) {
//         reject(new Error("IMAP not initialized"));
//         return;
//       }
//       this.imap.openBox("INBOX", false, (err, box) => {
//         if (err) {
//           console.error("? Failed to open inbox:", err);
//           return reject(err);
//         }
//         console.log(
//           `?? Inbox opened: total=${box.messages.total} unseen=${
//             box.messages.unseen || 0
//           } uidnext=${box.uidnext}`
//         );
//         // Check if server supports IDLE (for informational purposes)
//         if (this.imap?.serverSupports && this.imap.serverSupports("IDLE")) {
//           this.isIdleSupported = true;
//           console.log("? IMAP IDLE is supported (using polling method)");
//         } else {
//           console.log("?? IMAP IDLE not supported, using polling only");
//         }
//         // If first run and lastUid = 0, initialize to uidnext - 1 to skip old emails
//         if (this.lastUid === 0) {
//           this.lastUid = box.uidnext - 1;
//           this.saveLastUid(this.lastUid);
//           console.log(`?? Initial lastUid set to ${this.lastUid}`);
//         }
//         resolve();
//       });
//     });
//   }
//   // ? SIMPLIFIED: Listen for new emails (without IDLE)
//   private listenForNewEmails(): void {
//     if (!this.imap) return;
//     console.log("?? Setting up email listeners...");
//     // Listen for 'mail' event (if server pushes notifications)
//     this.imap.on("mail", (numNewMsgs: number) => {
//       console.log(`?? Mail event triggered: ${numNewMsgs} new email(s)`);
//       this.fetchNewEmails();
//     });
//     // Listen for 'update' event (mailbox status changed)
//     this.imap.on("update", (seqno: number, info: any) => {
//       console.log(`?? Mailbox update event: seqno=${seqno}`);
//       this.fetchNewEmails();
//     });
//     console.log("? Email listeners configured (relying on polling)");
//   }
//   // ? IMPROVED: Polling with error handling
//   private startPolling(intervalMs: number = 30000): void {
//     console.log(`?? Starting polling every ${intervalMs / 1000} seconds...`);
//     this.pollingInterval = setInterval(() => {
//       try {
//         console.log(
//           `?? [${new Date().toISOString()}] Polling for new emails...`
//         );
//         this.fetchNewEmails();
//       } catch (error) {
//         console.error("? Polling error:", error);
//       }
//     }, intervalMs);
//   }
//   private stopPolling(): void {
//     if (this.pollingInterval) {
//       clearInterval(this.pollingInterval);
//       this.pollingInterval = null;
//       console.log("?? Polling stopped");
//     }
//   }
//   private fetchNewEmails(): void {
//     if (!this.imap) return;
//     this.imap.openBox("INBOX", false, (err, box) => {
//       if (err) {
//         console.error("? Error opening mailbox:", err);
//         return;
//       }
//       const currentUidNext = box.uidnext - 1;
//       console.log(`?? Mailbox status:`, {
//         total: box.messages.total,
//         unseen: box.messages.unseen,
//         lastUid: this.lastUid,
//         currentUidNext,
//         newEmails: currentUidNext - this.lastUid,
//       });
//       if (currentUidNext > this.lastUid) {
//         const uidRange = `${this.lastUid + 1}:${currentUidNext}`;
//         console.log(`?? Fetching emails with UID range: ${uidRange}`);
//         if (!this.imap) return;
//         // ? FIXED: Keep emails unread by removing markSeen: true
//         const fetcher = this.imap.fetch(uidRange, {
//           bodies: "",
//           // markSeen: false, // Keep emails unread
//         });
//         fetcher.on("message", (msg, seqno) => {
//           console.log(`?? Processing email #${seqno}`);
//           this.processEmailMessage(msg, seqno);
//         });
//         fetcher.once("error", (err) => {
//           console.error("? Fetch error:", err);
//         });
//         fetcher.once("end", async () => {
//           console.log(
//             `? Finished fetching emails up to UID: ${currentUidNext}`
//           );
//           await this.saveLastUid(currentUidNext);
//         });
//       } else {
//         console.log("?? No new emails to fetch");
//       }
//     });
//   }
//   private processEmailMessage(msg: any, seqno: number): void {
//     let emailBuffer = "";
//     msg.on("body", (stream: any) => {
//       stream.on("data", (chunk: Buffer) => {
//         emailBuffer += chunk.toString("utf8");
//       });
//       stream.once("end", async () => {
//         try {
//           // Parse the email
//           const parsedEmail: any = await simpleParser(emailBuffer);
//           await this.handleParsedEmail(parsedEmail);
//         } catch (error) {
//           console.error(`? Error processing email #${seqno}:`, error);
//         }
//       });
//     });
//   }
//   private async handleParsedEmail(email: ParsedEmail): Promise<void> {
//     try {
//       const senderEmail = email.from?.value?.[0]?.address?.toLowerCase();
//       const senderName =
//         email.from?.value?.[0]?.name ||
//         senderEmail?.split("@")[0] ||
//         "Unknown Sender";
//       const subject = email.subject || "No Subject";
//       const body = email.html || `<pre>${email.text}</pre>`;
//       const messageId = email.messageId;
//       const references = email.references || [];
//       const inReplyTo = email.inReplyTo;
//       const threadId = references.length > 0 ? references[0] : inReplyTo;
//       console.log(
//         `?? Processing email from: ${senderEmail}, subject: ${subject}`
//       );
//       if (!senderEmail) {
//         console.error("? No sender email found");
//         return;
//       }
//       // Process attachments
//       let attachments = await this.processEmailAttachments(email);
//       console.log(`?? Found ${attachments.length} attachment(s)`);
//       let existingTicket = null;
//       // Check if this is a reply to an existing ticket
//       if (threadId) {
//         existingTicket = await this.findTicketByThreadId(threadId);
//         if (existingTicket) {
//           console.log(
//             `? Adding reply to existing ticket #${existingTicket.ticket_number}`
//           );
//           await this.createCommentFromEmail(
//             existingTicket,
//             senderEmail,
//             body,
//             messageId,
//             email,
//             attachments
//           );
//           return;
//         } else {
//           console.log(
//             `?? No existing ticket found with thread ID: ${threadId}`
//           );
//         }
//       }
//       // Find customer
//       const customer = await this.findCustomer(senderEmail);
//       // Create new ticket (even if customer not found, for external emails)
//       const ticket = await this.createTicket(
//         customer,
//         subject,
//         body,
//         senderEmail,
//         messageId,
//         threadId ?? "",
//         email,
//         senderName,
//         attachments
//       );
//       console.log(
//         `?? Ticket created: #${ticket.ticket_number} for ${
//           customer
//             ? `${customer.first_name} ${customer.last_name}`
//             : senderEmail
//         }`
//       );
//     } catch (error) {
//       console.error("? Error handling email:", error);
//     }
//   }
//   private async createCommentFromEmail(
//     ticket: any,
//     senderEmail: string,
//     body: string,
//     messageId?: string,
//     fullEmail?: ParsedEmail,
//     attachments?: any[]
//   ): Promise<void> {
//     try {
//       // Determine if this is from customer or internal user
//       const isCustomer =
//         ticket.customers?.email.toLowerCase() === senderEmail?.toLowerCase();
//       const cleanedBody = this.cleanBody(body);
//       console.log(`?? Adding comment to ticket #${ticket.ticket_number}`);
//       const attachment_urls = JSON.stringify(
//         attachments?.map((val: any) => val.fileUrl) || []
//       );
//       await prisma.ticket_comments.create({
//         data: {
//           ticket_id: ticket.id,
//           customer_id: isCustomer ? ticket.customers?.id : null,
//           user_id: isCustomer ? null : undefined,
//           comment_text: cleanedBody,
//           comment_type: "email_reply",
//           is_internal: false,
//           email_message_id: messageId,
//           attachment_urls,
//         },
//       });
//       // Save attachments if any
//       if (attachments && attachments.length > 0) {
//         await this.saveTicketAttachments(ticket.id, attachments);
//       }
//       // Update ticket timestamp
//       await prisma.tickets.update({
//         where: { id: ticket.id },
//         data: { updated_at: new Date() },
//       });
//     } catch (error) {
//       console.error("? Error creating comment from email:", error);
//     }
//   }
//   private async processEmailAttachments(
//     email: any,
//     ticketNumber?: string
//   ): Promise<any[]> {
//     const attachments: any[] = [];
//     try {
//       if (email.attachments && email.attachments.length > 0) {
//         console.log(`?? Processing ${email.attachments.length} attachment(s)`);
//         for (const attachment of email.attachments) {
//           try {
//             // Skip inline images that are embedded in HTML
//             if (attachment.cid && attachment.contentDisposition === "inline") {
//               continue;
//             }
//             // Validate file type and size
//             if (
//               !this.isAllowedFileType(
//                 attachment.filename || "",
//                 attachment.contentType || ""
//               )
//             ) {
//               console.warn(
//                 `? Skipping disallowed file type: ${attachment.filename}`
//               );
//               continue;
//             }
//             const maxSize = parseInt(
//               process.env.MAX_ATTACHMENT_SIZE || "10485760"
//             ); // 10MB default
//             if (attachment.size && attachment.size > maxSize) {
//               console.warn(
//                 `? Skipping oversized file: ${attachment.filename} (${attachment.size} bytes)`
//               );
//               continue;
//             }
//             // Generate unique filename for Backblaze B2
//             const timestamp = Date.now();
//             const sanitizedName = (attachment.filename || "unknown").replace(
//               /[^a-zA-Z0-9.-]/g,
//               "_"
//             );
//             const fileName = ticketNumber
//               ? `email-attachments/${ticketNumber}/${timestamp}_${sanitizedName}`
//               : `email-attachments/temp/${timestamp}_${sanitizedName}`;
//             console.log(
//               `?? Uploading ${attachment.filename} to Backblaze B2...`
//             );
//             const fileUrl = await uploadFile(
//               attachment.content,
//               fileName,
//               attachment.contentType || "application/octet-stream"
//             );
//             const attachmentData = {
//               originalName: attachment.filename || "unknown",
//               fileName: fileName,
//               fileUrl: fileUrl,
//               mimeType: attachment.contentType || "application/octet-stream",
//               size: attachment.size || attachment.content?.length || 0,
//               uploadedAt: new Date(),
//             };
//             attachments.push(attachmentData);
//             console.log(
//               `? Uploaded attachment: ${attachment.filename} ? ${fileUrl}`
//             );
//           } catch (attachmentError) {
//             console.error(
//               `? Error processing attachment ${attachment.filename}:`,
//               attachmentError
//             );
//           }
//         }
//       }
//     } catch (error) {
//       console.error("? Error processing email attachments:", error);
//     }
//     return attachments;
//   }
//   private async createTicket(
//     customer: any,
//     subject: string,
//     body: string,
//     senderEmail: string,
//     emailMessageId?: string,
//     threadId?: string,
//     fullEmail?: ParsedEmail,
//     senderNames?: string,
//     attachments?: any[]
//   ): Promise<any> {
//     const ticketNumber = `TCKT-${Date.now()}`;
//     const slaConfig = await prisma.sla_configurations.findFirst({
//       where: {
//         priority: "Medium",
//       },
//     });
//     const cleanedBody = this.cleanBody(body);
//     const attachment_urls = JSON.stringify(
//       attachments?.map((val: any) => val.fileUrl) || []
//     );
//     const tickets = await prisma.tickets.create({
//       data: {
//         ticket_number: ticketNumber,
//         customer_id: customer?.id || null,
//         customer_name: senderNames || "",
//         customer_email: senderEmail,
//         subject: this.cleanSubject(subject),
//         description: cleanedBody,
//         priority: slaConfig ? slaConfig.id : 0,
//         status: "Open",
//         source: "Email",
//         original_email_message_id: emailMessageId,
//         email_thread_id: threadId || emailMessageId,
//         attachment_urls,
//       },
//     });
//     if (attachments && attachments.length > 0) {
//       await this.saveTicketAttachments(tickets.id, attachments);
//     }
//     const updatedTicket = await prisma.tickets.update({
//       where: { id: tickets.id },
//       data: {
//         ticket_number: generateTicketNumber(tickets.id),
//       },
//     });
//     // ?? TRIGGER NEW TICKET NOTIFICATION
//     // await notificationService.notify(
//     //   "new_ticket",
//     //   [Number(assigned_agent_id)],
//     //   {
//     //     ticketId: tickets.id,
//     //     ticketNumber: tickets.ticket_number,
//     //     subject: tickets.subject,
//     //     priority: "Medium",
//     //     customerName:
//     //       tickets.customer_name || tickets.customer_email,
//     //   }
//     // );
//     return updatedTicket;
//   }
//   // Add this new method to the class:
//   // private async triggerNewTicketNotification(
//   //   ticket: any,
//   //   customer: any,
//   //   senderName: string
//   // ): Promise<void> {
//   //   try {
//   //     // Import the notification service
//   //     const notificationService = require("./notificationService").default;
//   //     // Get available agents (you can customize this logic)
//   //     const agents = await prisma.users.findMany({
//   //       where: {
//   //         // role: { in: ['AGENT', 'SUPERVISOR', 'ADMIN'] },
//   //         is_active: true,
//   //       },
//   //     });
//   //     if (agents.length > 0) {
//   //       await notificationService.notify(
//   //         "new_ticket",
//   //         agents.map((a) => a.id),
//   //         {
//   //           ticketId: tickets.id,
//   //           ticketNumber: ticket.ticket_number,
//   //           subject: ticket.subject,
//   //           priority: ticket.priority,
//   //           customerName:
//   //             senderName || customer?.first_name || ticket.customer_email,
//   //         }
//   //       );
//   //     }
//   //   } catch (error) {
//   //     console.error("? Error triggering new ticket notification:", error);
//   //   }
//   // }
//   private async saveTicketAttachments(
//     ticketId: number,
//     attachments: any[]
//   ): Promise<void> {
//     try {
//       const attachmentRecords = attachments.map((att) => ({
//         ticket_id: ticketId,
//         file_name: att.originalName,
//         original_file_name: att.originalName,
//         file_path: att.fileUrl,
//         file_size: att.size,
//         content_type: att.mimeType,
//         uploaded_by_type: "Customer",
//         uploaded_by: null,
//         created_at: att.uploadedAt,
//       }));
//       await prisma.ticket_attachments.createMany({
//         data: attachmentRecords,
//       });
//       console.log(
//         `? Saved ${attachments.length} attachment(s) for ticket ${ticketId}`
//       );
//     } catch (error) {
//       console.error(`? Error saving ticket attachments:`, error);
//     }
//   }
//   private isAllowedFileType(filename: string, mimeType: string): boolean {
//     const allowedExtensions = [
//       ".jpg",
//       ".jpeg",
//       ".png",
//       ".gif",
//       ".pdf",
//       ".doc",
//       ".docx",
//       ".txt",
//       ".zip",
//       ".xlsx",
//       ".pptx",
//       ".csv",
//     ];
//     const allowedMimeTypes = [
//       "image/jpeg",
//       "image/png",
//       "image/gif",
//       "application/pdf",
//       "application/msword",
//       "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
//       "text/plain",
//       "application/zip",
//       "application/vnd.ms-excel",
//       "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
//       "application/vnd.ms-powerpoint",
//       "application/vnd.openxmlformats-officedocument.presentationml.presentation",
//       "text/csv",
//     ];
//     const extension = path.extname(filename).toLowerCase();
//     return (
//       allowedExtensions.includes(extension) ||
//       allowedMimeTypes.includes(mimeType)
//     );
//   }
//   private cleanSubject(subject: string): string {
//     return subject
//       .replace(/^(Re:|RE:|Fwd:|FWD:|Fw:)\s*/i, "")
//       .replace(/\[.*?\]/g, "")
//       .trim()
//       .substring(0, 255);
//   }
//   private async findCustomer(email: string): Promise<any | null> {
//     try {
//       return await prisma.customers.findFirst({
//         where: {
//           email: email,
//         },
//       });
//     } catch (error) {
//       console.error("? Database error while finding customer:", error);
//       return null;
//     }
//   }
//   private async findTicketByThreadId(threadId: string): Promise<any | null> {
//     try {
//       const ticket = await prisma.tickets.findFirst({
//         where: {
//           email_thread_id: threadId,
//         },
//         include: {
//           customers: true,
//         },
//       });
//       return ticket;
//     } catch (error) {
//       console.error("? Error finding ticket by thread ID:", error);
//       return null;
//     }
//   }
//   private cleanBody(body: string): string {
//     // Basic email body cleanup
//     return (
//       body.replace(/\r\n/g, "\n").trim().substring(0, 10000) ||
//       "No content available"
//     );
//   }
//   // ? IMPROVED: Stop method
//   stop(): void {
//     console.log("?? Shutting down email service...");
//     this.stopPolling();
//     if (this.imap) {
//       this.imap.end();
//       this.imap = null;
//     }
//     console.log("?? Email service stopped");
//   }
// }
// // MAIN FUNCTION: Entry point of the application
// async function main(): Promise<void> {
//   const emailSystem = new SimpleEmailTicketSystem();
//   try {
//     await emailSystem.start();
//     // Keep the process running
//     process.on("SIGINT", () => {
//       console.log("\n?? Shutting down...");
//       emailSystem.stop();
//       slaMonitor.stop();
//       prisma.$disconnect();
//       process.exit(0);
//     });
//   } catch (error) {
//     console.error("? Failed to start email system:", error);
//     process.exit(1);
//   }
// }
// export { SimpleEmailTicketSystem, main };
// import fs from "fs";
// import path from "path";
// import Imap from "imap";
// import { simpleParser } from "mailparser";
// import { PrismaClient } from "@prisma/client";
// import * as dotenv from "dotenv";
// import { generateTicketNumber } from "../utils/GenerateTicket.js";
// import { uploadFile } from "../utils/blackbaze.js";
// dotenv.config();
// // TypeScript Interfaces
// interface EmailConfig {
//   user: string;
//   password: string;
//   host: string;
//   port: number;
//   connTimeout: number;
//   tls: boolean;
//   authTimeout: number;
//   tlsOptions: {
//     rejectUnauthorized: boolean;
//     debug: (msg: string) => void;
//   };
// }
// interface ParsedEmail {
//   from: {
//     value: Array<{
//       address: string;
//       name?: string;
//     }>;
//   };
//   subject?: string;
//   text?: string;
//   html?: string;
//   messageId?: string;
//   references?: string[];
//   inReplyTo?: string;
//   body?: any;
//   attachments?: any;
// }
// interface EmailConfigurationRecord {
//   id: number;
//   log_inst: number | null;
//   username: string | null;
//   password: string | null;
//   smtp_server: string;
//   smtp_port: number | null;
//   is_active: boolean | null;
// }
// // const emailConfiguration = await prisma.email_configurations.findFirst({
// //   where: { log_inst: 1 },
// // });
// // const prisma = new PrismaClient();
// // const emailConfig: EmailConfig = {
// //   user: emailConfiguration.username || process.env.SMTP_USERNAME!,
// //   password: emailConfiguration?.password || process.env.SMTP_PASSWORD!,
// //   host: emailConfiguration?.smtp_server || process.env.MAIL_HOST!,
// //   port: emailConfiguration?.smtp_port || 993,
// //   connTimeout: 60000, // 60 seconds connection timeout
// //   authTimeout: 30000,
// //   tls: true,
// //   tlsOptions: {
// //     rejectUnauthorized: false,
// //     debug: console.log, // <-- Add this line to allow self-signed certificates
// //   },
// // };
// const prisma = new PrismaClient();
// class SimpleEmailTicketSystem {
//   private imap: Imap | null = null;
//   private lastUid = 0;
//   private lastUidFilePath: string;
//   private emailConfig: EmailConfig | null = null;
//   private configId: number;
//   private logInst: number;
//   private pollingInterval: NodeJS.Timeout | null = null; // ? NEW: Polling timer
//   private isIdleSupported = false; // ? NEW: Track IDLE support
//   // Dynamic constructor - accepts configuration parameters
//   constructor(logInst: number = 1, configId?: number) {
//     this.logInst = logInst;
//     this.configId = configId || 0;
//     this.lastUidFilePath = path.join(__dirname, `lastUid_${logInst}.txt`);
//   }
//   // Dynamic configuration loader
//   private async loadEmailConfiguration(): Promise<EmailConfig> {
//     try {
//       let emailConfiguration: Partial<EmailConfigurationRecord> | null;
//       emailConfiguration = await prisma.email_configurations.findFirst({
//         where: { log_inst: 1 },
//       });
//       if (!emailConfiguration) {
//         throw new Error(
//           `No email configuration found for logInst: ${this.logInst} or configId: ${this.configId}`
//         );
//       }
//       return {
//         user: emailConfiguration.username || process.env.SMTP_USERNAME!,
//         password: emailConfiguration.password || process.env.SMTP_PASSWORD!,
//         host: emailConfiguration.smtp_server || process.env.MAIL_HOST!,
//         port: emailConfiguration.smtp_port || 993,
//         connTimeout: 60000,
//         authTimeout: 30000,
//         tls: true,
//         tlsOptions: {
//           rejectUnauthorized: false,
//           debug: console.log,
//         },
//       };
//     } catch (error) {
//       console.error("? Error loading email configuration:", error);
//       throw error;
//     }
//   }
//   // Initialize with dynamic configuration
//   private async initializeConnection(): Promise<void> {
//     if (!this.emailConfig) {
//       this.emailConfig = await this.loadEmailConfiguration();
//     }
//     if (this.imap) {
//       this.imap.destroy();
//     }
//     this.imap = new Imap(this.emailConfig);
//   }
//   async start(): Promise<void> {
//     await this.loadLastUid();
//     await this.initializeConnection();
//     return new Promise((resolve, reject) => {
//       if (!this.imap) {
//         reject(new Error("IMAP connection not initialized"));
//         return;
//       }
//       this.imap.once("ready", () => {
//         this.openInbox()
//           .then(() => {
//             this.listenForNewEmails();
//             // ? Check for new emails immediately on startup
//             this.fetchNewEmails();
//             // ? Start polling as fallback (every 30 seconds)
//             this.startPolling(30000);
//             resolve();
//           })
//           .catch(reject);
//       });
//       this.imap.once("error", reject);
//       // ? Handle connection closure
//       this.imap.once("close", () => {
//         console.log("?? Connection closed, attempting to reconnect...");
//         this.stopPolling();
//         setTimeout(() => this.start(), 5000); // Reconnect after 5 seconds
//       });
//       this.imap.connect();
//     });
//   }
//   private async loadLastUid(): Promise<void> {
//     try {
//       if (fs.existsSync(this.lastUidFilePath)) {
//         const content = await fs.promises.readFile(
//           this.lastUidFilePath,
//           "utf-8"
//         );
//         this.lastUid = parseInt(content, 10) || 0;
//         console.log(`?? Loaded lastUid: ${this.lastUid}`);
//       } else {
//         this.lastUid = 0;
//         console.log("?? lastUid file does not exist, starting from 0");
//       }
//     } catch (err) {
//       console.error("? Error loading lastUid file:", err);
//       this.lastUid = 0;
//     }
//   }
//   private async saveLastUid(newUid: number): Promise<void> {
//     try {
//       await fs.promises.writeFile(
//         this.lastUidFilePath,
//         newUid.toString(),
//         "utf-8"
//       );
//       this.lastUid = newUid;
//       console.log(`?? Saved lastUid: ${this.lastUid}`);
//     } catch (err) {
//       console.error("? Error saving lastUid file:", err);
//     }
//   }
//   private openInbox(): Promise<void> {
//     return new Promise((resolve, reject) => {
//       if (!this.imap) {
//         reject(new Error("IMAP not initialized"));
//         return;
//       }
//       this.imap.openBox("INBOX", false, (err, box) => {
//         if (err) {
//           console.error("? Failed to open inbox:", err);
//           return reject(err);
//         }
//         console.log(
//           `?? Inbox opened: total=${box.messages.total} unseen=${
//             box.messages.unseen || 0
//           } uidnext=${box.uidnext}`
//         );
//         // Check if server supports IDLE
//         if (this.imap?.serverSupports && this.imap.serverSupports("IDLE")) {
//           this.isIdleSupported = true;
//           console.log("? IMAP IDLE is supported");
//         } else {
//           console.log("?? IMAP IDLE not supported, using polling only");
//         }
//         // If first run and lastUid = 0, initialize to uidnext - 1 to skip old emails
//         if (this.lastUid === 0) {
//           this.lastUid = box.uidnext - 1;
//           this.saveLastUid(this.lastUid);
//           console.log(`Initial lastUid set to ${this.lastUid}`);
//         }
//         resolve();
//       });
//     });
//   }
//   // ? IMPROVED: Listen for new emails with IDLE support
//   private listenForNewEmails(): void {
//     if (!this.imap) return;
//     console.log("?? Setting up email listeners...");
//     // Listen for 'mail' event (triggered by IDLE or server push)
//     this.imap.on("mail", (numNewMsgs: number) => {
//       console.log(`?? Mail event triggered: ${numNewMsgs} new email(s)`);
//       this.fetchNewEmails();
//     });
//     // Listen for 'update' event (mailbox status changed)
//     this.imap.on("update", (seqno: number, info: any) => {
//       console.log(`?? Mailbox update event: seqno=${seqno}`);
//       this.fetchNewEmails();
//     });
//     // ? Enable IDLE mode if supported
//     if (this.isIdleSupported) {
//       this.enableIdle();
//     }
//   }
//   // ? NEW: Enable IMAP IDLE for real-time notifications
//   private enableIdle(): void {
//     if (!this.imap) return;
//     try {
//       console.log("?? Entering IDLE mode...");
//       // @ts-ignore - IDLE is not in type definitions but exists
//       this.imap.idle((err: any) => {
//         if (err) {
//           console.error("? IDLE error:", err);
//           return;
//         }
//         console.log("? IDLE mode activated");
//       });
//       // Exit IDLE and re-enter periodically (required by RFC)
//       setInterval(() => {
//         if (!this.imap) return;
//         console.log("?? Refreshing IDLE connection...");
//         // @ts-ignore
//         this.imap.idle((err: any) => {
//           if (err) console.error("? IDLE refresh error:", err);
//         });
//       }, 25 * 60 * 1000); // Refresh every 25 minutes (IMAP IDLE timeout is usually 29 min)
//     } catch (error) {
//       console.error("? Failed to enable IDLE:", error);
//     }
//   }
//   private startPolling(intervalMs: number = 30000): void {
//     console.log(`?? Starting polling every ${intervalMs / 1000} seconds...`);
//     this.pollingInterval = setInterval(() => {
//       try {
//         console.log(
//           `?? [${new Date().toISOString()}] Polling for new emails...`
//         );
//         this.fetchNewEmails();
//       } catch (error) {
//         console.error("? Polling error:", error);
//       }
//     }, intervalMs);
//   }
//   // ? NEW: Stop polling
//   private stopPolling(): void {
//     if (this.pollingInterval) {
//       clearInterval(this.pollingInterval);
//       this.pollingInterval = null;
//       console.log("?? Polling stopped");
//     }
//   }
//   private fetchNewEmails(): void {
//     if (!this.imap) return;
//     this.imap.openBox("INBOX", (err, box) => {
//       if (err) {
//         console.error("? Error fetching mailbox status:", err);
//         return;
//       }
//       console.log(
//         `Mailbox status: total=${box.messages.total} unseen=${box.messages.unseen} uidnext=${box.uidnext} uiOld=${this.lastUid} UiNew=${box.uidnext}`
//       );
//       const newUidNext = box.uidnext - 1;
//       if (newUidNext > this.lastUid) {
//         const uidRange = `${this.lastUid + 1}:${newUidNext}`;
//         console.log(`?? Fetching emails with UID range: ${uidRange}`);
//         if (!this.imap) return;
//         const fetcher = this.imap.fetch(uidRange, {
//           bodies: "",
//           markSeen: true,
//         });
//         fetcher.on("message", (msg, seqno) =>
//           this.processEmailMessage(msg, seqno)
//         );
//         fetcher.once("error", (err) => console.error("? Fetch error:", err));
//         fetcher.once("end", async () => {
//           console.log("? Finished fetching emails");
//           await this.saveLastUid(newUidNext);
//         });
//         console.log(`? Fetch complete up to UID: ${newUidNext}`);
//       } else {
//         console.log("?? No new emails to fetch");
//       }
//     });
//   }
//   //  ENTRY POINT: Start the email monitoring system
//   // async start(): Promise<void> {
//   //   return new Promise((resolve, reject) => {
//   //     this.imap.once("ready", () => {
//   //       console.log("? Connected to email server");
//   //       this.openInbox(); // ? CONNECTS TO: openInbox()
//   //       this.listenForNewEmails(); // ? CONNECTS TO: listenForNewEmails()
//   //       resolve();
//   //     });
//   //     this.imap.once("error", reject);
//   //     this.imap.connect(); // ? INITIATES CONNECTION
//   //   });
//   // }
//   // // //  STEP 1: Open the inbox folder
//   // private openInbox(): void {
//   //   this.imap.openBox("INBOX", false, (err: any, box: any) => {
//   //     if (err) {
//   //       console.error("? Failed to open inbox:", err);
//   //     } else {
//   //       console.log(
//   //         `?? Inbox opened: ${box.messages.total} total messages, ${box.messages.unseen} unseen`
//   //       );
//   //       this.fetchNewEmails(); // ? CONNECTS TO: fetchNewEmails() (initial fetch)
//   //     }
//   //   });
//   // }
//   // //  STEP 2: Listen for new emails in real-time
//   // private listenForNewEmails(): void {
//   //   this.imap.on("mail", (numNewMsgs: number) => {
//   //     console.log(`?? ${numNewMsgs} new email(s) received`);
//   //     this.fetchNewEmails(); // ? CONNECTS TO: fetchNewEmails() (on new mail)
//   //   });
//   // }
//   // //  STEP 3: Fetch all unread emails
//   // private fetchNewEmails(): void {
//   //   this.imap.search(["UNSEEN", "RECENT", "NEW"], (err: any, results: any) => {
//   //     if (err) {
//   //       console.error("? Search error:", err);
//   //       return;
//   //     }
//   //     console.log("Search results:", results);
//   //     if (!results || results.length === 0) {
//   //       console.log("?? No new emails to process");
//   //       return;
//   //     }
//   //     console.log(`?? Processing ${results.length} new email(s)`);
//   //     // Fetch email content
//   //     const fetch = this.imap.fetch(results, {
//   //       bodies: "",
//   //       markSeen: true,
//   //     });
//   //     fetch.on("message", (msg: any, seqno: any) => {
//   //       this.processEmailMessage(msg, seqno); // ? CONNECTS TO: processEmailMessage()
//   //     });
//   //   });
//   // }
//   //  STEP 4: Process individual email message
//   private processEmailMessage(msg: any, seqno: number): void {
//     let emailBuffer = "";
//     msg.on("body", (stream: any) => {
//       stream.on("data", (chunk: Buffer) => {
//         emailBuffer += chunk.toString("utf8");
//       });
//       stream.once("end", async () => {
//         try {
//           // Parse the email
//           const parsedEmail: any = await simpleParser(emailBuffer);
//           await this.handleParsedEmail(parsedEmail); // ? CONNECTS TO: handleParsedEmail()
//         } catch (error) {
//           console.error(`? Error processing email #${seqno}:`, error);
//         }
//       });
//     });
//   }
//   //  STEP 5: Handle parsed email and create ticket
//   // ? STEP 5: Handle parsed email and create ticket - IMPROVED VERSION
//   private async handleParsedEmail(email: ParsedEmail): Promise<void> {
//     try {
//       const senderEmail = email.from?.value?.[0]?.address?.toLowerCase();
//       const senderName =
//         email.from?.value?.[0]?.name ||
//         senderEmail?.split("@")[0] ||
//         "Unknown Sender";
//       const subject = email.subject || "No Subject";
//       // const body = email.html || email.text || "No content";
//       const body = email.html || `<pre>${email.text}</pre>`;
//       const messageId = email.messageId;
//       const references = email.references || [];
//       const inReplyTo = email.inReplyTo;
//       const threadId = references.length > 0 ? references[0] : inReplyTo;
//       console.log(`?? Extracted Thread ID: ${threadId}`, email);
//       if (!senderEmail) {
//         console.error("? No sender email found");
//         return;
//       }
//       // ? Process attachments (without ticket number for now)
//       let attachments = await this.processEmailAttachments(email);
//       console.log("Attachments : ", email.attachments, attachments);
//       let existingTicket = null;
//       if (threadId) {
//         existingTicket = await this.findTicketByThreadId(threadId);
//         console.log(`?? Extracted `, existingTicket);
//         if (existingTicket) {
//           await this.createCommentFromEmail(
//             existingTicket,
//             senderEmail,
//             body,
//             messageId,
//             email,
//             attachments
//           );
//           return;
//         } else {
//           console.log(` No existing ticket found with thread ID: ${threadId}`);
//         }
//       }
//       const customer = await this.findCustomer(senderEmail);
//       // if (!customer) {
//       //   console.log(`? Email ignored - ${senderEmail} is not a customer`);
//       //   return;
//       // }
//       const ticket = await this.createTicket(
//         customer,
//         subject,
//         body,
//         senderEmail,
//         messageId,
//         threadId ?? "",
//         email,
//         senderName,
//         attachments
//       );
//       console.log(
//         `Ticket created: #${ticket.ticket_number} for ${customer?.first_name} ${customer?.last_name}`
//       );
//     } catch (error) {
//       console.error("Error handling email:", error);
//     }
//   }
//   private async createCommentFromEmail(
//     ticket: any,
//     senderEmail: string,
//     body: string,
//     messageId?: string,
//     fullEmail?: ParsedEmail,
//     attachments?: any[]
//   ): Promise<void> {
//     try {
//       // Determine if this is from customer or internal user
//       const isCustomer =
//         ticket.customers?.email.toLowerCase() === senderEmail?.toLowerCase();
//       // ? Clean and process the email body
//       // const cleanedBody = this.cleanEmailBody(body, fullEmail);
//       const cleanedBody = this.cleanBody(body);
//       console.log(`Adding comment to ticket #${ticket.ticket_number} `);
//       const attachment_urls = JSON.stringify(
//         attachments?.map((val: any) => val.fileUrl)
//       );
//       const res = await prisma.ticket_comments.create({
//         data: {
//           ticket_id: ticket.id,
//           customer_id: isCustomer ? ticket.customers?.id : null,
//           user_id: isCustomer ? null : undefined,
//           comment_text: cleanedBody,
//           comment_type: "email_reply",
//           is_internal: false,
//           email_message_id: messageId,
//           attachment_urls,
//         },
//       });
//       // ? Save attachments if any
//       if (attachments && attachments.length > 0) {
//         await this.saveTicketAttachments(ticket.id, attachments);
//       }
//       // Update ticket timestamp
//       await prisma.tickets.update({
//         where: { id: ticket.id },
//         data: { updated_at: new Date() },
//       });
//     } catch (error) {
//       console.error("? Error creating comment from email:", error);
//     }
//   }
//   // ? CORRECTED: Process email attachments with Backblaze B2
//   private async processEmailAttachments(
//     email: any,
//     ticketNumber?: string
//   ): Promise<any[]> {
//     const attachments: any[] = [];
//     try {
//       if (email.attachments && email.attachments.length > 0) {
//         console.log(`?? Processing ${email.attachments.length} attachment(s)`);
//         for (const attachment of email.attachments) {
//           try {
//             // Skip inline images that are embedded in HTML
//             if (attachment.cid && attachment.contentDisposition === "inline") {
//               continue;
//             }
//             // Validate file type and size
//             if (
//               !this.isAllowedFileType(
//                 attachment.filename || "",
//                 attachment.contentType || ""
//               )
//             ) {
//               console.warn(
//                 `? Skipping disallowed file type: ${attachment.filename}`
//               );
//               continue;
//             }
//             const maxSize = parseInt(
//               process.env.MAX_ATTACHMENT_SIZE || "10485760"
//             ); // 10MB default
//             if (attachment.size && attachment.size > maxSize) {
//               console.warn(
//                 `? Skipping oversized file: ${attachment.filename} (${attachment.size} bytes)`
//               );
//               continue;
//             }
//             // Generate unique filename for Backblaze B2
//             const timestamp = Date.now();
//             const fileExtension =
//               path.extname(attachment.filename || "") || ".bin";
//             const sanitizedName = (attachment.filename || "unknown").replace(
//               /[^a-zA-Z0-9.-]/g,
//               "_"
//             ); // Replace special chars
//             const fileName = ticketNumber
//               ? `email-attachments/${ticketNumber}/${timestamp}_${sanitizedName}`
//               : `email-attachments/temp/${timestamp}_${sanitizedName}`;
//             // ? Upload to Backblaze B2
//             console.log(
//               `?? Uploading ${attachment.filename} to Backblaze B2...`
//             );
//             const fileUrl = await uploadFile(
//               attachment.content,
//               fileName,
//               attachment.contentType || "application/octet-stream"
//             );
//             const attachmentData = {
//               originalName: attachment.filename || "unknown",
//               fileName: fileName,
//               fileUrl: fileUrl,
//               mimeType: attachment.contentType || "application/octet-stream",
//               size: attachment.size || attachment.content?.length || 0,
//               uploadedAt: new Date(),
//             };
//             attachments.push(attachmentData);
//             console.log(
//               `? Uploaded attachment: ${attachment.filename} ? ${fileUrl}`
//             );
//           } catch (attachmentError) {
//             console.log("Error in attachment convert : ", attachmentError);
//             console.error(
//               `? Error processing attachment ${attachment.filename}:`,
//               attachmentError
//             );
//           }
//         }
//       }
//     } catch (error) {
//       console.error("? Error processing email attachments:", error);
//     }
//     return attachments;
//   }
//   // ? IMPROVED: Create ticket with better content handling
//   private async createTicket(
//     customer: any,
//     subject: string,
//     body: string,
//     senderEmail: string,
//     emailMessageId?: string,
//     threadId?: string,
//     fullEmail?: ParsedEmail,
//     senderNames?: string,
//     attachments?: any[]
//   ): Promise<any> {
//     const ticketNumber = `TCKT-${Date.now()}`;
//     const ids = await prisma.sla_configurations.findFirst({
//       where: {
//         priority: "Medium",
//       },
//     });
//     // ? Clean and process the email body
//     // const cleanedBody = this.cleanEmailBody(body, fullEmail);
//     const cleanedBody = this.cleanBody(body);
//     const attachment_urls = JSON.stringify(
//       attachments?.map((val: any) => val.fileUrl)
//     );
//     const tickets = await prisma.tickets.create({
//       data: {
//         ticket_number: ticketNumber,
//         customer_id: customer?.id || null,
//         customer_name: senderNames || "",
//         customer_email: senderEmail,
//         subject: this.cleanSubject(subject),
//         description: cleanedBody,
//         priority: ids ? ids?.id : 0,
//         status: "Open",
//         source: "Email",
//         original_email_message_id: emailMessageId,
//         email_thread_id: threadId || emailMessageId,
//         attachment_urls,
//       },
//     });
//     if (attachments && attachments.length > 0) {
//       await this.saveTicketAttachments(tickets.id, attachments);
//     }
//     return await prisma.tickets.update({
//       where: { id: tickets.id },
//       data: {
//         ticket_number: generateTicketNumber(tickets.id),
//       },
//     });
//   }
//   // ? NEW: Save ticket attachments to database
//   private async saveTicketAttachments(
//     ticketId: number,
//     attachments: any[]
//   ): Promise<void> {
//     try {
//       const attachmentRecords = attachments.map((att) => ({
//         ticket_id: ticketId,
//         file_name: att.originalName,
//         original_file_name: att.originalName,
//         file_path: att.fileUrl, // Store Backblaze B2 URL
//         file_size: att.size,
//         content_type: att.mimeType,
//         uploaded_by_type: "Customer",
//         uploaded_by: null, // From email, so no user
//         created_at: att.uploadedAt,
//       }));
//       await prisma.ticket_attachments.createMany({
//         data: attachmentRecords,
//       });
//       console.log(
//         `? Saved ${attachments.length} Backblaze B2 attachment(s) for ticket ${ticketId}`
//       );
//     } catch (error) {
//       console.error(`? Error saving ticket attachments:`, error);
//     }
//   }
//   // ? Utility: Check if file type is allowed
//   private isAllowedFileType(filename: string, mimeType: string): boolean {
//     const allowedExtensions = [
//       ".jpg",
//       ".jpeg",
//       ".png",
//       ".gif",
//       ".pdf",
//       ".doc",
//       ".docx",
//       ".txt",
//       ".zip",
//       ".xlsx",
//       ".pptx",
//       ".csv",
//     ];
//     const allowedMimeTypes = [
//       "image/jpeg",
//       "image/png",
//       "image/gif",
//       "application/pdf",
//       "application/msword",
//       "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
//       "text/plain",
//       "application/zip",
//       "application/vnd.ms-excel",
//       "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
//       "application/vnd.ms-powerpoint",
//       "application/vnd.openxmlformats-officedocument.presentationml.presentation",
//       "text/csv",
//     ];
//     const extension = path.extname(filename).toLowerCase();
//     return (
//       allowedExtensions.includes(extension) ||
//       allowedMimeTypes.includes(mimeType)
//     );
//   }
//   // ? IMPROVED: Clean email subject
//   private cleanSubject(subject: string): string {
//     return subject
//       .replace(/^(Re:|RE:|Fwd:|FWD:|Fw:)\s*/i, "")
//       .replace(/\[.*?\]/g, "") // Remove bracketed text like [EXTERNAL]
//       .trim()
//       .substring(0, 255);
//   }
//   //  STEP 6: Find customer in database
//   private async findCustomer(email: string): Promise<any | null> {
//     try {
//       await prisma.$connect();
//       return await prisma.customers.findFirst({
//         where: {
//           email: email,
//         },
//       });
//     } catch (error) {
//       console.error("? Database error while finding customer:", error);
//       return null;
//     }
//   }
//   // ? NEW: Find ticket by Thread ID (most reliable method)
//   private async findTicketByThreadId(threadId: string): Promise<any | null> {
//     try {
//       const ticket = await prisma.tickets.findFirst({
//         where: {
//           email_thread_id: threadId, // ? Make sure this matches your DB column name
//         },
//         include: {
//           customers: true,
//         },
//       });
//       if (ticket) {
//         console.log(`? Found existing ticket: #${ticket.ticket_number}`);
//       } else {
//         console.log(`? No existing ticket found with thread ID: ${threadId}`);
//       }
//       return ticket;
//     } catch (error) {
//       console.error("? Error finding ticket by thread ID:", error);
//       return null;
//     }
//   }
//   // ? NEW: Create comment from email reply
//   // private async createCommentFromEmail(
//   //   ticket: any,
//   //   senderEmail: string,
//   //   body: string,
//   //   messageId?: string
//   // ): Promise<void> {
//   //   try {
//   //     // Determine if this is from customer or internal user
//   //     const isCustomer =
//   //       ticket.customers.email.toLowerCase() === senderEmail.toLowerCase();
//   //     await prisma.ticket_comments.create({
//   //       data: {
//   //         ticket_id: ticket.id,
//   //         customer_id: isCustomer ? ticket.customers.id : null,
//   //         user_id: isCustomer ? null : undefined, // You might want to find user by email
//   //         comment_text: this.cleanBody(body),
//   //         comment_type: "email_reply",
//   //         is_internal: false,
//   //         email_message_id: messageId,
//   //       },
//   //     });
//   //     // Update ticket timestamp
//   //     await prisma.tickets.update({
//   //       where: { id: ticket.id },
//   //       data: { updated_at: new Date() },
//   //     });
//   //   } catch (error) {
//   //     console.error("? Error creating comment from email:", error);
//   //   }
//   // }
//   //  STEP 7: Create ticket from email
//   // private async createTicket(
//   //   customer: any,
//   //   subject: string,
//   //   body: string,
//   //   senderEmail: string,
//   //   emailMessageId?: string, // ? NEW: Original email message ID
//   //   threadId?: string // ? NEW: Email thread ID
//   // ): Promise<any> {
//   //   const ticketNumber = `TCKT-${Date.now()}`;
//   //   return await prisma.tickets.create({
//   //     data: {
//   //       ticket_number: ticketNumber,
//   //       customer_id: customer.id,
//   //       subject: this.cleanSubject(subject),
//   //       description: this.cleanBody(body),
//   //       priority: "Medium",
//   //       status: "Open",
//   //       source: "Email",
//   //       original_email_message_id: emailMessageId, // ? Store original email ID
//   //       email_thread_id: threadId || emailMessageId, // ? Store thread ID
//   //     },
//   //   });
//   // }
//   //  UTILITY: Clean email subject (remove Re:, Fwd: etc.)
//   // private cleanSubject(subject: string): string {
//   //   return subject
//   //     .replace(/^(Re:|RE:|Fwd:|FWD:|Fw:)\s*/i, "")
//   //     .trim()
//   //     .substring(0, 255);
//   // }
//   //  UTILITY: Clean email body (remove signatures, replies)
//   private cleanBody(body: string): string {
//     return body.replace("\n", "");
//     const lines = body.split("\n");
//     const cleanLines: string[] = [];
//     for (const line of lines) {
//       const trimmed = line.trim();
//       // Stop at signature indicators
//       if (
//         trimmed.match(/^--\s*$/) ||
//         trimmed.match(/^From:.*$/i) ||
//         trimmed.match(/^Sent:.*$/i)
//       ) {
//         break;
//       }
//       if (trimmed.length > 0) {
//         cleanLines.push(trimmed);
//       }
//     }
//     return cleanLines.join("\n").trim() || "No content available";
//   }
//   //  Stop the service
//   stop(): void {
//     if (!this.imap) return;
//     this.imap.end();
//     console.log("?? Email service stopped");
//   }
// }
// // MAIN FUNCTION: Entry point of the application
// async function main(): Promise<void> {
//   const emailSystem = new SimpleEmailTicketSystem();
//   try {
//     await emailSystem.start(); // ? STARTS THE ENTIRE SYSTEM
//     console.log("?? Email ticket system is running...");
//     // Keep the process running
//     process.on("SIGINT", () => {
//       console.log("\n?? Shutting down...");
//       emailSystem.stop();
//       prisma.$disconnect();
//       process.exit(0);
//     });
//   } catch (error) {
//     console.error("? Failed to start email system:", error);
//     process.exit(1);
//   }
// }
// export { SimpleEmailTicketSystem, main };
