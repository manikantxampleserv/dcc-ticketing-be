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
exports.ZendeskTicketImportService = void 0;
const axios_1 = __importDefault(require("axios"));
const client_1 = require("@prisma/client");
// import ExcelJS from "exceljs";
// import { uploadToBackblaze } from "../types/uploadBackblaze.js";
const blackbaze_1 = require("./blackbaze");
const GenerateTicket_1 = require("./GenerateTicket");
const ticketController_controller_1 = require("../v1/controllers/ticketController.controller");
const p_limit_1 = __importDefault(require("p-limit"));
const limit = (0, p_limit_1.default)(2); // max 2 parallel requests
const prisma = new client_1.PrismaClient();
const ZENDESK_DOMAIN = process.env.ZENDESK_DOMAIN || "https://dcctz.zendesk.com";
const ZENDESK_CLIENT_ID = process.env.ZENDESK_CLIENT_ID || "";
const ZENDESK_CLIENT_SECRET = process.env.ZENDESK_CLIENT_SECRET || "";
// Token cache in memory
let cachedAccessToken = null;
let tokenExpiresAt = 0;
const getZendeskAccessToken = (...args_1) => __awaiter(void 0, [...args_1], void 0, function* (forceRefresh = false) {
    const now = Date.now();
    // Return cached token if still valid (with a 60-second safety buffer)
    if (!forceRefresh && cachedAccessToken && now < tokenExpiresAt - 60000) {
        return cachedAccessToken;
    }
    if (!ZENDESK_CLIENT_ID || !ZENDESK_CLIENT_SECRET) {
        throw new Error("Missing ZENDESK_CLIENT_ID or ZENDESK_CLIENT_SECRET in environment variables.");
    }
    const response = yield axios_1.default.post(`${ZENDESK_DOMAIN}/oauth/tokens`, {
        grant_type: "client_credentials",
        client_id: ZENDESK_CLIENT_ID,
        client_secret: ZENDESK_CLIENT_SECRET,
        scope: "read",
    }, {
        headers: { "Content-Type": "application/json" },
    });
    cachedAccessToken = response.data.access_token;
    // expires_in is returned in seconds (typically 3600)
    const expiresInMs = (response.data.expires_in || 3600) * 1000;
    tokenExpiresAt = now + expiresInMs;
    return cachedAccessToken;
});
const mapZendeskStatus = (status) => {
    switch ((status || "").toLowerCase()) {
        case "pending":
            return "Waiting for Customer Response";
        case "hold":
            return "In Progress";
        case "solved":
            return "Resolved";
        case "closed":
            return "Closed";
        case "new":
            return "New";
        case "open":
        default:
            return "Open";
    }
};
// Zendesk → SLA Priority Mapping
const zendeskToSLAPriority = {
    urgent: "Critical",
    high: "High",
    normal: "Medium",
    low: "Low",
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastRequestTime = 0;
const safeAxios = (url_1, ...args_1) => __awaiter(void 0, [url_1, ...args_1], void 0, function* (url, options = {}, retries = 5) {
    var _a, _b;
    let tokenRefreshed = false;
    while (retries > 0) {
        try {
            // ✅ GLOBAL THROTTLE (200ms gap)
            const now = Date.now();
            const diff = now - lastRequestTime;
            if (diff < 200) {
                yield sleep(200 - diff);
            }
            lastRequestTime = Date.now();
            // Get valid Bearer token
            const token = yield getZendeskAccessToken();
            return yield axios_1.default.get(url, Object.assign(Object.assign({}, options), { headers: Object.assign(Object.assign({}, options.headers), { Authorization: `Bearer ${token}`, Accept: "application/json" }) }));
        }
        catch (err) {
            // Handle Rate Limiting (429)
            if (((_a = err.response) === null || _a === void 0 ? void 0 : _a.status) === 429) {
                const retryAfter = err.response.headers["retry-after"];
                const wait = retryAfter ? Number(retryAfter) * 1000 : 10000;
                console.log(`429 → waiting ${wait / 1000}s`);
                yield sleep(wait);
                retries--;
            }
            // Handle Expired Token Mid-Run (401)
            else if (((_b = err.response) === null || _b === void 0 ? void 0 : _b.status) === 401 && !tokenRefreshed) {
                console.log("401 → refreshing Zendesk OAuth token...");
                yield getZendeskAccessToken(true);
                tokenRefreshed = true;
            }
            else {
                throw err;
            }
        }
    }
    throw new Error("Max retries exceeded");
});
const INITIAL_IMPORT_SETTING_KEY = "zendesk_initial_import_info";
const VALID_ZENDESK_STATUSES = [
    "new",
    "open",
    "pending",
    "hold",
    "solved",
    "closed",
];
class ZendeskTicketImportService {
    static persistImportSummary(summary) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield prisma.system_settings.upsert({
                    where: { setting_key: INITIAL_IMPORT_SETTING_KEY },
                    create: {
                        setting_key: INITIAL_IMPORT_SETTING_KEY,
                        setting_value: JSON.stringify(summary),
                        description: "Last Zendesk initial ticket import summary",
                        data_type: "JSON",
                    },
                    update: {
                        setting_value: JSON.stringify(summary),
                        updated_at: new Date(),
                    },
                });
            }
            catch (err) {
                console.warn("⚠️ Failed to persist Zendesk import summary:", err);
            }
        });
    }
    static getImportStatus() {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.isImporting && this.lastImportSummary.status === "idle") {
                try {
                    const saved = yield prisma.system_settings.findUnique({
                        where: { setting_key: INITIAL_IMPORT_SETTING_KEY },
                    });
                    if (saved === null || saved === void 0 ? void 0 : saved.setting_value) {
                        const parsed = JSON.parse(saved.setting_value);
                        if (parsed && typeof parsed === "object") {
                            this.lastImportSummary = Object.assign(Object.assign({}, this.lastImportSummary), parsed);
                        }
                    }
                }
                catch (_a) {
                    // Ignore parse errors
                }
            }
            return Object.assign(Object.assign({}, this.lastImportSummary), { isImporting: this.isImporting });
        });
    }
    static resolveZendeskUser(zendeskUserId, userMap) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            if (!zendeskUserId)
                return null;
            if (userMap[zendeskUserId])
                return userMap[zendeskUserId];
            try {
                const res = yield safeAxios(`${ZENDESK_DOMAIN}/api/v2/users/${zendeskUserId}.json`);
                const u = (_a = res.data) === null || _a === void 0 ? void 0 : _a.user;
                if (u) {
                    userMap[zendeskUserId] = {
                        email: (_b = u.email) === null || _b === void 0 ? void 0 : _b.toLowerCase(),
                        name: u.name,
                    };
                    return userMap[zendeskUserId];
                }
            }
            catch (_c) {
                // Ignore unresolvable Zendesk user IDs
            }
            return null;
        });
    }
    /*********** Initial Import via Zendesk Search Export API *******/
    static importTickets(options) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v;
            if (this.isImporting) {
                return Object.assign({ alreadyRunning: true }, (yield this.getImportStatus()));
            }
            const validSet = new Set(VALID_ZENDESK_STATUSES);
            let excludedStatuses = Array.isArray(options === null || options === void 0 ? void 0 : options.excludedStatuses)
                ? Array.from(new Set(options.excludedStatuses
                    .map((s) => String(s).trim().toLowerCase())
                    .filter((s) => validSet.has(s))))
                : ["closed"];
            if ((options === null || options === void 0 ? void 0 : options.excludeSolved) && !excludedStatuses.includes("solved")) {
                excludedStatuses.push("solved");
            }
            if (!Array.isArray(options === null || options === void 0 ? void 0 : options.excludedStatuses) &&
                !excludedStatuses.includes("closed")) {
                excludedStatuses.push("closed");
            }
            let createdFromDate = null;
            if (options === null || options === void 0 ? void 0 : options.createdFrom) {
                const parsed = new Date(options.createdFrom);
                if (!Number.isNaN(parsed.getTime())) {
                    createdFromDate = parsed;
                }
            }
            this.isImporting = true;
            this.lastImportSummary = {
                status: "running",
                startedAt: new Date().toISOString(),
                imported: 0,
                skipped: 0,
                failed: 0,
                totalScanned: 0,
                createdFrom: createdFromDate ? createdFromDate.toISOString() : null,
                excludedStatuses,
            };
            try {
                console.log(`Starting Zendesk Initial Ticket Import (createdFrom=${this.lastImportSummary.createdFrom || "ALL"}, excluded=${excludedStatuses.join(",") || "NONE"})...`);
                const queryParts = excludedStatuses.map((s) => `-status:${s}`);
                if (createdFromDate) {
                    queryParts.push(`created>=${createdFromDate.toISOString()}`);
                }
                const query = queryParts.join(" ").trim() || "type:ticket";
                let url = `${ZENDESK_DOMAIN}/api/v2/search/export.json?filter[type]=ticket&page[size]=100&query=${encodeURIComponent(query)}`;
                const slaPriorities = yield prisma.sla_configurations.findMany({
                    where: { is_active: true },
                });
                const slaPriorityMap = {};
                slaPriorities.forEach((p) => {
                    slaPriorityMap[p.priority] = p.id;
                });
                const fallbackSlaId = (_b = (_a = slaPriorityMap["Medium"]) !== null && _a !== void 0 ? _a : slaPriorityMap["Low"]) !== null && _b !== void 0 ? _b : (_c = slaPriorities[0]) === null || _c === void 0 ? void 0 : _c.id;
                if (!fallbackSlaId) {
                    throw new Error("No active SLA configuration found to assign imported tickets.");
                }
                /* -------- LOAD USERS, CUSTOMERS & CATEGORIES ONCE -------- */
                const [users, customers, categories] = yield Promise.all([
                    prisma.users.findMany(),
                    prisma.customers.findMany(),
                    prisma.categories.findMany({ where: { is_active: true } }),
                ]);
                const userEmailMap = {};
                users.forEach((u) => {
                    userEmailMap[u.email.toLowerCase()] = u.id;
                });
                const customerEmailMap = {};
                const customerDomainMap = {};
                customers.forEach((c) => {
                    var _a;
                    const emailLower = (_a = c.email) === null || _a === void 0 ? void 0 : _a.toLowerCase();
                    if (emailLower)
                        customerEmailMap[emailLower] = c.id;
                    const domain = emailLower === null || emailLower === void 0 ? void 0 : emailLower.split("@")[1];
                    if (domain && !customerDomainMap[domain]) {
                        customerDomainMap[domain] = c.id;
                    }
                });
                const categoryNameMap = {};
                categories.forEach((cat) => {
                    if (cat.category_name) {
                        categoryNameMap[cat.category_name.trim().toLowerCase()] = cat.id;
                    }
                });
                const userMap = {};
                const excludedSet = new Set(excludedStatuses);
                while (url) {
                    const response = yield safeAxios(url);
                    const tickets = ((_d = response.data) === null || _d === void 0 ? void 0 : _d.results) || ((_e = response.data) === null || _e === void 0 ? void 0 : _e.tickets) || [];
                    (((_f = response.data) === null || _f === void 0 ? void 0 : _f.users) || []).forEach((u) => {
                        var _a;
                        userMap[u.id] = {
                            email: (_a = u.email) === null || _a === void 0 ? void 0 : _a.toLowerCase(),
                            name: u.name,
                        };
                    });
                    for (const t of tickets) {
                        this.lastImportSummary.totalScanned += 1;
                        const statusLower = (t.status || "").toLowerCase();
                        if (excludedSet.has(statusLower)) {
                            this.lastImportSummary.skipped += 1;
                            continue;
                        }
                        const createdAt = t.created_at ? new Date(t.created_at) : new Date();
                        if (createdFromDate && createdAt < createdFromDate) {
                            this.lastImportSummary.skipped += 1;
                            continue;
                        }
                        try {
                            const exists = yield prisma.tickets.findFirst({
                                where: { zendesk_ticket_id: Number(t.id) },
                                select: { id: true },
                            });
                            if (exists) {
                                this.lastImportSummary.skipped += 1;
                                continue;
                            }
                            let email = (_k = (_j = (_h = (_g = t === null || t === void 0 ? void 0 : t.via) === null || _g === void 0 ? void 0 : _g.source) === null || _h === void 0 ? void 0 : _h.from) === null || _j === void 0 ? void 0 : _j.address) === null || _k === void 0 ? void 0 : _k.toLowerCase();
                            let name = (_o = (_m = (_l = t === null || t === void 0 ? void 0 : t.via) === null || _l === void 0 ? void 0 : _l.source) === null || _m === void 0 ? void 0 : _m.from) === null || _o === void 0 ? void 0 : _o.name;
                            if (!email && t.requester_id) {
                                const reqUser = yield this.resolveZendeskUser(t.requester_id, userMap);
                                email = reqUser === null || reqUser === void 0 ? void 0 : reqUser.email;
                                name = name || (reqUser === null || reqUser === void 0 ? void 0 : reqUser.name);
                            }
                            /* -------- CUSTOMER EMAIL / DOMAIN MATCH -------- */
                            let customerId = null;
                            if (email) {
                                customerId = customerEmailMap[email] || null;
                                if (!customerId && email.includes("@")) {
                                    const domain = email.split("@")[1];
                                    customerId = customerDomainMap[domain] || null;
                                }
                            }
                            /* -------- ASSIGNEE MATCH -------- */
                            let assigneeId = null;
                            const zendeskAssignee = yield this.resolveZendeskUser(t.assignee_id, userMap);
                            if (zendeskAssignee === null || zendeskAssignee === void 0 ? void 0 : zendeskAssignee.email) {
                                assigneeId = userEmailMap[zendeskAssignee.email] || null;
                            }
                            /* -------- CATEGORY MATCH -------- */
                            let categoryId = null;
                            if (t.type) {
                                categoryId =
                                    categoryNameMap[String(t.type).trim().toLowerCase()] || null;
                            }
                            if (!categoryId && Array.isArray(t.tags)) {
                                for (const tag of t.tags) {
                                    const matched = categoryNameMap[String(tag).trim().toLowerCase()];
                                    if (matched) {
                                        categoryId = matched;
                                        break;
                                    }
                                }
                            }
                            const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";
                            const slaPriorityId = (_p = slaPriorityMap[slaPriorityName]) !== null && _p !== void 0 ? _p : fallbackSlaId;
                            const formattedStatus = mapZendeskStatus(t.status);
                            const updatedAt = t.updated_at
                                ? new Date(t.updated_at)
                                : createdAt;
                            const resolvedAt = formattedStatus === "Resolved"
                                ? t.solved_at
                                    ? new Date(t.solved_at)
                                    : updatedAt
                                : null;
                            const closedAt = formattedStatus === "Closed" ? updatedAt : null;
                            const plainDescription = String(t.description || "")
                                .replace(/<[^>]+>/g, " ")
                                .replace(/\s+/g, " ")
                                .trim();
                            const sortDescription = plainDescription
                                ? plainDescription.slice(0, 200)
                                : null;
                            const ticket = yield prisma.tickets.create({
                                data: {
                                    ticket_number: `ZD-${t.id}-${Date.now()}`,
                                    subject: t.subject || "No Subject",
                                    zendesk_ticket_id: Number(t.id),
                                    description: t.description || "",
                                    email_body_text: t.description || "",
                                    sort_description: sortDescription,
                                    priority: slaPriorityId,
                                    status: formattedStatus,
                                    source: ((_q = t.via) === null || _q === void 0 ? void 0 : _q.channel) || "Email",
                                    tags: Array.isArray(t.tags) ? t.tags.join(",") : null,
                                    category_id: categoryId,
                                    customer_id: customerId,
                                    assigned_agent_id: assigneeId,
                                    created_at: createdAt,
                                    updated_at: updatedAt,
                                    resolved_at: resolvedAt,
                                    closed_at: closedAt,
                                    customer_email: email || null,
                                    customer_name: name || null,
                                },
                            });
                            const finalTicketNumber = (0, GenerateTicket_1.generateTicketNumber)(ticket.id);
                            if (formattedStatus !== "Resolved" && formattedStatus !== "Closed") {
                                yield (0, ticketController_controller_1.generateSLAHistory)(ticket.id, slaPriorityId, createdAt).catch((slaErr) => console.error("SLA history generation error:", slaErr));
                            }
                            this.lastImportSummary.imported += 1;
                            console.log("Ticket Imported:", finalTicketNumber);
                            const firstAgentReplyAt = yield limit(() => this.importComments(t.id, ticket.id, userMap, customerDomainMap, userEmailMap));
                            yield prisma.tickets.update({
                                where: { id: ticket.id },
                                data: Object.assign({ ticket_number: finalTicketNumber, created_at: createdAt, updated_at: updatedAt }, (firstAgentReplyAt
                                    ? { first_response_at: firstAgentReplyAt }
                                    : {})),
                            });
                        }
                        catch (ticketErr) {
                            this.lastImportSummary.failed += 1;
                            console.error(`❌ Failed to import Zendesk ticket ${t === null || t === void 0 ? void 0 : t.id}:`, (ticketErr === null || ticketErr === void 0 ? void 0 : ticketErr.message) || ticketErr);
                        }
                    }
                    url = ((_s = (_r = response.data) === null || _r === void 0 ? void 0 : _r.meta) === null || _s === void 0 ? void 0 : _s.has_more)
                        ? ((_u = (_t = response.data) === null || _t === void 0 ? void 0 : _t.links) === null || _u === void 0 ? void 0 : _u.next) || null
                        : ((_v = response.data) === null || _v === void 0 ? void 0 : _v.next_page) || null;
                }
                this.lastImportSummary.status = "completed";
                this.lastImportSummary.finishedAt = new Date().toISOString();
                yield this.persistImportSummary(this.lastImportSummary);
                console.log(`Zendesk Initial Ticket Import Completed: imported=${this.lastImportSummary.imported}, skipped=${this.lastImportSummary.skipped}, failed=${this.lastImportSummary.failed}`);
                return yield this.getImportStatus();
            }
            catch (error) {
                this.lastImportSummary.status = "failed";
                this.lastImportSummary.finishedAt = new Date().toISOString();
                this.lastImportSummary.error = (error === null || error === void 0 ? void 0 : error.message) || "Unknown import error";
                yield this.persistImportSummary(this.lastImportSummary);
                console.error("Ticket Import Error:", error.message);
                throw error;
            }
            finally {
                this.isImporting = false;
            }
        });
    }
    static importComments(zendeskTicketId, localTicketId, userMap, customerDomainMap, userEmailMap) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e, _f, _g, _h, _j;
            let firstAgentReplyAt = null;
            try {
                const url = `${ZENDESK_DOMAIN}/api/v2/tickets/${zendeskTicketId}/comments.json`;
                // const response = await axios.get(url, { auth: AUTH });
                const response = yield safeAxios(url);
                const comments = response.data.comments || [];
                for (const c of comments) {
                    // ✅ prevent duplicate comments safely (only check message_id when present)
                    const msgId = (_b = (_a = c.metadata) === null || _a === void 0 ? void 0 : _a.system) === null || _b === void 0 ? void 0 : _b.message_id;
                    if (msgId) {
                        const existsComment = yield prisma.ticket_comments.findFirst({
                            where: { email_message_id: msgId },
                        });
                        if (existsComment)
                            continue;
                    }
                    let userId = null;
                    let customerId = null;
                    let attachmentUrls = [];
                    const zendeskAuthor = yield this.resolveZendeskUser(c.author_id, userMap);
                    const authorEmail = (_c = zendeskAuthor === null || zendeskAuthor === void 0 ? void 0 : zendeskAuthor.email) === null || _c === void 0 ? void 0 : _c.toLowerCase();
                    if (authorEmail) {
                        userId = userEmailMap[authorEmail] || null;
                        if (!userId) {
                            const domain = authorEmail.split("@")[1];
                            customerId = customerDomainMap[domain] || null;
                        }
                    }
                    /* -------- CC HANDLING (OPTIMIZED) -------- */
                    const recipients = ((_f = (_e = (_d = c === null || c === void 0 ? void 0 : c.via) === null || _d === void 0 ? void 0 : _d.source) === null || _e === void 0 ? void 0 : _e.from) === null || _f === void 0 ? void 0 : _f.original_recipients) || [];
                    const ccData = [];
                    for (const recipient of recipients) {
                        const email = recipient.toLowerCase();
                        if (email.includes("@dcctz.zendesk.com"))
                            continue;
                        const userId = userEmailMap[email] || null;
                        if (userId) {
                            ccData.push({ ticket_id: localTicketId, user_id: userId });
                        }
                        else {
                            ccData.push({
                                ticket_id: localTicketId,
                                others_of_ticket_cc: email,
                            });
                        }
                    }
                    if (ccData.length) {
                        yield prisma.cc_of_ticket.createMany({
                            data: ccData,
                            // skipDuplicates: true,
                        });
                    }
                    /* -------- ATTACHMENTS -------- */
                    if ((_g = c.attachments) === null || _g === void 0 ? void 0 : _g.length) {
                        const attachmentLimit = (0, p_limit_1.default)(1);
                        attachmentUrls = yield Promise.all(c.attachments.map((a) => attachmentLimit(() => __awaiter(this, void 0, void 0, function* () {
                            yield sleep(300);
                            const fileResponse = yield safeAxios(a.content_url, {
                                responseType: "arraybuffer",
                            });
                            const buffer = Buffer.from(fileResponse.data);
                            const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;
                            return (0, blackbaze_1.uploadFile)(buffer, fileName, a.content_type);
                        }))));
                    }
                    /* -------- SAVE COMMENT -------- */
                    const commentCreatedAt = new Date(c.created_at);
                    if (userId && c.public && (!firstAgentReplyAt || commentCreatedAt < firstAgentReplyAt)) {
                        firstAgentReplyAt = commentCreatedAt;
                    }
                    yield prisma.ticket_comments.create({
                        data: {
                            ticket_id: localTicketId,
                            comment_text: c.html_body || c.body,
                            email_body_text: c.plain_body,
                            comment_type: c.public ? "public" : "internal",
                            is_internal: !c.public,
                            email_message_id: ((_j = (_h = c.metadata) === null || _h === void 0 ? void 0 : _h.system) === null || _j === void 0 ? void 0 : _j.message_id) || null,
                            created_at: commentCreatedAt,
                            user_id: userId,
                            customer_id: customerId,
                            attachment_urls: attachmentUrls.length
                                ? attachmentUrls.join(",")
                                : null,
                        },
                    });
                }
                // for (const c of comments) {
                //   await new Promise((r) => setTimeout(r, 200));
                //   let userId = null;
                //   let customerId = null;
                //   let attachmentUrls: string[] = [];
                //   const zendeskAuthor = userMap[c.author_id];
                //   const authorEmail = zendeskAuthor?.email?.toLowerCase();
                //   if (authorEmail) {
                //     userId = userEmailMap[authorEmail] || null;
                //     if (!userId) {
                //       const domain = authorEmail.split("@")[1];
                //       customerId = customerDomainMap[domain] || null;
                //     }
                //   }
                //   const recipients = c?.via?.source?.from?.original_recipients || [];
                //   for (const recipient of recipients) {
                //     const email = recipient.toLowerCase();
                //     /* skip zendesk system emails if needed */
                //     if (email.includes("@dcctz.zendesk.com")) continue;
                //     const userId = userEmailMap[email] || null;
                //     if (userId) {
                //       const exists = await prisma.cc_of_ticket.findFirst({
                //         where: {
                //           ticket_id: localTicketId,
                //           user_id: userId,
                //         },
                //       });
                //       if (!exists) {
                //         await prisma.cc_of_ticket.create({
                //           data: {
                //             ticket_id: localTicketId,
                //             user_id: userId,
                //           },
                //         });
                //       }
                //     } else {
                //       const exists = await prisma.cc_of_ticket.findFirst({
                //         where: {
                //           ticket_id: localTicketId,
                //           others_of_ticket_cc: email,
                //         },
                //       });
                //       if (!exists) {
                //         await prisma.cc_of_ticket.create({
                //           data: {
                //             ticket_id: localTicketId,
                //             others_of_ticket_cc: email,
                //           },
                //         });
                //       }
                //     }
                //   }
                //   /* -------- ATTACHMENTS -------- */
                //   // if (c.attachments?.length) {
                //   //   attachmentUrls = await Promise.all(
                //   //     c.attachments.map(async (a: any) => {
                //   //       const fileResponse = await axios.get(a.content_url, {
                //   //         responseType: "arraybuffer",
                //   //         auth: AUTH,
                //   //       });
                //   //       const buffer = Buffer.from(fileResponse.data);
                //   //       return uploadToBackblaze(buffer, a.file_name, a.content_type, {
                //   //         folder: `ticket-attachments/ZD-${zendeskTicketId}`,
                //   //         processImage: false,
                //   //       });
                //   //     }),
                //   //   );
                //   // }
                //   if (c.attachments?.length) {
                //     const attachmentLimit = pLimit(2);
                //     attachmentUrls = await Promise.all(
                //       c.attachments.map((a: any) =>
                //         attachmentLimit(async () => {
                //           const fileResponse = await safeAxios(a.content_url, {
                //             responseType: "arraybuffer",
                //           });
                //           const buffer = Buffer.from(fileResponse.data);
                //           const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;
                //           return uploadFile(buffer, fileName, a.content_type);
                //         }),
                //       ),
                //     );
                //   }
                //   // if (c.attachments?.length) {
                //   //   attachmentUrls = await Promise.all(
                //   //     c.attachments.map(async (a: any) => {
                //   //       const fileResponse = await safeAxios(a.content_url, {
                //   //         responseType: "arraybuffer",
                //   //       });
                //   //       // const fileResponse = await axios.get(a.content_url, {
                //   //       //   responseType: "arraybuffer",
                //   //       //   auth: AUTH,
                //   //       // });
                //   //       const buffer = Buffer.from(fileResponse.data);
                //   //       const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;
                //   //       return uploadFile(buffer, fileName, a.content_type);
                //   //     }),
                //   //   );
                //   // }
                //   await prisma.ticket_comments.create({
                //     data: {
                //       ticket_id: localTicketId,
                //       comment_text: c.html_body || c.body,
                //       email_body_text: c.plain_body,
                //       comment_type: c.public ? "public" : "internal",
                //       is_internal: !c.public,
                //       email_message_id: c.metadata?.system?.message_id || null,
                //       created_at: new Date(c.created_at),
                //       user_id: userId,
                //       customer_id: customerId,
                //       attachment_urls: attachmentUrls.length
                //         ? attachmentUrls.join(",")
                //         : null,
                //     },
                //   });
                // }
                console.log(`Comments Imported for ticket ${zendeskTicketId}`);
                return firstAgentReplyAt;
            }
            catch (error) {
                console.error(`Comment Import Error for ticket ${zendeskTicketId}:`, error.message);
                return firstAgentReplyAt;
            }
        });
    }
}
exports.ZendeskTicketImportService = ZendeskTicketImportService;
ZendeskTicketImportService.isImporting = false;
ZendeskTicketImportService.lastImportSummary = {
    status: "idle",
    imported: 0,
    skipped: 0,
    failed: 0,
    totalScanned: 0,
    createdFrom: null,
    excludedStatuses: ["closed"],
};
// export class ZendeskTicketImportService {
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");
//     const url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=0`;
//     const response = await axios.get(url, { auth: AUTH });
//     const tickets = response.data.tickets;
//     const slaPriorities = await prisma.sla_configurations.findMany({
//       where: { is_active: true },
//     });
//     const slaPriorityMap: any = {};
//     slaPriorities.forEach((p) => {
//       slaPriorityMap[p.priority] = p.id;
//     });
//     for (const t of tickets) {
//       const ticketNumber = `ZD-${t.id}`;
//       const email = t?.via?.source?.from?.address;
//       const exists = await prisma.tickets.findUnique({
//         where: { ticket_number: ticketNumber },
//       });
//       if (exists) {
//         console.log(`Ticket already exists ${ticketNumber}`);
//         continue;
//       }
//       const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";
//       const slaPriorityId = slaPriorityMap[slaPriorityName];
//       const formattedStatus = t.status
//         ? t.status.charAt(0).toUpperCase() + t.status.slice(1)
//         : "Open";
//       const ticket = await prisma.tickets.create({
//         data: {
//           ticket_number: ticketNumber,
//           subject: t.subject || "No Subject",
//           description: t.description || "",
//           email_body_text: t.description || "",
//           priority: slaPriorityId,
//           status: formattedStatus || "Open",
//           source: t.via?.channel || "Email",
//           tags: t.tags?.join(","),
//           created_at: new Date(t.created_at),
//           updated_at: new Date(t.updated_at),
//         },
//       });
//       console.log("Ticket Imported:", ticket.ticket_number);
//       await this.importComments(t.id, ticket.id);
//     }
//     console.log("Excel file created: zendesk_ticket_emails.xlsx");
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
/*********** Final Data *******/
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");
//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=1767100000&include=users`;
//     const slaPriorities = await prisma.sla_configurations.findMany({
//       where: { is_active: true },
//     });
//     const slaPriorityMap: any = {};
//     slaPriorities.forEach((p) => {
//       slaPriorityMap[p.priority] = p.id;
//     });
//     /* -------- LOAD USERS & CUSTOMERS ONCE -------- */
//     const users = await prisma.users.findMany();
//     const customers = await prisma.customers.findMany();
//     const userEmailMap: any = {};
//     users.forEach((u) => {
//       userEmailMap[u.email.toLowerCase()] = u.id;
//     });
//     const customerDomainMap: any = {};
//     customers.forEach((c) => {
//       const domain = c.email?.split("@")[1];
//       if (domain) customerDomainMap[domain] = c.id;
//     });
//     while (url) {
//       // let response;
//       const response = await safeAxios(url);
//       // try {
//       //   response = await axios.get(url, { auth: AUTH });
//       // } catch (err: any) {
//       //   if (err.response?.status === 429) {
//       //     console.log("Rate limit hit, waiting 10 seconds...");
//       //     await new Promise((r) => setTimeout(r, 10000));
//       //     continue;
//       //   }
//       //   throw err;
//       // }
//       const tickets = response.data.tickets;
//       const userMap: any = {};
//       (response.data.users || [])?.forEach((u: any) => {
//         userMap[u.id] = {
//           email: u.email?.toLowerCase(),
//           name: u.name,
//         };
//       });
//       for (const t of tickets) {
//         const ticketNumber = `TCKT-${t.id}`;
//         const email = t?.via?.source?.from?.address?.toLowerCase();
//         const name = t?.via?.source?.from?.name?.toLowerCase();
//         // const exists = await prisma.tickets.findUnique({
//         //   where: { ticket_number: ticketNumber },
//         // });
//         // if (exists) continue;
//         /* -------- CUSTOMER DOMAIN MATCH -------- */
//         let customerId = null;
//         if (email && email.includes("@")) {
//           const domain = email.split("@")[1];
//           customerId = customerDomainMap[domain] || null;
//         }
//         /* -------- ASSIGNEE MATCH -------- */
//         let assigneeId = null;
//         const zendeskAssignee = userMap[t.assignee_id];
//         if (zendeskAssignee?.email) {
//           assigneeId = userEmailMap[zendeskAssignee.email] || null;
//         }
//         const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";
//         const slaPriorityId = slaPriorityMap[slaPriorityName];
//         const formattedStatus = t.status
//           ? t.status.charAt(0).toUpperCase() + t.status.slice(1)
//           : "Open";
//         const ticket = await prisma.tickets.create({
//           data: {
//             ticket_number: ticketNumber,
//             subject: t.subject || "No Subject",
//             zendesk_ticket_id: t.id,
//             description: t.description || "",
//             email_body_text: t.description || "",
//             priority: slaPriorityId,
//             status: formattedStatus,
//             source: t.via?.channel || "Email",
//             tags: t.tags?.join(","),
//             customer_id: customerId,
//             assigned_agent_id: assigneeId,
//             created_at: new Date(t.created_at),
//             updated_at: new Date(t.updated_at),
//             customer_email: email,
//             customer_name: name,
//           },
//         });
//         await prisma.tickets.update({
//           where: {
//             id: ticket.id,
//           },
//           data: {
//             ticket_number: generateTicketNumber(ticket.id),
//           },
//         });
//         console.log("Ticket Imported:", ticket.ticket_number);
//         // await this.importComments(
//         //   t.id,
//         //   ticket.id,
//         //   userMap,
//         //   customerDomainMap,
//         //   userEmailMap,
//         // );
//         await limit(() =>
//           this.importComments(
//             t.id,
//             ticket.id,
//             userMap,
//             customerDomainMap,
//             userEmailMap,
//           ),
//         );
//       }
//       url = response.data.next_page;
//     }
//     console.log("Zendesk Ticket Import Completed");
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");
//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=1767100000&include=users`;
//     const slaPriorities = await prisma.sla_configurations.findMany({
//       where: { is_active: true },
//     });
//     const slaPriorityMap: any = {};
//     slaPriorities.forEach((p) => {
//       slaPriorityMap[p.priority] = p.id;
//     });
//     while (url) {
//       const response = await axios.get(url, { auth: AUTH });
//       const tickets = response.data.tickets;
//       const userMap: any = {};
//       response.data.users?.forEach((u: any) => {
//         userMap[u.id] = {
//           email: u.email?.toLowerCase(),
//           name: u.name,
//         };
//       });
//       console.log("User Data : ", userMap);
//       for (const t of tickets) {
//         const ticketNumber = `ZD-${t.id}`;
//         const email = t?.via?.source?.from?.address?.toLowerCase();
//         const name = t?.via?.source?.from?.name?.toLowerCase();
//         const exists = await prisma.tickets.findUnique({
//           where: { ticket_number: ticketNumber },
//         });
//         if (exists) {
//           console.log(`Ticket already exists ${ticketNumber}`);
//           continue;
//         }
//         /* -------- GET CUSTOMER BY EMAIL -------- */
//         let customerId = null;
//         // fallback to domain match
//         const domain = email?.split("@")[1];
//         const domainCustomer = await prisma.customers.findFirst({
//           where: {
//             email: {
//               contains: domain,
//             },
//           },
//         });
//         if (domainCustomer) {
//           customerId = domainCustomer.id;
//         }
//         //  GET ASSIGNED TICKET ID
//         let assigneeId = null;
//         const zendeskAssignee = userMap[t.assignee_id];
//         if (zendeskAssignee?.email) {
//           const user = await prisma.users.findFirst({
//             where: {
//               email: zendeskAssignee?.email,
//             },
//           });
//           if (user) {
//             assigneeId = user.id;
//           }
//         }
//         const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";
//         const slaPriorityId = slaPriorityMap[slaPriorityName];
//         const formattedStatus = t.status
//           ? t.status.charAt(0).toUpperCase() + t.status.slice(1)
//           : "Open";
//         const ticket = await prisma.tickets.create({
//           data: {
//             ticket_number: ticketNumber,
//             subject: t.subject || "No Subject",
//             description: t.description || "",
//             email_body_text: t.description || "",
//             priority: slaPriorityId,
//             status: formattedStatus,
//             source: t.via?.channel || "Email",
//             tags: t.tags?.join(","),
//             customer_id: customerId,
//             assigned_agent_id: assigneeId,
//             created_at: new Date(t.created_at),
//             updated_at: new Date(t.updated_at),
//             customer_email: email,
//             customer_name: name,
//           },
//         });
//         console.log("Ticket Imported:", ticket.ticket_number);
//         // await this.importComments(t.id, 0, userMap);
//         await this.importComments(t.id, ticket.id, userMap);
//       }
//       /* -------- PAGINATION UNTIL TODAY -------- */
//       url = response.data.next_page;
//     }
//     console.log("Zendesk Ticket Import Completed");
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");
//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=0`;
//     const slaPriorities = await prisma.sla_configurations.findMany({
//       where: { is_active: true },
//     });
//     const slaPriorityMap: any = {};
//     slaPriorities.forEach((p) => {
//       slaPriorityMap[p.priority] = p.id;
//     });
//     while (url) {
//       const response = await axios.get(url, { auth: AUTH });
//       const tickets = response.data.tickets;
//       for (const t of tickets) {
//         const ticketNumber = `ZD-${t.id}`;
//         const email = t?.via?.source?.from?.address?.toLowerCase();
//         const name = t?.via?.source?.from?.name?.toLowerCase();
//         const exists = await prisma.tickets.findUnique({
//           where: { ticket_number: ticketNumber },
//         });
//         if (exists) {
//           console.log(`Ticket already exists ${ticketNumber}`);
//           continue;
//         }
//         /* -------- GET CUSTOMER BY EMAIL -------- */
//         let customerId = null;
//         if (email) {
//           const customer = await prisma.customers.findFirst({
//             where: {
//               email: {
//                 equals: email,
//               },
//             },
//           });
//           if (customer) {
//             customerId = customer.id;
//           }
//         }
//         const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";
//         const slaPriorityId = slaPriorityMap[slaPriorityName];
//         const formattedStatus = t.status
//           ? t.status.charAt(0).toUpperCase() + t.status.slice(1)
//           : "Open";
//         const ticket = await prisma.tickets.create({
//           data: {
//             ticket_number: ticketNumber,
//             subject: t.subject || "No Subject",
//             description: t.description || "",
//             email_body_text: t.description || "",
//             priority: slaPriorityId,
//             status: formattedStatus,
//             source: t.via?.channel || "Email",
//             tags: t.tags?.join(","),
//             customer_id: customerId,
//             created_at: new Date(t.created_at),
//             updated_at: new Date(t.updated_at),
//             customer_email: email,
//             customer_name: name,
//           },
//         });
//         console.log("Ticket Imported:", ticket.ticket_number);
//         await this.importComments(t.id, ticket.id);
//       }
//       /* -------- PAGINATION UNTIL TODAY -------- */
//       url = response.data.next_page;
//     }
//     console.log("Zendesk Ticket Import Completed");
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
/************   Final for Excel print  ************/
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");
//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=0000000000`;
//     const emails: any[] = [];
//     const uniqueEmails = new Set();
//     const sleep = (ms: number) =>
//       new Promise((resolve) => setTimeout(resolve, ms));
//     while (url) {
//       let response: any;
//       try {
//         response = await axios.get(url, { auth: AUTH });
//       } catch (err: any) {
//         if (err.response?.status === 429) {
//           console.log("Rate limit hit. Waiting 10 seconds...");
//           await sleep(10000);
//           continue; // retry same URL
//         } else {
//           throw err;
//         }
//       }
//       const tickets = response?.data?.tickets || [];
//       console.log(`Fetched ${tickets.length} tickets`);
//       for (const t of tickets) {
//         const email = t?.via?.source?.from?.address?.toLowerCase();
//         const name = t?.via?.source?.from?.name;
//         if (!email) continue;
//         // skip doubleclick domain
//         if (email.endsWith("@doubleclick.co.tz")) continue;
//         if (!uniqueEmails.has(email)) {
//           uniqueEmails.add(email);
//           emails.push({
//             ticket_id: t.id,
//             name,
//             email,
//           });
//         }
//       }
//       if (response.data.end_of_stream) {
//         console.log("All tickets fetched");
//         break;
//       }
//       url = response.data.next_page;
//       // prevent rate limit
//       await sleep(1500);
//     }
//     console.log(`Total unique emails collected: ${emails.length}`);
//     // Create Excel
//     const workbook = new ExcelJS.Workbook();
//     const worksheet = workbook.addWorksheet("Ticket Emails");
//     worksheet.columns = [
//       { header: "Ticket ID", key: "ticket_id", width: 20 },
//       { header: "Name", key: "name", width: 40 },
//       { header: "Email Address", key: "email", width: 50 },
//     ];
//     worksheet.addRows(emails);
//     const buffer = await workbook.xlsx.writeBuffer();
//     console.log("Excel file generated successfully");
//     return buffer;
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");
//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=0000000000`;
//     const emails: any[] = [];
//     while (url) {
//       const response = await axios.get(url, { auth: AUTH });
//       const tickets = response.data.tickets;
//       console.log(`Fetched ${tickets.length} tickets`);
//       for (const t of tickets) {
//         const email = t?.via?.source?.from?.address;
//         const name = t?.via?.source?.from?.name;
//         if (t.status === "closed" || t.status === "deleted") {
//           continue;
//         }
//         if (email) {
//           emails.push({
//             ticket_id: t.id,
//             name: name,
//             email: email,
//           });
//         }
//       }
//       // Stop if no more data
//       if (response.data.end_of_stream) {
//         console.log("All tickets fetched");
//         break;
//       }
//       // Move to next page
//       url = response.data.next_page;
//     }
//     // Create Excel
//     const workbook = new ExcelJS.Workbook();
//     const worksheet = workbook.addWorksheet("Ticket Emails");
//     worksheet.columns = [
//       { header: "Ticket ID", key: "ticket_id", width: 20 },
//       { header: "Name", key: "name", width: 40 },
//       { header: "Email Address", key: "email", width: 50 },
//     ];
//     emails.forEach((e) => worksheet.addRow(e));
//     const buffer = await workbook.xlsx.writeBuffer();
//     console.log(`Total emails exported: ${emails.length}`);
//     return buffer;
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
// static async importComments(
//   zendeskTicketId: number,
//   localTicketId: number,
//   userMap: any,
//   customerDomainMap: any,
//   userEmailMap: any,
// ) {
//   try {
//     const url = `${ZENDESK_DOMAIN}/api/v2/tickets/${zendeskTicketId}/comments.json`;
//     // const response = await axios.get(url, { auth: AUTH });
//     const response = await safeAxios(url);
//     const comments = response.data.comments;
//     for (const c of comments) {
//       await new Promise((r) => setTimeout(r, 400));
//       // ✅ prevent duplicate comments
//       const existsComment = await prisma.ticket_comments.findFirst({
//         where: {
//           email_message_id: c.metadata?.system?.message_id,
//         },
//       });
//       if (existsComment) continue;
//       let userId = null;
//       let customerId = null;
//       let attachmentUrls: string[] = [];
//       const zendeskAuthor = userMap[c.author_id];
//       const authorEmail = zendeskAuthor?.email?.toLowerCase();
//       if (authorEmail) {
//         userId = userEmailMap[authorEmail] || null;
//         if (!userId) {
//           const domain = authorEmail.split("@")[1];
//           customerId = customerDomainMap[domain] || null;
//         }
//       }
//       /* -------- CC HANDLING (OPTIMIZED) -------- */
//       const recipients = c?.via?.source?.from?.original_recipients || [];
//       const ccData: any[] = [];
//       for (const recipient of recipients) {
//         const email = recipient.toLowerCase();
//         if (email.includes("@dcctz.zendesk.com")) continue;
//         const userId = userEmailMap[email] || null;
//         if (userId) {
//           ccData.push({ ticket_id: localTicketId, user_id: userId });
//         } else {
//           ccData.push({
//             ticket_id: localTicketId,
//             others_of_ticket_cc: email,
//           });
//         }
//       }
//       if (ccData.length) {
//         await prisma.cc_of_ticket.createMany({
//           data: ccData,
//           // skipDuplicates: true,
//         });
//       }
//       /* -------- ATTACHMENTS -------- */
//       if (c.attachments?.length) {
//         const attachmentLimit = pLimit(2);
//         attachmentUrls = await Promise.all(
//           c.attachments.map((a: any) =>
//             attachmentLimit(async () => {
//               const fileResponse = await safeAxios(a.content_url, {
//                 responseType: "arraybuffer",
//               });
//               const buffer = Buffer.from(fileResponse.data);
//               const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;
//               return uploadFile(buffer, fileName, a.content_type);
//             }),
//           ),
//         );
//       }
//       /* -------- SAVE COMMENT -------- */
//       await prisma.ticket_comments.create({
//         data: {
//           ticket_id: localTicketId,
//           comment_text: c.html_body || c.body,
//           email_body_text: c.plain_body,
//           comment_type: c.public ? "public" : "internal",
//           is_internal: !c.public,
//           email_message_id: c.metadata?.system?.message_id || null,
//           created_at: new Date(c.created_at),
//           user_id: userId,
//           customer_id: customerId,
//           attachment_urls: attachmentUrls.length
//             ? attachmentUrls.join(",")
//             : null,
//         },
//       });
//     }
//     // for (const c of comments) {
//     //   await new Promise((r) => setTimeout(r, 200));
//     //   let userId = null;
//     //   let customerId = null;
//     //   let attachmentUrls: string[] = [];
//     //   const zendeskAuthor = userMap[c.author_id];
//     //   const authorEmail = zendeskAuthor?.email?.toLowerCase();
//     //   if (authorEmail) {
//     //     userId = userEmailMap[authorEmail] || null;
//     //     if (!userId) {
//     //       const domain = authorEmail.split("@")[1];
//     //       customerId = customerDomainMap[domain] || null;
//     //     }
//     //   }
//     //   const recipients = c?.via?.source?.from?.original_recipients || [];
//     //   for (const recipient of recipients) {
//     //     const email = recipient.toLowerCase();
//     //     /* skip zendesk system emails if needed */
//     //     if (email.includes("@dcctz.zendesk.com")) continue;
//     //     const userId = userEmailMap[email] || null;
//     //     if (userId) {
//     //       const exists = await prisma.cc_of_ticket.findFirst({
//     //         where: {
//     //           ticket_id: localTicketId,
//     //           user_id: userId,
//     //         },
//     //       });
//     //       if (!exists) {
//     //         await prisma.cc_of_ticket.create({
//     //           data: {
//     //             ticket_id: localTicketId,
//     //             user_id: userId,
//     //           },
//     //         });
//     //       }
//     //     } else {
//     //       const exists = await prisma.cc_of_ticket.findFirst({
//     //         where: {
//     //           ticket_id: localTicketId,
//     //           others_of_ticket_cc: email,
//     //         },
//     //       });
//     //       if (!exists) {
//     //         await prisma.cc_of_ticket.create({
//     //           data: {
//     //             ticket_id: localTicketId,
//     //             others_of_ticket_cc: email,
//     //           },
//     //         });
//     //       }
//     //     }
//     //   }
//     //   /* -------- ATTACHMENTS -------- */
//     //   // if (c.attachments?.length) {
//     //   //   attachmentUrls = await Promise.all(
//     //   //     c.attachments.map(async (a: any) => {
//     //   //       const fileResponse = await axios.get(a.content_url, {
//     //   //         responseType: "arraybuffer",
//     //   //         auth: AUTH,
//     //   //       });
//     //   //       const buffer = Buffer.from(fileResponse.data);
//     //   //       return uploadToBackblaze(buffer, a.file_name, a.content_type, {
//     //   //         folder: `ticket-attachments/ZD-${zendeskTicketId}`,
//     //   //         processImage: false,
//     //   //       });
//     //   //     }),
//     //   //   );
//     //   // }
//     //   if (c.attachments?.length) {
//     //     const attachmentLimit = pLimit(2);
//     //     attachmentUrls = await Promise.all(
//     //       c.attachments.map((a: any) =>
//     //         attachmentLimit(async () => {
//     //           const fileResponse = await safeAxios(a.content_url, {
//     //             responseType: "arraybuffer",
//     //           });
//     //           const buffer = Buffer.from(fileResponse.data);
//     //           const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;
//     //           return uploadFile(buffer, fileName, a.content_type);
//     //         }),
//     //       ),
//     //     );
//     //   }
//     //   // if (c.attachments?.length) {
//     //   //   attachmentUrls = await Promise.all(
//     //   //     c.attachments.map(async (a: any) => {
//     //   //       const fileResponse = await safeAxios(a.content_url, {
//     //   //         responseType: "arraybuffer",
//     //   //       });
//     //   //       // const fileResponse = await axios.get(a.content_url, {
//     //   //       //   responseType: "arraybuffer",
//     //   //       //   auth: AUTH,
//     //   //       // });
//     //   //       const buffer = Buffer.from(fileResponse.data);
//     //   //       const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;
//     //   //       return uploadFile(buffer, fileName, a.content_type);
//     //   //     }),
//     //   //   );
//     //   // }
//     //   await prisma.ticket_comments.create({
//     //     data: {
//     //       ticket_id: localTicketId,
//     //       comment_text: c.html_body || c.body,
//     //       email_body_text: c.plain_body,
//     //       comment_type: c.public ? "public" : "internal",
//     //       is_internal: !c.public,
//     //       email_message_id: c.metadata?.system?.message_id || null,
//     //       created_at: new Date(c.created_at),
//     //       user_id: userId,
//     //       customer_id: customerId,
//     //       attachment_urls: attachmentUrls.length
//     //         ? attachmentUrls.join(",")
//     //         : null,
//     //     },
//     //   });
//     // }
//     console.log(`Comments Imported for ticket ${zendeskTicketId}`);
//   } catch (error: any) {
//     console.error(
//       `Comment Import Error for ticket ${zendeskTicketId}:`,
//       error.message,
//     );
//   }
// }
// static async importComments(
//   zendeskTicketId: number,
//   localTicketId: number,
//   userMap: any,
// ) {
//   try {
//     const url = `${ZENDESK_DOMAIN}/api/v2/tickets/${zendeskTicketId}/comments.json`;
//     const response = await axios.get(url, { auth: AUTH });
//     const comments = response.data.comments;
//     for (const c of comments) {
//       let userId = null;
//       let customerId = null;
//       let attachmentUrls: string[] = [];
//       /* ---------------- AUTHOR RESOLUTION ---------------- */
//       const zendeskAuthor = userMap[c.author_id];
//       const authorEmail = zendeskAuthor?.email?.toLowerCase();
//       if (authorEmail) {
//         const user = await prisma.users.findFirst({
//           where: { email: authorEmail },
//         });
//         if (user) {
//           userId = user.id;
//         } else {
//           const domain = authorEmail.split("@")[1];
//           const customer = await prisma.customers.findFirst({
//             where: {
//               email: {
//                 contains: domain,
//               },
//             },
//           });
//           if (customer) {
//             customerId = customer.id;
//           }
//         }
//       }
//       /* ---------------- ATTACHMENT HANDLING ---------------- */
//       if (c.attachments && c.attachments.length > 0) {
//         // for (const a of c.attachments) {
//         //   try {
//         //     const fileResponse = await axios.get(a.content_url, {
//         //       responseType: "arraybuffer",
//         //       auth: AUTH, // Zendesk requires auth
//         //     });
//         //     const buffer = Buffer.from(fileResponse.data);
//         //     const uploadedUrl = await uploadToBackblaze(
//         //       buffer,
//         //       a.file_name,
//         //       a.content_type,
//         //       {
//         //         folder: `ticket-attachments/ZD-${zendeskTicketId}`,
//         //         processImage: false,
//         //       },
//         //     );
//         //     attachmentUrls.push(uploadedUrl);
//         //   } catch (err) {
//         //     console.error(`Attachment upload failed for ${a.file_name}`, err);
//         //   }
//         // }
//         attachmentUrls = await Promise.all(
//           c.attachments.map(async (a: any) => {
//             const fileResponse = await axios.get(a.content_url, {
//               responseType: "arraybuffer",
//               auth: AUTH,
//             });
//             const buffer = Buffer.from(fileResponse.data);
//             return uploadToBackblaze(buffer, a.file_name, a.content_type, {
//               folder: `ticket-attachments/ZD-${zendeskTicketId}`,
//               processImage: false,
//             });
//           }),
//         );
//       }
//       console.log("Comments : ", attachmentUrls, userId, customerId);
//       /* ---------------- SAVE COMMENT ---------------- */
//       await prisma.ticket_comments.create({
//         data: {
//           ticket_id: localTicketId,
//           comment_text: c.html_body || c.body,
//           email_body_text: c.plain_body,
//           comment_type: c.public ? "public" : "internal",
//           is_internal: !c.public,
//           email_message_id: c.metadata?.system?.message_id || null,
//           created_at: new Date(c.created_at),
//           user_id: userId,
//           customer_id: customerId,
//           attachment_urls:
//             attachmentUrls.length > 0 ? attachmentUrls.join(",") : null,
//         },
//       });
//     }
//     console.log(`Comments Imported for ticket ${zendeskTicketId}`);
//   } catch (error: any) {
//     console.error(
//       `Comment Import Error for ticket ${zendeskTicketId}:`,
//       error.message,
//     );
//   }
// }
// static async importComments(
//   zendeskTicketId: number,
//   localTicketId: number,
//   userMap: any[],
// ) {
//   try {
//     const url = `${ZENDESK_DOMAIN}/api/v2/tickets/${zendeskTicketId}/comments.json`;
//     const response = await axios.get(url, { auth: AUTH });
//     const comments = response.data.comments;
//     for (const c of comments) {
//       await prisma.ticket_comments.create({
//         data: {
//           ticket_id: localTicketId,
//           comment_text: c.html_body || c.body,
//           email_body_text: c.plain_body,
//           comment_type: c.public ? "public" : "internal",
//           is_internal: !c.public,
//           email_message_id: c.metadata?.system?.message_id || null,
//           created_at: new Date(c.created_at),
//         },
//       });
//     }
//     console.log(`Comments Imported for ticket ${zendeskTicketId}`);
//   } catch (error: any) {
//     console.error(
//       `Comment Import Error for ticket ${zendeskTicketId}:`,
//       error.message,
//     );
//   }
// }
// }
