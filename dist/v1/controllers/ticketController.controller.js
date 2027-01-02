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
exports.ticketController = exports.generateSLAHistory = void 0;
const client_1 = require("@prisma/client");
const BussinessHoursSLACalculation_1 = require("../../utils/BussinessHoursSLACalculation");
const GenerateTicket_1 = require("../../utils/GenerateTicket");
const sendEmailComment_1 = __importDefault(require("../../types/sendEmailComment"));
const blackbaze_1 = require("../../utils/blackbaze");
const pagination_1 = require("../../utils/pagination");
const sendSatisfactionEmail_1 = require("../../types/sendSatisfactionEmail");
const notification_1 = __importDefault(require("../services/notification"));
const SLAMonitoringService_1 = require("../../utils/SLAMonitoringService");
const emailImageExtractor_1 = require("../../types/emailImageExtractor");
const realtime_1 = require("../../utils/realtime");
const customerColumns_1 = require("../../utils/customerColumns");
const ticketSoftDelete_1 = require("../../utils/ticketSoftDelete");
const ticketSpam_1 = require("../../utils/ticketSpam");
const ticketTags_1 = require("../../utils/ticketTags");
const rolePermissions_1 = require("../../utils/rolePermissions");
const groupNotification_service_1 = __importDefault(require("../services/groupNotification.service"));
const prisma = new client_1.PrismaClient();
const TERMINAL_REPLY_INDICATOR_STATUSES = new Set([
    "closed",
    "resolved",
    "merged",
]);
const isCustomerReplyComment = (comment) => {
    if (!comment)
        return false;
    if (comment.customer_id)
        return true;
    const cType = String(comment.comment_type || "").trim().toLowerCase();
    return (cType === "email" || cType === "email_reply") && !comment.user_id;
};
const getCustomerReplyStatusMap = (tickets) => __awaiter(void 0, void 0, void 0, function* () {
    const result = new Map();
    const activeIds = Array.from(new Set((tickets || [])
        .filter((t) => {
        const status = String((t === null || t === void 0 ? void 0 : t.status) || "").trim().toLowerCase();
        return !TERMINAL_REPLY_INDICATOR_STATUSES.has(status);
    })
        .map((t) => Number(t === null || t === void 0 ? void 0 : t.id))
        .filter((id) => Number.isInteger(id) && id > 0)));
    if (activeIds.length === 0)
        return result;
    try {
        const chunkSize = 500;
        for (let i = 0; i < activeIds.length; i += chunkSize) {
            const chunk = activeIds.slice(i, i + chunkSize);
            const rows = yield prisma.$queryRaw(client_1.Prisma.sql `
        SELECT ticket_id, id, user_id, customer_id, comment_type, created_at
        FROM (
          SELECT
            ticket_id,
            id,
            user_id,
            customer_id,
            comment_type,
            created_at,
            ROW_NUMBER() OVER (PARTITION BY ticket_id ORDER BY created_at DESC, id DESC) AS rn
          FROM ticket_comments
          WHERE ticket_id IN (${client_1.Prisma.join(chunk)})
            AND is_internal = 0
            AND LOWER(ISNULL(comment_type, '')) NOT IN ('system', 'internal')
        ) ranked
        WHERE rn = 1
      `);
            for (const row of rows) {
                const ticketId = Number(row.ticket_id);
                if (!ticketId)
                    continue;
                if (isCustomerReplyComment(row)) {
                    result.set(ticketId, {
                        has_customer_reply: true,
                        last_customer_reply_at: row.created_at || null,
                    });
                }
            }
        }
    }
    catch (err) {
        console.error("❌ Failed to compute customer reply indicators:", err);
    }
    return result;
});
const enrichTicketsWithReplyStatus = (tickets) => __awaiter(void 0, void 0, void 0, function* () {
    const replyMap = yield getCustomerReplyStatusMap(tickets);
    return tickets.map((ticket) => {
        var _a;
        const info = replyMap.get(Number(ticket.id));
        return Object.assign(Object.assign({}, ticket), { has_customer_reply: Boolean(info === null || info === void 0 ? void 0 : info.has_customer_reply), last_customer_reply_at: (_a = info === null || info === void 0 ? void 0 : info.last_customer_reply_at) !== null && _a !== void 0 ? _a : null });
    });
});
const serializeTicket = (ticket, includeDates = false) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s;
    return (Object.assign(Object.assign({ id: Number(ticket.id), ticket_number: ticket.ticket_number, customer_id: ticket.customer_id, customer_name: ticket.customer_name, customer_email: ticket.customer_email, assigned_agent_id: ticket.assigned_agent_id, category_id: ticket.category_id, subject: ticket.subject, description: ticket.description, priority: ticket.priority, status: ticket.status, source: ticket.source, sla_deadline: ticket.sla_deadline, sla_status: ticket.sla_status, first_response_at: ticket.first_response_at, resolved_at: ticket.resolved_at, closed_at: ticket.closed_at, assigned_by: ticket.assigned_by, is_merged: ticket.is_merged, reopen_count: ticket.reopen_count, sla_taken_time_sec: ticket.sla_taken_time_sec, sla_paused_at: ticket.sla_paused_at, time_spent_minutes: ticket.time_spent_minutes, last_reopened_at: ticket.last_reopened_at, customer_satisfaction_rating: ticket.customer_satisfaction_rating, customer_feedback: ticket.customer_feedback, tags: ticket.tags, isSpam: (0, ticketTags_1.isSpamFlagged)(ticket) ? "Y" : "N", is_deleted: Boolean(ticket.is_deleted), deleted_at: ticket.deleted_at || null, deleted_by: ticket.deleted_by || null, deleted_by_user: ticket.deleted_by_user
            ? {
                id: ticket.deleted_by_user.id,
                first_name: ticket.deleted_by_user.first_name,
                last_name: ticket.deleted_by_user.last_name,
                email: ticket.deleted_by_user.email,
                username: ticket.deleted_by_user.username,
            }
            : undefined, email_thread_id: ticket.email_thread_id, original_email_message_id: ticket.original_email_message_id, merged_into_ticket_id: ticket.merged_into_ticket_id, attachment_urls: (ticket === null || ticket === void 0 ? void 0 : ticket.attachment_urls) || "", email_body_text: (ticket === null || ticket === void 0 ? void 0 : ticket.email_body_text) || "", support_level_id: (ticket === null || ticket === void 0 ? void 0 : ticket.support_level_id) || "", zendesk_ticket_id: (ticket === null || ticket === void 0 ? void 0 : ticket.zendesk_ticket_id) || "", ticket_attachments: ticket.ticket_attachments
            ? ticket.ticket_attachments.map((att) => ({
                id: att.id,
                ticket_id: att.ticket_id,
                response_id: att.response_id,
                file_name: att.file_name,
                original_file_name: att.original_file_name,
                file_path: att.file_path,
                file_size: att.file_size ? Number(att.file_size) : null, // ✅ BigInt to Number
                content_type: att.content_type,
                file_hash: att.file_hash,
                uploaded_by: att.uploaded_by,
                uploaded_by_type: att.uploaded_by_type,
                is_public: att.is_public,
                virus_scanned: att.virus_scanned,
                scan_result: att.scan_result,
                created_at: att.created_at,
                users: att.users
                    ? {
                        id: att.users.id,
                        first_name: att.users.first_name,
                        last_name: att.users.last_name,
                        email: att.users.email,
                    }
                    : undefined,
            }))
            : [], ticket_comments: ticket.ticket_comments, start_timer_at: ticket.start_timer_at }, (includeDates && {
        created_at: ticket.created_at,
        updated_at: ticket.updated_at,
    })), { parent_ticket: ticket === null || ticket === void 0 ? void 0 : ticket.tickets, child_tickets: ticket === null || ticket === void 0 ? void 0 : ticket.other_tickets, categories: ticket === null || ticket === void 0 ? void 0 : ticket.categories, ticket_sla_history: ticket === null || ticket === void 0 ? void 0 : ticket.ticket_sla_history, users: ticket.users
            ? {
                id: (_a = ticket.users) === null || _a === void 0 ? void 0 : _a.id,
                first_name: (_b = ticket.users) === null || _b === void 0 ? void 0 : _b.first_name,
                last_name: (_c = ticket.users) === null || _c === void 0 ? void 0 : _c.last_name,
                username: (_d = ticket.users) === null || _d === void 0 ? void 0 : _d.username,
                avatar: (_e = ticket.users) === null || _e === void 0 ? void 0 : _e.avatar,
                email: (_f = ticket.users) === null || _f === void 0 ? void 0 : _f.email,
            }
            : undefined, cc_of_ticket: ticket.cc_of_ticket
            ? (_g = ticket.cc_of_ticket) === null || _g === void 0 ? void 0 : _g.map((val) => {
                var _a, _b, _c;
                return ({
                    id: (val === null || val === void 0 ? void 0 : val.user_of_ticket_cc) && ((_a = val === null || val === void 0 ? void 0 : val.user_of_ticket_cc) === null || _a === void 0 ? void 0 : _a.id),
                    first_name: (val === null || val === void 0 ? void 0 : val.user_of_ticket_cc) && ((_b = val === null || val === void 0 ? void 0 : val.user_of_ticket_cc) === null || _b === void 0 ? void 0 : _b.first_name),
                    last_name: (val === null || val === void 0 ? void 0 : val.user_of_ticket_cc) && ((_c = val === null || val === void 0 ? void 0 : val.user_of_ticket_cc) === null || _c === void 0 ? void 0 : _c.last_name),
                    email: (val === null || val === void 0 ? void 0 : val.user_of_ticket_cc) && (val === null || val === void 0 ? void 0 : val.user_of_ticket_cc.email),
                    phone: (val === null || val === void 0 ? void 0 : val.user_of_ticket_cc) && (val === null || val === void 0 ? void 0 : val.user_of_ticket_cc.phone),
                    avatar: (val === null || val === void 0 ? void 0 : val.user_of_ticket_cc) && (val === null || val === void 0 ? void 0 : val.user_of_ticket_cc.avatar),
                    other_emails: (val === null || val === void 0 ? void 0 : val.others_of_ticket_cc) && (val === null || val === void 0 ? void 0 : val.others_of_ticket_cc),
                });
            })
            : undefined, customers: ticket.customers
            ? {
                id: ticket.customers.id,
                company_id: ticket.customers.company_id,
                first_name: ticket.customers.first_name,
                last_name: ticket.customers.last_name,
                email: ticket.customers.email,
                phone: ticket.customers.phone,
                companies: ticket.customers.companies
                    ? {
                        id: ticket.customers.companies.id,
                        company_name: ticket.customers.companies.company_name,
                    }
                    : undefined,
            }
            : undefined, agents_user: ticket.agents_user
            ? {
                id: (_h = ticket.agents_user) === null || _h === void 0 ? void 0 : _h.id,
                avatar: (_j = ticket.agents_user) === null || _j === void 0 ? void 0 : _j.avatar,
                first_name: (_k = ticket.agents_user) === null || _k === void 0 ? void 0 : _k.first_name,
                last_name: (_l = ticket.agents_user) === null || _l === void 0 ? void 0 : _l.last_name,
                username: (_m = ticket.agents_user) === null || _m === void 0 ? void 0 : _m.username,
                email: (_o = ticket.agents_user) === null || _o === void 0 ? void 0 : _o.email,
            }
            : undefined, sla_priority: ticket.sla_priority
            ? {
                id: (_p = ticket.sla_priority) === null || _p === void 0 ? void 0 : _p.id,
                priority: (_q = ticket.sla_priority) === null || _q === void 0 ? void 0 : _q.priority,
                response_time_hours: (_r = ticket.sla_priority) === null || _r === void 0 ? void 0 : _r.response_time_hours,
                resolution_time_hours: (_s = ticket.sla_priority) === null || _s === void 0 ? void 0 : _s.resolution_time_hours,
            }
            : undefined }));
};
// Helper functions for SLA (outside the controller)
const getDefaultResponseTime = (priority) => {
    const defaults = { 1: 1, 2: 4, 3: 8, 4: 24 };
    return defaults[priority] || 24;
};
const getDefaultResolutionTime = (priority) => {
    const defaults = { 1: 4, 2: 24, 3: 72, 4: 168 };
    return defaults[priority] || 168;
};
const getDefaultEscalationTime = (priority) => {
    const defaults = { 1: 2, 2: 12, 3: 36, 4: 84 };
    return defaults[priority] || 84;
};
const createSLAHistoryEntries = (ticketId, slaConfig, createdAt) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    // Extract business hours configuration from SLA config
    const businessConfig = {
        business_hours_only: (_a = slaConfig.business_hours_only) !== null && _a !== void 0 ? _a : false,
        business_start_time: slaConfig.business_start_time || "09:00:00",
        business_end_time: slaConfig.business_end_time || "17:00:00",
        include_weekends: (_b = slaConfig.include_weekends) !== null && _b !== void 0 ? _b : false,
    };
    // console.log(`📊 Creating SLA entries for ticket ${ticketId} with config:`, {
    //   priority: slaConfig.priority,
    //   businessHoursOnly: businessConfig.business_hours_only,
    //   includeWeekends: businessConfig.include_weekends,
    //   businessHours: `${businessConfig.business_start_time}-${businessConfig.business_end_time}`,
    // });
    // FIXED: Use BusinessHoursSLACalculator instead of simple time addition
    const responseDeadline = BussinessHoursSLACalculation_1.BusinessHoursSLACalculator.calculateSLADeadline(createdAt, slaConfig.response_time_hours, businessConfig);
    const resolutionDeadline = BussinessHoursSLACalculation_1.BusinessHoursSLACalculator.calculateSLADeadline(createdAt, slaConfig.resolution_time_hours, businessConfig);
    // Calculate escalation deadline (50% of resolution time)
    const escalationHours = slaConfig.resolution_time_hours * 0.5;
    const escalationDeadline = BussinessHoursSLACalculation_1.BusinessHoursSLACalculator.calculateSLADeadline(createdAt, escalationHours, businessConfig);
    // Create SLA history entries and update ticket deadline concurrently
    yield Promise.all([
        prisma.sla_history.createMany({
            data: [
                {
                    ticket_id: ticketId,
                    sla_type: "Response", // lowercase for consistency
                    target_time: responseDeadline,
                    status: "Pending", // lowercase for consistency
                },
                {
                    ticket_id: ticketId,
                    sla_type: "Resolution", // lowercase for consistency
                    target_time: resolutionDeadline,
                    status: "Pending", // lowercase for consistency
                },
                // {
                //   ticket_id: ticketId,
                //   sla_type: "escalation", // Re-added escalation tracking
                //   target_time: escalationDeadline,
                //   status: "pending",
                // },
            ],
        }),
        prisma.tickets.update({
            where: { id: ticketId },
            data: {
                sla_deadline: resolutionDeadline,
                sla_status: "Within",
            },
        }),
    ]);
    // console.log(
    //   `✅ Generated business-hours-aware SLA history for ticket ${ticketId}:`,
    //   {
    //     response: responseDeadline,
    //     resolution: resolutionDeadline,
    //     escalation: escalationDeadline,
    //     businessHoursOnly: businessConfig.business_hours_only,
    //     includeWeekends: businessConfig.include_weekends,
    //   }
    // );
});
const slaConfigCache = new Map();
const SLA_CONFIG_CACHE_TTL_MS = 60 * 1000;
const generateSLAHistory = (ticketId, priority, 
// customerTier: string,
createdAt) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const priorityId = Number(priority);
        const now = Date.now();
        const cached = slaConfigCache.get(priorityId);
        let slaConfig = cached && now - cached.fetchedAt < SLA_CONFIG_CACHE_TTL_MS
            ? cached.data
            : null;
        // Get SLA configuration
        if (!slaConfig) {
            slaConfig = yield prisma.sla_configurations.findFirst({
                where: {
                    id: priorityId,
                    // customer_tier: customerTier,
                    // is_active: true,
                },
            });
            if (slaConfig) {
                slaConfigCache.set(priorityId, { data: slaConfig, fetchedAt: now });
            }
        }
        // if (!slaConfig) {
        //   // Create default configuration if none exists
        //   console.warn(
        //     `No SLA configuration found for priority ${priority} . Creating default.`
        //   );
        //   const defaultConfig = await prisma.sla_configurations.create({
        //     data: {
        //       priority_level: priority,
        //       // customer_tier: customerTier,
        //       response_time_hours: getDefaultResponseTime(priority),
        //       resolution_time_hours: getDefaultResolutionTime(priority),
        //       escalation_time_hours: getDefaultEscalationTime(priority),
        //       is_active: true,
        //     },
        //   });
        //   await createSLAHistoryEntries(ticketId, defaultConfig, createdAt);
        // } else {
        yield createSLAHistoryEntries(ticketId, slaConfig, createdAt);
        // }
    }
    catch (error) {
        console.error(`Error generating SLA history for ticket ${ticketId}:`, error);
        throw error;
    }
});
exports.generateSLAHistory = generateSLAHistory;
exports.ticketController = {
    createTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e, _f;
            try {
                const { customer_id, assigned_agent_id, category_id, subject, description, priority, status, source, sla_deadline, sla_status, first_response_at, resolved_at, closed_at, is_merged, reopen_count, time_spent_minutes, last_reopened_at, customer_satisfaction_rating, customer_feedback, tags, merged_into_ticket_id, support_level_id, } = req.body;
                const assigned_by = Number((_a = req === null || req === void 0 ? void 0 : req.user) === null || _a === void 0 ? void 0 : _a.id);
                const ticket_number = `${Date.now()}`;
                // const ticket_number = `TCKT-${Date.now()}`;
                const createdTicket = yield prisma.tickets.create({
                    data: {
                        ticket_number,
                        customer_id,
                        assigned_agent_id,
                        category_id,
                        subject,
                        description,
                        priority: priority !== null && priority !== void 0 ? priority : "Medium",
                        status: status || "New",
                        source: source !== null && source !== void 0 ? source : "Email",
                        sla_deadline,
                        sla_status: sla_status !== null && sla_status !== void 0 ? sla_status : "Within",
                        first_response_at,
                        resolved_at,
                        closed_at,
                        assigned_by,
                        attachment_urls: "",
                        is_merged: is_merged !== null && is_merged !== void 0 ? is_merged : false,
                        reopen_count: reopen_count !== null && reopen_count !== void 0 ? reopen_count : 0,
                        time_spent_minutes: time_spent_minutes !== null && time_spent_minutes !== void 0 ? time_spent_minutes : 0,
                        last_reopened_at,
                        customer_satisfaction_rating,
                        customer_feedback,
                        tags,
                        merged_into_ticket_id,
                        support_level_id,
                    },
                    select: {
                        id: true,
                        created_at: true,
                    },
                });
                const finalTicketNumber = (0, GenerateTicket_1.generateTicketNumber)(createdTicket.id);
                let uploadedAttachmentUrls;
                if (req.file) {
                    const fileName = (0, blackbaze_1.buildBackblazeFilePath)("ticket-attachment", finalTicketNumber, req.file.originalname);
                    const uploadedUrl = yield (0, blackbaze_1.uploadFile)(req.file.buffer, fileName, req.file.mimetype);
                    uploadedAttachmentUrls = JSON.stringify([uploadedUrl]);
                }
                const [ticket] = yield Promise.all([
                    prisma.tickets.update({
                        where: { id: createdTicket.id },
                        data: Object.assign({ ticket_number: finalTicketNumber }, (uploadedAttachmentUrls !== undefined
                            ? { attachment_urls: uploadedAttachmentUrls }
                            : {})),
                        include: {
                            users: true,
                            other_tickets: true,
                            customers: {
                                include: {
                                    companies: true,
                                },
                            },
                            tickets: true,
                            categories: true,
                            agents_user: true,
                            sla_priority: true,
                            ticket_sla_history: true,
                        },
                    }),
                    (0, exports.generateSLAHistory)(createdTicket.id, priority, createdTicket.created_at || new Date()).catch((slaError) => {
                        console.error("Error generating SLA history:", slaError);
                    }),
                ]);
                // const emailIds = await EmailService.sendTicketCreationEmailToCustomer(
                //   ticket,
                //   ticket?.agents_user?.email
                // );
                // const completeTicket = await prisma.tickets.update({
                //   where: { id: ticket.id },
                //   data: {
                //     original_email_message_id: emailIds?.messageId || emailIds?.threadId,
                //     email_thread_id: emailIds?.messageId || emailIds?.threadId,
                //   },
                //   include: {
                //     users: true,
                //     other_tickets: true,
                //     customers: {
                //       include: {
                //         companies: true,
                //       },
                //     },
                //     tickets: true,
                //     categories: true,
                //     agents_user: true,
                //     sla_priority: true,
                //     ticket_sla_history: true,
                //     //   sla_history: {
                //     //     orderBy: { created_at: "desc" },
                //     //   },
                //   },
                // });
                res.success("Ticket created successfully", serializeTicket(ticket, true), 201);
                (0, realtime_1.emitTicketCreated)(ticket);
                void notification_1.default.notifyNewTicket({
                    ticket,
                    source: ticket.source || "Web",
                    actorUserId: ((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.id) || null,
                });
                const actorName = `${((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.first_name) || ""} ${((_d = req === null || req === void 0 ? void 0 : req.user) === null || _d === void 0 ? void 0 : _d.last_name) || ""}`.trim();
                void groupNotification_service_1.default.notifyGroupByPurpose("ticket_created", {
                    ticket,
                    performedByName: actorName || undefined,
                    performedByEmail: ((_e = req === null || req === void 0 ? void 0 : req.user) === null || _e === void 0 ? void 0 : _e.email) || undefined,
                    actionSummary: `New ticket #${ticket.ticket_number} was created by ${actorName || ((_f = req === null || req === void 0 ? void 0 : req.user) === null || _f === void 0 ? void 0 : _f.email) || "User"}.`,
                    detailsHtml: ticket.description,
                });
            }
            catch (error) {
                console.error(error);
                res.error(error.message);
            }
        });
    },
    // async updateTicket(req: any, res: Response): Promise<any> {
    //   try {
    //     const id = Number(req.params.id);
    //     const reason = req.body.reason || "";
    //     const userId = Number(req.user?.id);
    //     const existing = await prisma.tickets.findUnique({ where: { id } });
    //     if (!existing) return res.error("Ticket not found", 404);
    //     const allowedFields = [
    //       "ticket_number",
    //       "customer_id",
    //       "assigned_agent_id",
    //       "category_id",
    //       "subject",
    //       "description",
    //       "priority",
    //       "status",
    //       "source",
    //       "sla_deadline",
    //       "sla_status",
    //       "first_response_at",
    //       "resolved_at",
    //       "closed_at",
    //       "assigned_by",
    //       "is_merged",
    //       "reopen_count",
    //       "time_spent_minutes",
    //       "last_reopened_at",
    //       "customer_satisfaction_rating",
    //       "customer_feedback",
    //       "tags",
    //       "merged_into_ticket_id",
    //     ];
    //     const dataToUpdate: Record<string, any> = {};
    //     for (const field of allowedFields) {
    //       if (req.body[field] !== undefined) {
    //         dataToUpdate[field] = req.body[field];
    //       }
    //     }
    //     const prevStatus = existing.status;
    //     const newStatus = req.body.status as string | undefined;
    //     // ⏱ Time tracking
    //     if (prevStatus !== "In Progress" && newStatus === "In Progress") {
    //       dataToUpdate.start_timer_at = new Date();
    //     }
    //     if (prevStatus === "In Progress" && newStatus !== "In Progress") {
    //       if (existing.start_timer_at) {
    //         const elapsedSec =
    //           (Date.now() - existing.start_timer_at.getTime()) / 1000;
    //         dataToUpdate.time_spent_minutes =
    //           (existing.time_spent_minutes || 0) + Math.floor(elapsedSec);
    //         dataToUpdate.start_timer_at = null;
    //       }
    //     }
    //     dataToUpdate.updated_at = new Date();
    //     let updatedTicket: any;
    //     let systemComment: any = null;
    //     // 🟢 NORMAL STATUS UPDATE
    //     if (newStatus !== "Closed" && newStatus !== "Resolved") {
    //       updatedTicket = await prisma.tickets.update({
    //         where: { id },
    //         data: dataToUpdate,
    //         include: {
    //           users: true,
    //           customers: true,
    //           agents_user: true,
    //           sla_priority: true,
    //         },
    //       });
    //     }
    //     // 🔴 RESOLVED / CLOSED (transaction)
    //     else {
    //       const commentText =
    //         newStatus === "Closed"
    //           ? `Ticket is closed. Remarks: "${reason}".`
    //           : `Ticket is resolved. Remarks: "${reason}".`;
    //       const result = await prisma.$transaction([
    //         prisma.tickets.update({
    //           where: { id },
    //           data: dataToUpdate,
    //           include: {
    //             users: true,
    //             customers: true,
    //             agents_user: true,
    //             ticket_sla_history: true,
    //             sla_priority: true,
    //           },
    //         }),
    //         prisma.ticket_comments.create({
    //           data: {
    //             ticket_id: id,
    //             user_id: userId,
    //             comment_text: commentText,
    //             comment_type: "System",
    //             is_internal: true,
    //           },
    //         }),
    //       ]);
    //       updatedTicket = result[0];
    //       systemComment = result[1];
    //     }
    //     // ✅ RESPOND FAST
    //     res.success(
    //       "Ticket updated successfully",
    //       serializeTicket(updatedTicket, true),
    //       200
    //     );
    //     // ───────────── BACKGROUND TASKS ─────────────
    //     setImmediate(async () => {
    //       try {
    //         // SLA pause/resume
    //         if (newStatus === "Waiting for Customer Response") {
    //           await BusinessHoursAwareSLAMonitoringService.pauseTicketSLA(
    //             id,
    //             "Waiting for customer response"
    //           );
    //         }
    //         if (
    //           prevStatus === "Waiting for Customer Response" &&
    //           newStatus !== "Waiting for Customer Response"
    //         ) {
    //           await BusinessHoursAwareSLAMonitoringService.resumeTicketSLA(id);
    //         }
    //         // SLA completion
    //         if (newStatus === "Resolved" || newStatus === "Closed") {
    //           await ticketController.handleSLACompletion(id, newStatus);
    //         }
    //         // Satisfaction email
    //         if (newStatus === "Resolved") {
    //           await sendSatisfactionEmail({
    //             body: "Resolved",
    //             ticketId: updatedTicket.id,
    //             requesterEmail:
    //               updatedTicket.customer_email ||
    //               updatedTicket.customers?.email ||
    //               "",
    //             ticketNumber: updatedTicket.ticket_number,
    //             requesterName:
    //               updatedTicket.customer_name ||
    //               `${updatedTicket.customers?.first_name || ""} ${
    //                 updatedTicket.customers?.last_name || ""
    //               }`,
    //           });
    //         }
    //         // System comment email
    //         if (systemComment) {
    //           await EmailService.sendCommentEmailToCustomer(
    //             updatedTicket,
    //             { ...systemComment, mailInternal: true },
    //             []
    //           );
    //         }
    //       } catch (err) {
    //         console.error("❌ Background updateTicket task failed:", err);
    //       }
    //     });
    //   } catch (error: any) {
    //     console.error(error);
    //     res.error(error.message);
    //   }
    // },
    updateTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v;
            try {
                const id = Number(req.params.id);
                const reason = req.body.reason || "";
                const userId = Number((_a = req.user) === null || _a === void 0 ? void 0 : _a.id);
                const existing = yield prisma.tickets.findUnique({
                    where: { id },
                    include: {
                        sla_priority: { select: { id: true, priority: true } },
                    },
                });
                if (!existing) {
                    return res.error("Ticket not found", 404);
                }
                if (existing.is_deleted) {
                    return res.error("This ticket is in Deleted Tickets. Restore it before making changes.", 400);
                }
                // const {
                //   ticket_number,
                //   customer_id,
                //   assigned_agent_id,
                //   category_id,
                //   subject,
                //   description,
                //   priority,
                //   status,
                //   source,
                //   sla_deadline,
                //   sla_status,
                //   first_response_at,
                //   resolved_at,
                //   closed_at,
                //   assigned_by,
                //   is_merged,
                //   reopen_count,
                //   time_spent_minutes,
                //   last_reopened_at,
                //   customer_satisfaction_rating,
                //   customer_feedback,
                //   tags,
                //   merged_into_ticket_id,
                // } = req.body;
                // Step 2: Extract and sanitize only defined fields from req.body
                const allowedFields = [
                    "ticket_number",
                    "customer_id",
                    "assigned_agent_id",
                    "category_id",
                    "subject",
                    "description",
                    "priority",
                    "status",
                    "source",
                    "sla_deadline",
                    "sla_status",
                    "first_response_at",
                    "resolved_at",
                    "closed_at",
                    "assigned_by",
                    "is_merged",
                    "reopen_count",
                    "time_spent_minutes",
                    "last_reopened_at",
                    "customer_satisfaction_rating",
                    "customer_feedback",
                    "tags",
                    "isSpam",
                    "merged_into_ticket_id",
                    "support_level_id",
                ];
                const dataToUpdate = {};
                let elapsedSec = 0;
                for (const field of allowedFields) {
                    if (req.body[field] !== undefined) {
                        dataToUpdate[field] = req.body[field];
                    }
                }
                if (dataToUpdate.isSpam !== undefined) {
                    dataToUpdate.isSpam =
                        String(dataToUpdate.isSpam).trim().toUpperCase() === "Y" ? "Y" : "N";
                }
                // Coerce numeric fields when sent via multipart/form-data
                for (const numField of [
                    "priority",
                    "time_spent_minutes",
                ]) {
                    if (dataToUpdate[numField] !== undefined && dataToUpdate[numField] !== "") {
                        const parsed = Number(dataToUpdate[numField]);
                        if (!Number.isNaN(parsed))
                            dataToUpdate[numField] = parsed;
                    }
                }
                for (const nullableNumField of [
                    "customer_id",
                    "assigned_agent_id",
                    "merged_into_ticket_id",
                    "category_id",
                ]) {
                    if (dataToUpdate[nullableNumField] !== undefined) {
                        const raw = dataToUpdate[nullableNumField];
                        dataToUpdate[nullableNumField] =
                            raw === "" || raw === "null" || raw === null ? null : Number(raw) || null;
                    }
                }
                // Handle newly uploaded attachment file on ticket edit
                if (req.file) {
                    const fileName = (0, blackbaze_1.buildBackblazeFilePath)("ticket-attachment", existing.ticket_number || existing.id, req.file.originalname);
                    const uploadedUrl = yield (0, blackbaze_1.uploadFile)(req.file.buffer, fileName, req.file.mimetype);
                    let existingUrls = [];
                    if (existing.attachment_urls) {
                        try {
                            const parsed = typeof existing.attachment_urls === "string"
                                ? JSON.parse(existing.attachment_urls)
                                : existing.attachment_urls;
                            if (Array.isArray(parsed))
                                existingUrls = parsed;
                        }
                        catch (_w) {
                            if (typeof existing.attachment_urls === "string" && existing.attachment_urls.trim()) {
                                existingUrls = [existing.attachment_urls.trim()];
                            }
                        }
                    }
                    dataToUpdate.attachment_urls = JSON.stringify([...existingUrls, uploadedUrl]);
                }
                // 3) Handle time tracking logic
                const prevStatus = existing === null || existing === void 0 ? void 0 : existing.status;
                const newStatus = (_b = req === null || req === void 0 ? void 0 : req.body) === null || _b === void 0 ? void 0 : _b.status;
                if (prevStatus !== "In Progress" && newStatus === "In Progress") {
                    // Started work: record start time
                    dataToUpdate.start_timer_at = new Date();
                }
                else if (prevStatus === "In Progress" && newStatus !== "In Progress") {
                    // Paused/resolved/closed: compute elapsed and accumulate
                    if (existing === null || existing === void 0 ? void 0 : existing.start_timer_at) {
                        const now = new Date();
                        const elapsedMs = now.getTime() - existing.start_timer_at.getTime();
                        elapsedSec = Math.max(0, Math.floor(elapsedMs / 1000));
                        dataToUpdate.time_spent_minutes =
                            (Number(existing.time_spent_minutes) || 0) +
                                Math.round(elapsedSec / 60);
                        dataToUpdate.start_timer_at = null;
                    }
                }
                // Always update updated_at
                dataToUpdate.updated_at = new Date();
                dataToUpdate.reopen_count =
                    newStatus == "ReOpen"
                        ? (Number(existing === null || existing === void 0 ? void 0 : existing.reopen_count) || 0) + 1
                        : existing === null || existing === void 0 ? void 0 : existing.reopen_count;
                const isFromReply = req.body.from_reply === true ||
                    String(req.body.from_reply).toLowerCase() === "true";
                const trimmedReason = String(reason || "").trim();
                const commentText = isFromReply
                    ? newStatus === "Closed"
                        ? "Ticket is closed."
                        : newStatus === "Resolved"
                            ? "Ticket is resolved."
                            : newStatus && newStatus !== prevStatus
                                ? `Ticket status changed from "${prevStatus}" to "${newStatus}".`
                                : ""
                    : newStatus === "Closed"
                        ? trimmedReason
                            ? `Ticket is closed , Remarks : "${trimmedReason}".`
                            : "Ticket is closed."
                        : newStatus === "Resolved"
                            ? trimmedReason
                                ? `Ticket is resolved , Remarks : "${trimmedReason}".`
                                : "Ticket is resolved."
                            : newStatus && newStatus !== prevStatus && trimmedReason
                                ? `Ticket status changed from "${prevStatus}" to "${newStatus}" , Remarks : "${trimmedReason}".`
                                : "";
                const actorUserId = Number.isFinite(userId) && userId > 0 ? userId : undefined;
                let ticket = {};
                if (newStatus !== "Closed" && newStatus !== "Resolved") {
                    if (commentText) {
                        const [updatedTicket] = yield prisma.$transaction([
                            prisma.tickets.update({
                                where: { id },
                                data: dataToUpdate,
                                include: {
                                    users: true,
                                    customers: true,
                                    other_tickets: true,
                                    tickets: true,
                                    categories: true,
                                    agents_user: true,
                                    sla_priority: true,
                                },
                            }),
                            prisma.ticket_comments.create({
                                data: {
                                    ticket_id: id,
                                    user_id: actorUserId,
                                    comment_text: commentText,
                                    comment_type: "System",
                                    is_internal: true,
                                },
                            }),
                        ]);
                        ticket = updatedTicket;
                    }
                    else {
                        ticket = yield prisma.tickets.update({
                            where: { id },
                            data: dataToUpdate,
                            include: {
                                users: true,
                                customers: true,
                                other_tickets: true,
                                tickets: true,
                                categories: true,
                                agents_user: true,
                                sla_priority: true,
                            },
                        });
                    }
                    // SLA pause / resume based on status
                    if (newStatus === "Waiting for Customer Response") {
                        yield SLAMonitoringService_1.BusinessHoursAwareSLAMonitoringService.pauseTicketSLA(id, "Waiting for customer response");
                    }
                    if (existing.status === "Waiting for Customer Response" &&
                        newStatus !== "Waiting for Customer Response") {
                        yield SLAMonitoringService_1.BusinessHoursAwareSLAMonitoringService.resumeTicketSLA(id);
                    }
                    // Handle specific SLA events
                    // await this.handleSpecificSLAUpdates(id, existing, req.body);
                }
                else {
                    const [updatedTicket, comment] = yield prisma.$transaction([
                        prisma.tickets.update({
                            where: { id },
                            data: dataToUpdate,
                            include: {
                                users: true,
                                customers: true,
                                other_tickets: true,
                                tickets: true,
                                categories: true,
                                agents_user: true,
                                ticket_sla_history: true,
                                sla_priority: true,
                            },
                        }),
                        prisma.ticket_comments.create({
                            data: {
                                ticket_id: id,
                                user_id: userId,
                                comment_text: commentText,
                                comment_type: "System",
                                is_internal: true,
                            },
                            include: {
                                ticket_comment_users: {
                                    select: {
                                        id: true,
                                        first_name: true,
                                        last_name: true,
                                        email: true,
                                    },
                                },
                            },
                        }),
                    ]);
                    if (newStatus === "Resolved" && prevStatus !== "Resolved") {
                        void (0, sendSatisfactionEmail_1.sendSatisfactionEmail)({
                            body: "Resolved",
                            ticketId: updatedTicket.id,
                            companyId: ((_c = updatedTicket === null || updatedTicket === void 0 ? void 0 : updatedTicket.customers) === null || _c === void 0 ? void 0 : _c.company_id) || null,
                            requesterEmail: (updatedTicket === null || updatedTicket === void 0 ? void 0 : updatedTicket.customer_email) ||
                                ((_d = updatedTicket === null || updatedTicket === void 0 ? void 0 : updatedTicket.customers) === null || _d === void 0 ? void 0 : _d.email) ||
                                "",
                            ticketNumber: updatedTicket.ticket_number,
                            requesterName: (updatedTicket === null || updatedTicket === void 0 ? void 0 : updatedTicket.customer_name) ||
                                `${((_e = updatedTicket === null || updatedTicket === void 0 ? void 0 : updatedTicket.customers) === null || _e === void 0 ? void 0 : _e.first_name) || ""} ${((_f = updatedTicket === null || updatedTicket === void 0 ? void 0 : updatedTicket.customers) === null || _f === void 0 ? void 0 : _f.last_name) || ""}`.trim(),
                        }).catch((satErr) => console.error("❌ Error sending satisfaction email:", satErr));
                    }
                    // Mark resolution SLA as completed (monitoring service will determine if breached)
                    yield exports.ticketController.handleSLACompletion(id, req.body.status);
                    if (!isFromReply) {
                        yield sendEmailComment_1.default.sendCommentEmailToCustomer(updatedTicket, Object.assign(Object.assign({}, comment), { mailInternal: true }), []);
                    }
                    ticket = updatedTicket;
                }
                console.log("dataToUpdate.time_spent_minutes", dataToUpdate.time_spent_minutes, ticket === null || ticket === void 0 ? void 0 : ticket.customers, Number(((_g = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _g === void 0 ? void 0 : _g.l1_support_used_hours) || 0), Number((_h = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _h === void 0 ? void 0 : _h.l1_support_used_hours), Number(((_j = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _j === void 0 ? void 0 : _j.l1_support_used_hours) || 0) +
                    dataToUpdate.time_spent_minutes, elapsedSec);
                if ((ticket === null || ticket === void 0 ? void 0 : ticket.customers) &&
                    ((_k = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _k === void 0 ? void 0 : _k.l1_support_applicable) == "true" &&
                    (ticket === null || ticket === void 0 ? void 0 : ticket.support_level_id) == "L1") {
                    const parsedExistingHours = Number((_l = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _l === void 0 ? void 0 : _l.l1_support_used_hours);
                    const existingHours = Number.isFinite(parsedExistingHours)
                        ? parsedExistingHours
                        : 0;
                    const spentSeconds = Math.max(0, Number(elapsedSec) || 0);
                    const spentHours = spentSeconds / 3600;
                    yield prisma.customers.update({
                        where: { id: (_m = ticket === null || ticket === void 0 ? void 0 : ticket.customers) === null || _m === void 0 ? void 0 : _m.id },
                        data: {
                            l1_support_used_hours: (existingHours + spentHours)
                                .toFixed(2)
                                .toString(),
                        },
                    });
                }
                res.success("Ticket updated successfully", serializeTicket(ticket, true), 200);
                (0, realtime_1.emitTicketUpdated)(ticket, "status_updated");
                const updateActorName = `${((_o = req === null || req === void 0 ? void 0 : req.user) === null || _o === void 0 ? void 0 : _o.first_name) || ""} ${((_p = req === null || req === void 0 ? void 0 : req.user) === null || _p === void 0 ? void 0 : _p.last_name) || ""}`.trim();
                const updateActorEmail = ((_q = req === null || req === void 0 ? void 0 : req.user) === null || _q === void 0 ? void 0 : _q.email) || undefined;
                if (newStatus && newStatus !== prevStatus) {
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_status_changed", {
                        ticket,
                        status: newStatus,
                        previousStatus: prevStatus,
                        performedByName: updateActorName || undefined,
                        performedByEmail: updateActorEmail,
                        remarks: trimmedReason || undefined,
                        actionSummary: `Ticket #${ticket.ticket_number} status changed from "${prevStatus}" to "${newStatus}".`,
                    });
                    if (newStatus === "Resolved") {
                        void groupNotification_service_1.default.notifyGroupByPurpose("ticket_resolved", {
                            ticket,
                            status: newStatus,
                            previousStatus: prevStatus,
                            performedByName: updateActorName || undefined,
                            performedByEmail: updateActorEmail,
                            remarks: trimmedReason || undefined,
                            actionSummary: `Ticket #${ticket.ticket_number} has been resolved.`,
                        });
                    }
                    else if (newStatus === "Closed") {
                        void groupNotification_service_1.default.notifyGroupByPurpose("ticket_closed", {
                            ticket,
                            status: newStatus,
                            previousStatus: prevStatus,
                            performedByName: updateActorName || undefined,
                            performedByEmail: updateActorEmail,
                            remarks: trimmedReason || undefined,
                            actionSummary: `Ticket #${ticket.ticket_number} has been closed.`,
                        });
                    }
                    else if ((newStatus === "Open" || newStatus === "ReOpen") &&
                        (prevStatus === "Resolved" || prevStatus === "Closed")) {
                        void groupNotification_service_1.default.notifyGroupByPurpose("ticket_reopened", {
                            ticket,
                            status: newStatus,
                            previousStatus: prevStatus,
                            performedByName: updateActorName || undefined,
                            performedByEmail: updateActorEmail,
                            remarks: trimmedReason || undefined,
                            actionSummary: `Ticket #${ticket.ticket_number} was reopened from "${prevStatus}".`,
                        });
                    }
                }
                if (dataToUpdate.priority !== undefined &&
                    Number(dataToUpdate.priority) !== Number(existing.priority)) {
                    const prevPriorityLabel = ((_r = existing.sla_priority) === null || _r === void 0 ? void 0 : _r.priority) || String(existing.priority);
                    const newPriorityLabel = ((_s = ticket === null || ticket === void 0 ? void 0 : ticket.sla_priority) === null || _s === void 0 ? void 0 : _s.priority) || String((ticket === null || ticket === void 0 ? void 0 : ticket.priority) || "");
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_priority_changed", {
                        ticket,
                        priority: newPriorityLabel,
                        previousPriority: prevPriorityLabel,
                        performedByName: updateActorName || undefined,
                        performedByEmail: updateActorEmail,
                        actionSummary: `Ticket #${ticket.ticket_number} priority changed from "${prevPriorityLabel}" to "${newPriorityLabel}".`,
                    });
                }
                if (dataToUpdate.assigned_agent_id !== undefined &&
                    Number(dataToUpdate.assigned_agent_id || 0) !== Number(existing.assigned_agent_id || 0)) {
                    const prevAgentId = Number(existing.assigned_agent_id || 0) || null;
                    const nextAgentId = dataToUpdate.assigned_agent_id !== null
                        ? Number(dataToUpdate.assigned_agent_id || 0) || null
                        : null;
                    const newAgentName = (ticket === null || ticket === void 0 ? void 0 : ticket.agents_user)
                        ? `${ticket.agents_user.first_name || ""} ${ticket.agents_user.last_name || ""}`.trim()
                        : "";
                    const prevAgentUser = prevAgentId
                        ? yield prisma.users
                            .findUnique({
                            where: { id: prevAgentId },
                            select: { first_name: true, last_name: true, email: true },
                        })
                            .catch(() => null)
                        : null;
                    const prevAgentName = prevAgentUser
                        ? `${prevAgentUser.first_name || ""} ${prevAgentUser.last_name || ""}`.trim() ||
                            prevAgentUser.email
                        : "";
                    const assignActionType = !nextAgentId
                        ? "unassigned"
                        : prevAgentId
                            ? "reassigned"
                            : "assigned";
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_assigned", {
                        ticket,
                        performedByName: updateActorName || undefined,
                        performedByEmail: updateActorEmail,
                        remarks: reason || undefined,
                        actionSummary: !nextAgentId
                            ? `Ticket #${ticket.ticket_number} was unassigned${prevAgentName ? ` from ${prevAgentName}` : ""}.`
                            : `Ticket #${ticket.ticket_number} was ${prevAgentId ? "reassigned" : "assigned"} to ${newAgentName || ((_t = ticket === null || ticket === void 0 ? void 0 : ticket.agents_user) === null || _t === void 0 ? void 0 : _t.email) || "an agent"}.`,
                    });
                    void notification_1.default.notifyTicketAssignment({
                        ticket,
                        actionType: assignActionType,
                        newAgentId: nextAgentId,
                        newAgentName: newAgentName || ((_u = ticket === null || ticket === void 0 ? void 0 : ticket.agents_user) === null || _u === void 0 ? void 0 : _u.email) || null,
                        previousAgentId: prevAgentId,
                        previousAgentName: prevAgentName || null,
                        actorName: updateActorName || updateActorEmail || null,
                        actorUserId: ((_v = req === null || req === void 0 ? void 0 : req.user) === null || _v === void 0 ? void 0 : _v.id) ? Number(req.user.id) : null,
                        reason: reason || null,
                    });
                }
            }
            catch (error) {
                console.error(error);
                res.error(error.message);
            }
        });
    },
    // Handle SLA completion when resolved/closed
    handleSLACompletion(ticketId, status) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const now = new Date();
                const pendingSLAs = yield prisma.sla_history.findMany({
                    where: {
                        ticket_id: ticketId,
                        sla_type: "Resolution",
                        status: "Pending",
                    },
                });
                if (pendingSLAs.length === 0)
                    return;
                let overallStatus = "Met";
                for (const sla of pendingSLAs) {
                    const isBreached = now > sla.target_time;
                    const slaStatus = isBreached ? "Breached" : "Met";
                    if (isBreached) {
                        overallStatus = "Breached";
                    }
                    yield prisma.sla_history.update({
                        where: { id: sla.id },
                        data: Object.assign({ status: slaStatus, actual_time: now }, (isBreached
                            ? {
                                time_to_breach: Math.floor((now.getTime() - sla.target_time.getTime()) / 60000),
                            }
                            : {})),
                    });
                }
                yield prisma.tickets.update({
                    where: { id: ticketId },
                    data: { sla_status: overallStatus },
                });
                console.log(`✅ Marked resolution SLA as ${overallStatus} for ticket ${ticketId}`);
            }
            catch (error) {
                console.error(`❌ Error handling SLA completion:`, error);
            }
        });
    },
    // Handle specific SLA updates during ticket changes
    handleSpecificSLAUpdates(ticketId, existingTicket, updateData) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                // Handle first response
                if (!existingTicket.first_response_at &&
                    updateData.status === "In Progress") {
                    yield prisma.tickets.update({
                        where: { id: ticketId },
                        data: { first_response_at: new Date() },
                    });
                    // Mark first response SLA as met
                    yield prisma.sla_history.updateMany({
                        where: {
                            ticket_id: ticketId,
                            sla_type: "response",
                            status: "pending",
                        },
                        data: {
                            status: "met",
                            actual_time: new Date(),
                        },
                    });
                    console.log(`✅ Marked first response SLA as met for ticket ${ticketId}`);
                }
                // Handle priority changes (recalculate SLA deadlines)
                // if (updateData.priority && updateData.priority !== existingTicket.priority) {
                //   await this.recalculateSLAForPriorityChange(ticketId, updateData.priority, existingTicket);
                // }
            }
            catch (error) {
                console.error(`❌ Error handling specific SLA updates:`, error);
            }
        });
    },
    actionsTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e;
            const ticketId = Number(req.params.id);
            const userId = Number((_a = req.user) === null || _a === void 0 ? void 0 : _a.id);
            const action = req.body.action;
            console.log("req. body : ", req.body);
            const reason = (req.body.reason || "").trim();
            if (!userId) {
                res
                    .status(401)
                    .json({ success: false, message: "Authentication required." });
                return;
            }
            if (isNaN(ticketId)) {
                res.status(400).json({ success: false, message: "Invalid ticket ID." });
                return;
            }
            const existing = yield prisma.tickets.findUnique({
                where: { id: ticketId },
            });
            if (!existing) {
                res.status(404).json({ success: false, message: "Ticket not found." });
                return;
            }
            if (existing.is_deleted) {
                res.status(400).json({
                    success: false,
                    message: "This ticket is in Deleted Tickets. Restore it before making changes.",
                });
                return;
            }
            // Build updatable fields from any body
            const allowedFields = new Set([
                "ticket_number",
                "customer_id",
                "assigned_agent_id",
                "category_id",
                "subject",
                "description",
                "priority",
                "status",
                "source",
                "sla_deadline",
                "sla_status",
                "first_response_at",
                "resolved_at",
                "closed_at",
                "assigned_by",
                "is_merged",
                "reopen_count",
                "time_spent_minutes",
                "last_reopened_at",
                "customer_satisfaction_rating",
                "customer_feedback",
                "tags",
                "merged_into_ticket_id",
            ]);
            const dataToUpdate = {};
            for (const [key, value] of Object.entries(req.body)) {
                if (allowedFields.has(key) && value !== undefined) {
                    dataToUpdate[key] = value;
                }
            }
            dataToUpdate.updated_at = new Date();
            let agentDetails = null;
            // Determine system comment text
            let commentText = "Ticket updated.";
            let message = "Ticket updated.";
            const escHtml = (v) => String(v !== null && v !== void 0 ? v : "")
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;");
            if (action === "ReOpen") {
                commentText = `Ticket reopened. ${reason ? "Reason: " + escHtml(reason) : ""}`;
                message = `Ticket reopened successfully. `;
                dataToUpdate.status = "Open";
                dataToUpdate.reopen_count = (Number(existing.reopen_count) || 0) + 1;
                dataToUpdate.last_reopened_at = new Date();
            }
            else if (action === "Allocate") {
                const agentId = Number(req.body.assigned_agent_id);
                if (!Number.isInteger(agentId) || agentId <= 0) {
                    res.status(400).json({
                        success: false,
                        message: "Invalid assigned_agent_id.",
                    });
                    return;
                }
                const existingAgent = yield prisma.users.findUnique({
                    where: { id: agentId },
                });
                agentDetails = existingAgent;
                if (!existingAgent) {
                    res.status(404).json({
                        success: false,
                        message: `Agent with id ${agentId} not found.`,
                    });
                    return;
                }
                const safeAgentName = `${(existingAgent === null || existingAgent === void 0 ? void 0 : existingAgent.first_name) || ""} ${(existingAgent === null || existingAgent === void 0 ? void 0 : existingAgent.last_name) || ""}`.trim();
                message = `Ticket allocated to agent ${safeAgentName} successfully`;
                commentText = `Ticket allocated to agent <strong>${escHtml(safeAgentName)}</strong>.${reason ? " Reason: " + escHtml(reason) : ""}`;
                dataToUpdate.status = dataToUpdate.status || "Open";
                dataToUpdate.assigned_by = userId;
            }
            else if (action === "Merge") {
                const parentId = Number(req.body.merged_into_ticket_id);
                if (!Number.isInteger(parentId) || parentId <= 0 || parentId === ticketId) {
                    res.status(400).json({
                        success: false,
                        message: "Invalid parent ticket ID.",
                    });
                    return;
                }
                const parentTicket = yield prisma.tickets.findUnique({
                    where: { id: parentId },
                    select: { id: true, ticket_number: true, subject: true, is_deleted: true },
                });
                if (!parentTicket || parentTicket.is_deleted) {
                    res.status(404).json({
                        success: false,
                        message: "Parent ticket not found.",
                    });
                    return;
                }
                commentText = `Ticket merged into parent ticket number <strong>${escHtml(parentTicket.ticket_number)}</strong>${parentTicket.subject ? `, Subject: "${escHtml(parentTicket.subject)}"` : ""}`;
                dataToUpdate.is_merged = true;
                dataToUpdate.merged_into_ticket_id = parentId;
                dataToUpdate.status = "Merged";
                dataToUpdate.updated_at = new Date();
            }
            try {
                // Execute update and comment creation atomically
                const [updatedTicket, comment] = yield prisma.$transaction([
                    prisma.tickets.update({
                        where: { id: ticketId },
                        data: dataToUpdate,
                        include: {
                            users: true,
                            customers: true,
                            agents_user: true,
                            sla_priority: true,
                            ticket_sla_history: true,
                        },
                    }),
                    prisma.ticket_comments.create({
                        data: {
                            ticket_id: ticketId,
                            user_id: userId,
                            comment_text: commentText,
                            comment_type: "System",
                            is_internal: true,
                        },
                        include: {
                            ticket_comment_users: {
                                select: {
                                    id: true,
                                    first_name: true,
                                    last_name: true,
                                    email: true,
                                },
                            },
                        },
                    }),
                ]);
                // Notify agent via email (in-app + email escalation runs below)
                if (action === "Allocate") {
                    yield sendEmailComment_1.default.sendCommentEmailToCustomer(updatedTicket, Object.assign(Object.assign({}, comment), { mailInternal: true }), [agentDetails === null || agentDetails === void 0 ? void 0 : agentDetails.email]);
                }
                else {
                    yield sendEmailComment_1.default.sendCommentEmailToCustomer(updatedTicket, Object.assign(Object.assign({}, comment), { mailInternal: true }), []);
                }
                res.status(200).json({
                    success: true,
                    message: message,
                    data: serializeTicket(updatedTicket, true),
                });
                (0, realtime_1.emitTicketUpdated)(updatedTicket, "actions_updated");
                const actionActorName = `${((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.first_name) || ""} ${((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.last_name) || ""}`.trim();
                const actionActorEmail = ((_d = req === null || req === void 0 ? void 0 : req.user) === null || _d === void 0 ? void 0 : _d.email) || undefined;
                if (action === "Allocate") {
                    const targetAgentName = agentDetails
                        ? `${agentDetails.first_name || ""} ${agentDetails.last_name || ""}`.trim()
                        : "";
                    const prevAgentId = Number(existing.assigned_agent_id || 0) || null;
                    const prevAgentUser = prevAgentId
                        ? yield prisma.users
                            .findUnique({
                            where: { id: prevAgentId },
                            select: { first_name: true, last_name: true, email: true },
                        })
                            .catch(() => null)
                        : null;
                    const prevAgentName = prevAgentUser
                        ? `${prevAgentUser.first_name || ""} ${prevAgentUser.last_name || ""}`.trim() ||
                            prevAgentUser.email
                        : "";
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_assigned", {
                        ticket: updatedTicket,
                        assignedAgentName: targetAgentName || undefined,
                        assignedAgentEmail: (agentDetails === null || agentDetails === void 0 ? void 0 : agentDetails.email) || undefined,
                        performedByName: actionActorName || undefined,
                        performedByEmail: actionActorEmail,
                        remarks: reason || undefined,
                        actionSummary: `Ticket #${updatedTicket.ticket_number} allocated to ${targetAgentName || (agentDetails === null || agentDetails === void 0 ? void 0 : agentDetails.email) || "agent"}.`,
                    });
                    void notification_1.default.notifyTicketAssignment({
                        ticket: updatedTicket,
                        actionType: prevAgentId && prevAgentId !== Number(updatedTicket.assigned_agent_id || 0) ? "reassigned" : "assigned",
                        newAgentId: Number(updatedTicket.assigned_agent_id || 0) || null,
                        newAgentName: targetAgentName || (agentDetails === null || agentDetails === void 0 ? void 0 : agentDetails.email) || null,
                        previousAgentId: prevAgentId,
                        previousAgentName: prevAgentName || null,
                        actorName: actionActorName || actionActorEmail || null,
                        actorUserId: ((_e = req === null || req === void 0 ? void 0 : req.user) === null || _e === void 0 ? void 0 : _e.id) ? Number(req.user.id) : null,
                        reason: reason || null,
                        skipEmails: (agentDetails === null || agentDetails === void 0 ? void 0 : agentDetails.email) ? [agentDetails.email] : [],
                    });
                }
                else if (action === "ReOpen") {
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_reopened", {
                        ticket: updatedTicket,
                        status: updatedTicket.status,
                        previousStatus: existing.status,
                        performedByName: actionActorName || undefined,
                        performedByEmail: actionActorEmail,
                        remarks: reason || undefined,
                        actionSummary: `Ticket #${updatedTicket.ticket_number} was reopened.`,
                    });
                }
                else if (action === "Merge") {
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_merged", {
                        ticket: updatedTicket,
                        status: updatedTicket.status,
                        previousStatus: existing.status,
                        performedByName: actionActorName || undefined,
                        performedByEmail: actionActorEmail,
                        remarks: reason || undefined,
                        actionSummary: `Ticket #${updatedTicket.ticket_number} was merged.`,
                    });
                }
                if (updatedTicket.status && updatedTicket.status !== existing.status) {
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_status_changed", {
                        ticket: updatedTicket,
                        status: updatedTicket.status,
                        previousStatus: existing.status,
                        performedByName: actionActorName || undefined,
                        performedByEmail: actionActorEmail,
                        remarks: reason || undefined,
                        actionSummary: `Ticket #${updatedTicket.ticket_number} status changed from "${existing.status}" to "${updatedTicket.status}".`,
                    });
                }
            }
            catch (err) {
                console.error("actionsTicket error:", err);
                if (err.code === "P2025") {
                    res.status(404).json({ success: false, message: "Ticket not found." });
                }
                else {
                    res
                        .status(500)
                        .json({ success: false, message: "An unexpected error occurred." });
                }
            }
        });
    },
    mergeTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e;
            const ticketId = Number(req.params.id);
            const userId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
            const parentId = Number(req.body.parent_id);
            if (!Number.isInteger(ticketId) || ticketId <= 0) {
                res.status(400).json({ success: false, message: "Invalid ticket ID." });
                return;
            }
            if (!Number.isInteger(parentId) || parentId <= 0) {
                res
                    .status(400)
                    .json({ success: false, message: "Invalid parent ticket ID." });
                return;
            }
            if (ticketId === parentId) {
                res
                    .status(400)
                    .json({ success: false, message: "Cannot merge a ticket into itself." });
                return;
            }
            try {
                const [existing, childTicket] = yield Promise.all([
                    prisma.tickets.findUnique({ where: { id: parentId } }),
                    prisma.tickets.findUnique({
                        where: { id: ticketId },
                        select: { id: true, is_deleted: true },
                    }),
                ]);
                if (!existing || existing.is_deleted) {
                    return res.error("Parent Ticket not found", 404);
                }
                if (!childTicket || childTicket.is_deleted) {
                    return res.error("Ticket not found or is currently in Deleted Tickets", 404);
                }
                // Start transaction so update + comment + email send atomically
                const [updatedTicket, comment] = yield prisma.$transaction([
                    // 1) Mark this ticket as merged
                    prisma.tickets.update({
                        where: { id: ticketId },
                        data: {
                            merged_into_ticket_id: parentId,
                            is_merged: true,
                            status: "Merged",
                            updated_at: new Date(),
                            // Optionally increment a merge count or similar
                        },
                        include: {
                            users: true,
                            customers: true,
                            agents_user: true,
                            ticket_sla_history: true,
                            sla_priority: true,
                        },
                    }),
                    // 2) Create an internal merge comment
                    prisma.ticket_comments.create({
                        data: {
                            ticket_id: ticketId,
                            user_id: Number(userId),
                            comment_text: `Ticket merged into parent ticket number ${existing === null || existing === void 0 ? void 0 : existing.ticket_number}, subject: "${existing === null || existing === void 0 ? void 0 : existing.subject}".`,
                            comment_type: "System",
                            is_internal: true,
                        },
                        include: {
                            ticket_comment_users: {
                                select: {
                                    id: true,
                                    first_name: true,
                                    last_name: true,
                                    email: true,
                                },
                            },
                        },
                    }),
                ]);
                // 3) Notify customer via email (outside transaction)
                yield sendEmailComment_1.default.sendCommentEmailToCustomer(updatedTicket, comment, []);
                // 4) Send success response
                res.status(200).json({
                    success: true,
                    message: "Ticket merged successfully.",
                    data: serializeTicket(updatedTicket, true),
                });
                (0, realtime_1.emitTicketUpdated)(updatedTicket, "merged");
                const mergeActorName = `${((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.first_name) || ""} ${((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.last_name) || ""}`.trim();
                void groupNotification_service_1.default.notifyGroupByPurpose("ticket_merged", {
                    ticket: updatedTicket,
                    performedByName: mergeActorName || undefined,
                    performedByEmail: ((_d = req === null || req === void 0 ? void 0 : req.user) === null || _d === void 0 ? void 0 : _d.email) || undefined,
                    extraFields: [
                        {
                            label: "Parent Ticket",
                            value: `#${existing.ticket_number} (${existing.subject})`,
                        },
                    ],
                    actionSummary: `Ticket #${updatedTicket.ticket_number} was merged into parent ticket #${existing.ticket_number}.`,
                });
                void groupNotification_service_1.default.notifyGroupByPurpose("ticket_status_changed", {
                    ticket: updatedTicket,
                    status: "Merged",
                    performedByName: mergeActorName || undefined,
                    performedByEmail: ((_e = req === null || req === void 0 ? void 0 : req.user) === null || _e === void 0 ? void 0 : _e.email) || undefined,
                    actionSummary: `Ticket #${updatedTicket.ticket_number} status changed to "Merged".`,
                });
            }
            catch (err) {
                console.error("mergeTicket error:", err);
                // Distinguish Prisma not found error
                if (err.code === "P2025") {
                    res.status(404).json({ success: false, message: "Ticket not found." });
                }
                else {
                    res.status(500).json({
                        success: false,
                        message: "An unexpected error occurred while merging the ticket.",
                    });
                }
            }
        });
    },
    addCCTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e;
            try {
                const ticketId = Number(req.params.id);
                const currentUserId = Number((_a = req.user) === null || _a === void 0 ? void 0 : _a.id);
                const toAdd = req.body.add_user_id || [];
                // const toDelete: number[] = req.body.delete_user_ids || [];
                const otherEmails = req.body.other_emails || [];
                if (!Array.isArray(toAdd) ||
                    !Array.isArray(req.body.delete_user_ids) ||
                    !Array.isArray(otherEmails)) {
                    return res.error("add_user_id, delete_user_ids and other_emails must be arrays.", 400);
                }
                const existing = yield prisma.tickets.findUnique({
                    where: { id: ticketId },
                    include: { cc_of_ticket: true },
                });
                if (!existing) {
                    return res.error("Ticket not found", 404);
                }
                if (existing.is_deleted) {
                    return res.error("This ticket is in Deleted Tickets. Restore it before making changes.", 400);
                }
                const txOps = [];
                // Deletions
                // Delete CC users
                if (req.body.delete_user_ids.length > 0) {
                    const userIdsToDelete = [];
                    const emailsToDelete = [];
                    for (const item of req.body.delete_user_ids) {
                        if (typeof item === "number") {
                            userIdsToDelete.push(item);
                        }
                        else if (typeof item === "string") {
                            emailsToDelete.push(item);
                        }
                    }
                    if (userIdsToDelete.length > 0) {
                        txOps.push(prisma.cc_of_ticket.deleteMany({
                            where: {
                                ticket_id: ticketId,
                                user_id: { in: userIdsToDelete },
                            },
                        }));
                        for (const uid of userIdsToDelete) {
                            const user = yield prisma.users.findUnique({
                                where: { id: uid },
                            });
                            txOps.push(prisma.ticket_comments.create({
                                data: {
                                    ticket_id: ticketId,
                                    user_id: currentUserId,
                                    comment_text: `User <strong>${(user === null || user === void 0 ? void 0 : user.first_name) + " " + (user === null || user === void 0 ? void 0 : user.last_name)}</strong> removed from CC of this ticket.`,
                                    comment_type: "System",
                                    is_internal: true,
                                },
                            }));
                        }
                    }
                    console.log("user Email ; ", emailsToDelete, req.body.delete_user_ids);
                    // Delete external email CC
                    if (emailsToDelete.length > 0) {
                        txOps.push(prisma.cc_of_ticket.deleteMany({
                            where: {
                                ticket_id: ticketId,
                                others_of_ticket_cc: { in: emailsToDelete },
                            },
                        }));
                        console.log("user Email ; ", txOps, emailsToDelete, req.body.delete_user_ids);
                        for (const email of emailsToDelete) {
                            txOps.push(prisma.ticket_comments.create({
                                data: {
                                    ticket_id: ticketId,
                                    user_id: currentUserId,
                                    comment_text: `External email <strong>${email}</strong> removed from CC of this ticket.`,
                                    comment_type: "System",
                                    is_internal: true,
                                },
                            }));
                        }
                    }
                }
                // if (toDelete.length > 0) {
                //   txOps.push(
                //     prisma.cc_of_ticket.deleteMany({
                //       where: {
                //         ticket_id: ticketId,
                //         user_id: { in: toDelete },
                //       },
                //     }),
                //   );
                //   // Add comments for each removal
                //   for (const uid of toDelete) {
                //     const user = await prisma.users.findUnique({
                //       where: { id: uid },
                //     });
                //     txOps.push(
                //       prisma.ticket_comments.create({
                //         data: {
                //           ticket_id: ticketId,
                //           user_id: currentUserId,
                //           comment_text: `User <strong>${
                //             user?.first_name + " " + user?.last_name
                //           }</strong> removed from CC of this ticket.`,
                //           comment_type: "System",
                //           is_internal: true,
                //         },
                //       }),
                //     );
                //   }
                // }
                const addedUserEmails = [];
                // Additions
                if (toAdd.length > 0) {
                    // Prevent duplicates
                    const existingCCIds = existing.cc_of_ticket.map((cc) => cc.user_id);
                    const newAdds = toAdd.filter((uid) => !existingCCIds.includes(uid));
                    // newAdds.forEach((uid) => {
                    for (const uid of newAdds) {
                        const user = yield prisma.users.findUnique({
                            where: { id: uid },
                        });
                        if (user === null || user === void 0 ? void 0 : user.email) {
                            addedUserEmails.push(user.email);
                        }
                        txOps.push(prisma.cc_of_ticket.create({
                            data: {
                                ticket_id: ticketId,
                                user_id: uid,
                                created_by: currentUserId,
                            },
                        }));
                        txOps.push(prisma.ticket_comments.create({
                            data: {
                                ticket_id: ticketId,
                                user_id: currentUserId,
                                comment_text: `User <strong>${(user === null || user === void 0 ? void 0 : user.first_name) + " " + (user === null || user === void 0 ? void 0 : user.last_name)}</strong> added to CC of this ticket.`,
                                comment_type: "System",
                                is_internal: true,
                            },
                        }));
                    }
                }
                // Add external email CC
                if ((otherEmails === null || otherEmails === void 0 ? void 0 : otherEmails.length) > 0) {
                    // Get existing external emails
                    const existingEmails = existing.cc_of_ticket
                        .map((cc) => cc.others_of_ticket_cc)
                        .filter(Boolean);
                    // Remove duplicates from incoming list
                    const uniqueEmails = [...new Set(otherEmails)];
                    // Only add emails not already present
                    const newEmails = uniqueEmails.filter((email) => !existingEmails.includes(email));
                    for (const email of newEmails) {
                        txOps.push(prisma.cc_of_ticket.create({
                            data: {
                                ticket_id: ticketId,
                                others_of_ticket_cc: email,
                                created_by: currentUserId,
                            },
                        }));
                        txOps.push(prisma.ticket_comments.create({
                            data: {
                                ticket_id: ticketId,
                                user_id: currentUserId,
                                comment_text: `External email <strong>${email}</strong> added to CC of this ticket.`,
                                comment_type: "System",
                                is_internal: true,
                            },
                        }));
                    }
                }
                // Run all operations in one transaction
                if (txOps.length > 0) {
                    yield prisma.$transaction(txOps);
                }
                yield prisma.tickets.update({
                    where: { id: ticketId },
                    data: {
                        updated_at: new Date(),
                    },
                });
                // Reload ticket
                const finalTicket = yield prisma.tickets.findUnique({
                    where: { id: ticketId },
                    include: {
                        agents_user: true,
                        cc_of_ticket: {
                            include: {
                                user_of_ticket_cc: {
                                    select: {
                                        id: true,
                                        first_name: true,
                                        last_name: true,
                                        email: true,
                                    },
                                },
                            },
                        },
                        customers: true,
                    },
                });
                // Notify newly added CC users (always allowed for users; customer boundation does not apply)
                if (addedUserEmails.length > 0) {
                    yield sendEmailComment_1.default.sendCommentEmailToCustomer(finalTicket, {
                        comment_text: "You have been added to CC on this ticket.",
                        mailInternal: true,
                    }, addedUserEmails);
                }
                res.success("Ticket updated successfully", serializeTicket(finalTicket, true), 200);
                (0, realtime_1.emitTicketUpdated)(finalTicket, "cc_updated");
                if (txOps.length > 0 && finalTicket) {
                    const ccActorName = `${((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.first_name) || ""} ${((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.last_name) || ""}`.trim();
                    const ccSummaryParts = [];
                    if (addedUserEmails.length > 0)
                        ccSummaryParts.push(`Added Users: ${addedUserEmails.join(", ")}`);
                    if (otherEmails.length > 0)
                        ccSummaryParts.push(`External Emails: ${otherEmails.join(", ")}`);
                    if (((_d = req.body.delete_user_ids) === null || _d === void 0 ? void 0 : _d.length) > 0)
                        ccSummaryParts.push(`Removed ${req.body.delete_user_ids.length} CC entry(s)`);
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_cc_updated", {
                        ticket: finalTicket,
                        performedByName: ccActorName || undefined,
                        performedByEmail: ((_e = req === null || req === void 0 ? void 0 : req.user) === null || _e === void 0 ? void 0 : _e.email) || undefined,
                        actionSummary: `CC recipients updated on Ticket #${finalTicket.ticket_number}.`,
                        extraFields: ccSummaryParts.length
                            ? [{ label: "CC Changes", value: ccSummaryParts.join(" | ") }]
                            : undefined,
                    });
                }
            }
            catch (error) {
                console.error(error);
                res.error(error.message);
            }
        });
    },
    getTicketById(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c;
            try {
                res.set("Cache-Control", "no-store, no-cache, must-revalidate");
                yield Promise.all([
                    (0, customerColumns_1.ensureCustomerExtendedColumns)(),
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const id = Number(req.params.id);
                const ticket = yield prisma.tickets.findUnique({
                    where: { id },
                    include: {
                        agents_user: true,
                        users: true,
                        deleted_by_user: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                                username: true,
                            },
                        },
                        tickets: {
                            select: {
                                id: true,
                                ticket_number: true,
                                sla_status: true,
                                subject: true,
                                status: true,
                                priority: true,
                                created_at: true,
                                updated_at: true,
                                sla_priority: true,
                            },
                        },
                        categories: true,
                        other_tickets: {
                            select: {
                                id: true,
                                ticket_number: true,
                                sla_status: true,
                                subject: true,
                                status: true,
                                priority: true,
                                created_at: true,
                                updated_at: true,
                                sla_priority: true,
                            },
                        },
                        ticket_sla_history: true,
                        ticket_attachments: true,
                        sla_priority: true,
                        ticket_comments: {
                            select: {
                                id: true,
                                ticket_id: true,
                                user_id: true,
                                comment_text: true,
                                customer_id: true,
                                comment_type: true,
                                is_internal: true,
                                mentioned_users: true,
                                attachment_urls: true,
                                email_message_id: true,
                                created_at: true,
                                updated_at: true,
                                email_body_text: true,
                                ticket_comment_users: {
                                    select: {
                                        id: true,
                                        first_name: true,
                                        last_name: true,
                                        email: true,
                                        avatar: true,
                                    },
                                },
                                ticket_comment_customers: {
                                    select: {
                                        id: true,
                                        first_name: true,
                                        last_name: true,
                                        email: true,
                                    },
                                },
                            },
                            orderBy: { created_at: "asc" },
                        },
                        customers: {
                            select: {
                                id: true,
                                company_id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                                phone: true,
                                job_title: true,
                                support_type: true,
                                server_hosted_on: true,
                                server_details: true,
                                total_ticket_limit: true,
                                signed_waiver_form: true,
                                l1_support_applicable: true,
                                l1_support_hours: true,
                                l1_support_used_hours: true,
                                customer_support_type: {
                                    select: { id: true, category_name: true },
                                },
                                companies: { select: { id: true, company_name: true } },
                            },
                        },
                        cc_of_ticket: {
                            include: {
                                user_of_ticket_cc: true,
                            },
                        },
                    },
                });
                if (!ticket) {
                    res.error("Ticket not found", 404);
                    return;
                }
                if (ticket.is_deleted) {
                    const authUserId = Number((_a = req.user) === null || _a === void 0 ? void 0 : _a.id);
                    let canViewDeleted = false;
                    if (Number.isInteger(authUserId) && authUserId > 0) {
                        const authDbUser = yield prisma.users.findUnique({
                            where: { id: authUserId },
                            select: {
                                is_active: true,
                                role_id: true,
                                user_role: { select: { name: true } },
                            },
                        });
                        if (authDbUser && authDbUser.is_active !== false) {
                            const roleName = (_b = authDbUser.user_role) === null || _b === void 0 ? void 0 : _b.name;
                            if ((0, rolePermissions_1.isPrivilegedRoleName)(roleName)) {
                                canViewDeleted = true;
                            }
                            else {
                                const perms = yield (0, rolePermissions_1.getPermissionsForRole)(authDbUser.role_id, roleName);
                                canViewDeleted = perms.includes("deleted-tickets");
                            }
                        }
                    }
                    if (!canViewDeleted) {
                        res.error("Ticket not found", 404);
                        return;
                    }
                }
                // Resolve customer defaults & ticket history (by linked customer or matching email)
                let resolvedCustomer = ticket.customers;
                if (!resolvedCustomer && ticket.customer_email) {
                    resolvedCustomer = yield prisma.customers.findFirst({
                        where: { email: ticket.customer_email },
                        select: {
                            id: true,
                            company_id: true,
                            first_name: true,
                            last_name: true,
                            email: true,
                            phone: true,
                            job_title: true,
                            support_type: true,
                            server_hosted_on: true,
                            server_details: true,
                            total_ticket_limit: true,
                            signed_waiver_form: true,
                            l1_support_applicable: true,
                            l1_support_hours: true,
                            l1_support_used_hours: true,
                            customer_support_type: {
                                select: { id: true, category_name: true },
                            },
                            companies: { select: { id: true, company_name: true } },
                        },
                    });
                }
                const historyWhere = (resolvedCustomer === null || resolvedCustomer === void 0 ? void 0 : resolvedCustomer.id)
                    ? resolvedCustomer.email
                        ? {
                            is_deleted: false,
                            OR: [
                                { customer_id: resolvedCustomer.id },
                                { customer_email: resolvedCustomer.email },
                            ],
                        }
                        : { customer_id: resolvedCustomer.id, is_deleted: false }
                    : ticket.customer_email
                        ? { customer_email: ticket.customer_email, is_deleted: false }
                        : null;
                let customerTicketCount = 0;
                let customerYearTicketCount = 0;
                let customerTicketHistory = [];
                let customerSupportLevelCounts = {};
                if (historyWhere) {
                    const yearStart = new Date(new Date().getFullYear(), 0, 1);
                    const [countRes, yearCountRes, historyRes, supportGroups] = yield Promise.all([
                        prisma.tickets.count({ where: historyWhere }),
                        prisma.tickets.count({
                            where: {
                                AND: [historyWhere, { created_at: { gte: yearStart } }],
                            },
                        }),
                        prisma.tickets.findMany({
                            where: historyWhere,
                            orderBy: { created_at: "desc" },
                            take: 5,
                            select: {
                                id: true,
                                ticket_number: true,
                                subject: true,
                                status: true,
                                sla_status: true,
                                created_at: true,
                                sla_priority: { select: { id: true, priority: true } },
                            },
                        }),
                        prisma.tickets.groupBy({
                            by: ["support_level_id"],
                            where: historyWhere,
                            _count: { _all: true },
                        }),
                    ]);
                    customerTicketCount = countRes;
                    customerYearTicketCount = yearCountRes;
                    customerTicketHistory = historyRes;
                    for (const grp of supportGroups) {
                        const key = (grp.support_level_id || "OTHER").trim().toUpperCase();
                        customerSupportLevelCounts[key] = (customerSupportLevelCounts[key] || 0) + (((_c = grp._count) === null || _c === void 0 ? void 0 : _c._all) || 0);
                    }
                }
                const serialized = Object.assign(Object.assign({}, serializeTicket(ticket, true)), { customers: resolvedCustomer || undefined, customer_ticket_count: customerTicketCount, customer_year_ticket_count: customerYearTicketCount, customer_ticket_history: customerTicketHistory, customer_support_level_counts: customerSupportLevelCounts });
                res.success("Ticket fetched successfully", serialized, 200);
            }
            catch (error) {
                console.log("Error : ", error);
                res.error(error.message);
            }
        });
    },
    deleteTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e;
            try {
                yield (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)();
                const { id, ids } = req.body;
                const actorUserId = Number((_a = req === null || req === void 0 ? void 0 : req.user) === null || _a === void 0 ? void 0 : _a.id) || null;
                const deleteActorName = `${((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.first_name) || ""} ${((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.last_name) || ""}`.trim();
                const deletedAt = new Date();
                if (id && !isNaN(Number(id))) {
                    const ticketId = Number(id);
                    const ticket = yield prisma.tickets.findFirst({
                        where: { id: ticketId, is_deleted: false },
                        select: {
                            id: true,
                            ticket_number: true,
                            subject: true,
                            status: true,
                            customer_name: true,
                            customer_email: true,
                        },
                    });
                    if (!ticket) {
                        res.error("Ticket not found", 404);
                        return;
                    }
                    yield prisma.tickets.update({
                        where: { id: ticketId },
                        data: {
                            is_deleted: true,
                            deleted_at: deletedAt,
                            deleted_by: actorUserId,
                        },
                    });
                    (0, realtime_1.emitTicketUpdated)(ticketId, "deleted");
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_deleted", {
                        ticketId: ticket.id,
                        ticketNumber: ticket.ticket_number,
                        subject: ticket.subject,
                        status: ticket.status,
                        customerName: ticket.customer_name,
                        customerEmail: ticket.customer_email,
                        performedByName: deleteActorName || undefined,
                        performedByEmail: ((_d = req === null || req === void 0 ? void 0 : req.user) === null || _d === void 0 ? void 0 : _d.email) || undefined,
                        extraFields: [{ label: "Action", value: "Moved to Deleted Tickets" }],
                        actionSummary: `Ticket #${ticket.ticket_number} ("${ticket.subject}") was moved to Deleted Tickets.`,
                    });
                    res.success(`Ticket #${ticket.ticket_number} moved to Deleted Tickets`, 200);
                    return;
                }
                if (Array.isArray(ids) && ids.length > 0) {
                    const numericIds = Array.from(new Set(ids
                        .map((item) => Number(item))
                        .filter((n) => Number.isInteger(n) && n > 0)));
                    if (numericIds.length === 0) {
                        res.error("Please provide valid 'ids[]' in the request body", 400);
                        return;
                    }
                    const existingTickets = yield prisma.tickets.findMany({
                        where: { id: { in: numericIds }, is_deleted: false },
                        select: {
                            id: true,
                            ticket_number: true,
                            subject: true,
                            status: true,
                            customer_name: true,
                            customer_email: true,
                        },
                    });
                    if (existingTickets.length === 0) {
                        res.error("No matching tickets found for deletion", 404);
                        return;
                    }
                    const targetIds = existingTickets.map((t) => t.id);
                    const updatedTickets = yield prisma.tickets.updateMany({
                        where: { id: { in: targetIds }, is_deleted: false },
                        data: {
                            is_deleted: true,
                            deleted_at: deletedAt,
                            deleted_by: actorUserId,
                        },
                    });
                    existingTickets.forEach((t) => (0, realtime_1.emitTicketUpdated)(t.id, "deleted"));
                    for (const t of existingTickets) {
                        void groupNotification_service_1.default.notifyGroupByPurpose("ticket_deleted", {
                            ticketId: t.id,
                            ticketNumber: t.ticket_number,
                            subject: t.subject,
                            status: t.status,
                            customerName: t.customer_name,
                            customerEmail: t.customer_email,
                            performedByName: deleteActorName || undefined,
                            performedByEmail: ((_e = req === null || req === void 0 ? void 0 : req.user) === null || _e === void 0 ? void 0 : _e.email) || undefined,
                            extraFields: [{ label: "Action", value: "Moved to Deleted Tickets" }],
                            actionSummary: `Ticket #${t.ticket_number} ("${t.subject}") was moved to Deleted Tickets.`,
                        });
                    }
                    res.success(`${updatedTickets.count} ticket(s) moved to Deleted Tickets`, 200);
                    return;
                }
                res.error("Please provide a valid 'id' or 'ids[]' in the request body", 400);
            }
            catch (error) {
                res.error(error.message, 500);
            }
        });
    },
    unspamTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d;
            try {
                yield Promise.all([
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const ticketId = Number(req.params.id);
                if (!Number.isInteger(ticketId) || ticketId <= 0) {
                    res.error("Invalid ticket ID", 400);
                    return;
                }
                const ticket = yield prisma.tickets.findUnique({
                    where: { id: ticketId },
                    select: {
                        id: true,
                        ticket_number: true,
                        status: true,
                        tags: true,
                        isSpam: true,
                        is_deleted: true,
                    },
                });
                if (!ticket) {
                    res.error("Ticket not found", 404);
                    return;
                }
                if (ticket.is_deleted) {
                    res.error("This ticket is in Deleted Tickets. Restore it before removing the Spam flag.", 400);
                    return;
                }
                if (!(0, ticketTags_1.isSpamFlagged)(ticket) && String(ticket.status || "").toLowerCase() !== "spam") {
                    res.success(`Ticket #${ticket.ticket_number} is already marked as not Spam`, {
                        id: ticket.id,
                        ticket_number: ticket.ticket_number,
                        isSpam: "N",
                        tags: ticket.tags,
                        status: ticket.status,
                    }, 200);
                    return;
                }
                const actorUserId = Number((_a = req.user) === null || _a === void 0 ? void 0 : _a.id) || null;
                const actorName = `${((_b = req.user) === null || _b === void 0 ? void 0 : _b.first_name) || ""} ${((_c = req.user) === null || _c === void 0 ? void 0 : _c.last_name) || ""}`.trim() ||
                    ((_d = req.user) === null || _d === void 0 ? void 0 : _d.email) ||
                    "Agent";
                const escapedActor = actorName
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;");
                const cleanedTags = (0, ticketTags_1.removeTicketTag)(ticket.tags, ticketTags_1.SPAM_TAG);
                const nextStatus = String(ticket.status || "").trim().toLowerCase() === "spam"
                    ? "New"
                    : ticket.status;
                const [updated] = yield prisma.$transaction([
                    prisma.tickets.update({
                        where: { id: ticketId },
                        data: {
                            isSpam: "N",
                            tags: cleanedTags,
                            status: nextStatus,
                            updated_at: new Date(),
                        },
                        select: {
                            id: true,
                            ticket_number: true,
                            isSpam: true,
                            tags: true,
                            status: true,
                        },
                    }),
                    prisma.ticket_comments.create({
                        data: {
                            ticket_id: ticketId,
                            user_id: actorUserId,
                            comment_text: `Ticket removed from Spam (Unspammed) by <strong>${escapedActor}</strong>.`,
                            comment_type: "System",
                            is_internal: true,
                        },
                    }),
                ]);
                (0, realtime_1.emitTicketUpdated)(ticketId, "unspammed");
                res.success(`Ticket #${ticket.ticket_number} unmarked as Spam`, updated, 200);
            }
            catch (error) {
                res.error(error.message, 500);
            }
        });
    },
    getSuspendedTickets(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield Promise.all([
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const { page = "1", limit = "10", search = "", sort_by = "", sort_order = "", } = req.query;
                const page_num = Math.max(1, parseInt(page, 10) || 1);
                const limit_num = Math.min(5000, Math.max(1, parseInt(limit, 10) || 10));
                const searchTerm = String(search || "").toLowerCase().trim();
                const andClauses = [
                    { is_deleted: false },
                    {
                        OR: [{ isSpam: "Y" }, { tags: { contains: "Spam" } }],
                    },
                ];
                if (searchTerm) {
                    andClauses.push({
                        OR: [
                            { subject: { contains: searchTerm } },
                            { ticket_number: { contains: searchTerm } },
                            { customer_name: { contains: searchTerm } },
                            { customer_email: { contains: searchTerm } },
                            { tags: { contains: searchTerm } },
                            {
                                customers: {
                                    OR: [
                                        { first_name: { contains: searchTerm } },
                                        { last_name: { contains: searchTerm } },
                                        { email: { contains: searchTerm } },
                                    ],
                                },
                            },
                        ],
                    });
                }
                const allowedSortFields = new Set([
                    "created_at",
                    "updated_at",
                    "ticket_number",
                    "subject",
                    "customer_email",
                    "status",
                ]);
                const requestedSortBy = String(sort_by || "").trim();
                const requestedSortOrder = String(sort_order || "").trim().toLowerCase() === "asc" ? "asc" : "desc";
                const orderBy = allowedSortFields.has(requestedSortBy)
                    ? { [requestedSortBy]: requestedSortOrder }
                    : { created_at: "desc" };
                const { data, pagination } = yield (0, pagination_1.paginate)({
                    model: prisma.tickets,
                    filters: { AND: andClauses },
                    page: page_num,
                    limit: limit_num,
                    orderBy,
                    select: {
                        id: true,
                        ticket_number: true,
                        subject: true,
                        status: true,
                        source: true,
                        tags: true,
                        isSpam: true,
                        sla_status: true,
                        priority: true,
                        support_level_id: true,
                        customer_id: true,
                        customer_name: true,
                        customer_email: true,
                        assigned_agent_id: true,
                        created_at: true,
                        updated_at: true,
                        is_deleted: true,
                        sla_priority: { select: { id: true, priority: true } },
                        customers: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                            },
                        },
                        agents_user: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                            },
                        },
                        _count: {
                            select: {
                                ticket_comments: true,
                                ticket_attachments: true,
                            },
                        },
                    },
                });
                const enriched = data.map((row) => (Object.assign(Object.assign({}, row), { isSpam: "Y", cause: "Detected as spam" })));
                res.success("Suspended tickets fetched successfully", enriched, 200, pagination);
            }
            catch (error) {
                res.error(error.message, 500);
            }
        });
    },
    recoverSuspendedTickets(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d;
            try {
                yield Promise.all([
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const { id, ids } = req.body;
                const actorUserId = Number((_a = req === null || req === void 0 ? void 0 : req.user) === null || _a === void 0 ? void 0 : _a.id) || null;
                const actorName = `${((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.first_name) || ""} ${((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.last_name) || ""}`.trim() ||
                    ((_d = req === null || req === void 0 ? void 0 : req.user) === null || _d === void 0 ? void 0 : _d.email) ||
                    "Agent";
                const rawIds = id && !isNaN(Number(id))
                    ? [Number(id)]
                    : Array.isArray(ids)
                        ? ids.map((item) => Number(item))
                        : [];
                const numericIds = Array.from(new Set(rawIds.filter((n) => Number.isInteger(n) && n > 0)));
                if (numericIds.length === 0) {
                    res.error("Please provide a valid 'id' or 'ids[]' in the request body", 400);
                    return;
                }
                const existingSpam = yield prisma.tickets.findMany({
                    where: {
                        id: { in: numericIds },
                        is_deleted: false,
                        OR: [{ isSpam: "Y" }, { tags: { contains: "Spam" } }],
                    },
                    select: {
                        id: true,
                        ticket_number: true,
                        status: true,
                        tags: true,
                    },
                });
                if (existingSpam.length === 0) {
                    res.error("No matching suspended (Spam) tickets found to recover", 404);
                    return;
                }
                const recoveredAt = new Date();
                const escapedActor = actorName
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;");
                yield prisma.$transaction(existingSpam.flatMap((ticket) => {
                    const cleanedTags = (0, ticketTags_1.removeTicketTag)(ticket.tags, ticketTags_1.SPAM_TAG);
                    const nextStatus = String(ticket.status || "").trim().toLowerCase() === "spam"
                        ? "New"
                        : ticket.status;
                    return [
                        prisma.tickets.update({
                            where: { id: ticket.id },
                            data: {
                                isSpam: "N",
                                tags: cleanedTags,
                                status: nextStatus,
                                updated_at: recoveredAt,
                            },
                        }),
                        prisma.ticket_comments.create({
                            data: {
                                ticket_id: ticket.id,
                                user_id: actorUserId,
                                comment_text: `Ticket recovered from Suspended Tickets (Spam) by <strong>${escapedActor}</strong>.`,
                                comment_type: "System",
                                is_internal: true,
                            },
                        }),
                    ];
                }));
                const validIds = existingSpam.map((t) => t.id);
                validIds.forEach((tid) => (0, realtime_1.emitTicketUpdated)(tid, "unspammed"));
                res.success(existingSpam.length === 1
                    ? `Ticket #${existingSpam[0].ticket_number} recovered successfully`
                    : `${existingSpam.length} ticket(s) recovered successfully`, { recovered_count: existingSpam.length, recovered_ids: validIds }, 200);
            }
            catch (error) {
                res.error(error.message, 500);
            }
        });
    },
    permanentlyDeleteSuspendedTickets(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c;
            try {
                yield Promise.all([
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const { id, ids } = req.body;
                const actorName = `${((_a = req === null || req === void 0 ? void 0 : req.user) === null || _a === void 0 ? void 0 : _a.first_name) || ""} ${((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.last_name) || ""}`.trim();
                const rawIds = id && !isNaN(Number(id))
                    ? [Number(id)]
                    : Array.isArray(ids)
                        ? ids.map((item) => Number(item))
                        : [];
                const numericIds = Array.from(new Set(rawIds.filter((n) => Number.isInteger(n) && n > 0)));
                if (numericIds.length === 0) {
                    res.error("Please provide a valid 'id' or 'ids[]' in the request body", 400);
                    return;
                }
                // Strictly scope permanent deletion here to active suspended (Spam) tickets
                const existingTickets = yield prisma.tickets.findMany({
                    where: {
                        id: { in: numericIds },
                        is_deleted: false,
                        OR: [{ isSpam: "Y" }, { tags: { contains: "Spam" } }],
                    },
                    select: {
                        id: true,
                        ticket_number: true,
                        subject: true,
                        status: true,
                        customer_name: true,
                        customer_email: true,
                        attachment_urls: true,
                        description: true,
                        ticket_attachments: { select: { file_path: true } },
                        ticket_comments: {
                            select: { attachment_urls: true, comment_text: true },
                        },
                    },
                });
                if (existingTickets.length === 0) {
                    res.error("No matching suspended (Spam) tickets found to permanently delete", 404);
                    return;
                }
                const validIds = existingTickets.map((t) => t.id);
                const filesToDelete = (0, blackbaze_1.collectTicketFilesFromRecords)(existingTickets);
                yield prisma.$transaction([
                    prisma.tickets.updateMany({
                        where: { merged_into_ticket_id: { in: validIds } },
                        data: { merged_into_ticket_id: null },
                    }),
                    prisma.ticket_allocations.deleteMany({
                        where: { ticket_id: { in: validIds } },
                    }),
                    prisma.ticket_merges.deleteMany({
                        where: {
                            OR: [
                                { parent_ticket_id: { in: validIds } },
                                { child_ticket_id: { in: validIds } },
                            ],
                        },
                    }),
                    prisma.ticket_reopens.deleteMany({
                        where: { ticket_id: { in: validIds } },
                    }),
                    prisma.notifications.deleteMany({
                        where: { ticket_id: { in: validIds } },
                    }),
                    prisma.tickets.deleteMany({
                        where: {
                            id: { in: validIds },
                            is_deleted: false,
                            OR: [{ isSpam: "Y" }, { tags: { contains: "Spam" } }],
                        },
                    }),
                ]);
                yield (0, blackbaze_1.deleteFilesFromBackblaze)(filesToDelete);
                existingTickets.forEach((t) => (0, realtime_1.emitTicketUpdated)(t.id, "permanently_deleted"));
                for (const t of existingTickets) {
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_deleted", {
                        ticketId: t.id,
                        ticketNumber: t.ticket_number,
                        subject: t.subject,
                        status: t.status,
                        customerName: t.customer_name,
                        customerEmail: t.customer_email,
                        performedByName: actorName || undefined,
                        performedByEmail: ((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.email) || undefined,
                        extraFields: [
                            { label: "Action", value: "Permanently Deleted from Suspended Tickets" },
                        ],
                        actionSummary: `Suspended ticket #${t.ticket_number} ("${t.subject}") was permanently deleted.`,
                    });
                }
                res.success(existingTickets.length === 1
                    ? `Suspended ticket #${existingTickets[0].ticket_number} permanently deleted`
                    : `${existingTickets.length} suspended ticket(s) permanently deleted`, { deleted_count: existingTickets.length, deleted_ids: validIds }, 200);
            }
            catch (error) {
                res.error(error.message, 500);
            }
        });
    },
    getDeletedTickets(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield Promise.all([
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const { page = "1", limit = "10", search = "", tags = "", isSpam = "", sort_by = "", sort_order = "", } = req.query;
                const page_num = Math.max(1, parseInt(page, 10) || 1);
                const limit_num = Math.max(1, parseInt(limit, 10) || 10);
                const searchTerm = String(search || "").toLowerCase().trim();
                const spamFilter = String(isSpam || "").trim().toUpperCase();
                const tagList = String(tags || "")
                    .split(",")
                    .map((t) => t.trim())
                    .filter((t) => t && t.toLowerCase() !== "all");
                const andClauses = [{ is_deleted: true }];
                if (spamFilter === "Y") {
                    andClauses.push({
                        OR: [{ isSpam: "Y" }, { tags: { contains: "Spam" } }],
                    });
                }
                else if (spamFilter === "N") {
                    andClauses.push({
                        AND: [
                            { isSpam: "N" },
                            { OR: [{ tags: null }, { NOT: { tags: { contains: "Spam" } } }] },
                        ],
                    });
                }
                if (searchTerm) {
                    andClauses.push({
                        OR: [
                            { subject: { contains: searchTerm } },
                            { ticket_number: { contains: searchTerm } },
                            { customer_name: { contains: searchTerm } },
                            { customer_email: { contains: searchTerm } },
                            { tags: { contains: searchTerm } },
                            {
                                customers: {
                                    OR: [
                                        { first_name: { contains: searchTerm } },
                                        { last_name: { contains: searchTerm } },
                                        { email: { contains: searchTerm } },
                                    ],
                                },
                            },
                            {
                                deleted_by_user: {
                                    OR: [
                                        { first_name: { contains: searchTerm } },
                                        { last_name: { contains: searchTerm } },
                                        { email: { contains: searchTerm } },
                                    ],
                                },
                            },
                        ],
                    });
                }
                if (tagList.length === 1) {
                    andClauses.push({ tags: { contains: tagList[0] } });
                }
                else if (tagList.length > 1) {
                    andClauses.push({
                        OR: tagList.map((tag) => ({ tags: { contains: tag } })),
                    });
                }
                const allowedSortFields = new Set([
                    "deleted_at",
                    "created_at",
                    "updated_at",
                    "ticket_number",
                    "subject",
                    "status",
                ]);
                const requestedSortBy = String(sort_by || "").trim();
                const requestedSortOrder = String(sort_order || "").trim().toLowerCase() === "asc" ? "asc" : "desc";
                const orderBy = allowedSortFields.has(requestedSortBy)
                    ? { [requestedSortBy]: requestedSortOrder }
                    : { deleted_at: "desc" };
                const { data, pagination } = yield (0, pagination_1.paginate)({
                    model: prisma.tickets,
                    filters: { AND: andClauses },
                    page: page_num,
                    limit: limit_num,
                    orderBy,
                    select: {
                        id: true,
                        ticket_number: true,
                        subject: true,
                        status: true,
                        source: true,
                        tags: true,
                        isSpam: true,
                        sla_status: true,
                        priority: true,
                        support_level_id: true,
                        customer_id: true,
                        customer_name: true,
                        customer_email: true,
                        assigned_agent_id: true,
                        created_at: true,
                        updated_at: true,
                        is_deleted: true,
                        deleted_at: true,
                        deleted_by: true,
                        sla_priority: { select: { id: true, priority: true } },
                        customers: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                            },
                        },
                        agents_user: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                            },
                        },
                        deleted_by_user: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                                username: true,
                            },
                        },
                        _count: {
                            select: {
                                ticket_comments: true,
                                ticket_attachments: true,
                            },
                        },
                    },
                });
                res.success("Deleted tickets fetched successfully", data, 200, pagination);
            }
            catch (error) {
                res.error(error.message, 500);
            }
        });
    },
    restoreTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d;
            try {
                yield (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)();
                const { id, ids } = req.body;
                const actorUserId = Number((_a = req === null || req === void 0 ? void 0 : req.user) === null || _a === void 0 ? void 0 : _a.id) || null;
                const actorName = `${((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.first_name) || ""} ${((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.last_name) || ""}`.trim() ||
                    ((_d = req === null || req === void 0 ? void 0 : req.user) === null || _d === void 0 ? void 0 : _d.email) ||
                    "Admin";
                const rawIds = id && !isNaN(Number(id))
                    ? [Number(id)]
                    : Array.isArray(ids)
                        ? ids.map((item) => Number(item))
                        : [];
                const numericIds = Array.from(new Set(rawIds.filter((n) => Number.isInteger(n) && n > 0)));
                if (numericIds.length === 0) {
                    res.error("Please provide a valid 'id' or 'ids[]' in the request body", 400);
                    return;
                }
                const existingDeleted = yield prisma.tickets.findMany({
                    where: { id: { in: numericIds }, is_deleted: true },
                    select: { id: true, ticket_number: true, subject: true },
                });
                if (existingDeleted.length === 0) {
                    res.error("No matching deleted tickets found to restore", 404);
                    return;
                }
                const validIds = existingDeleted.map((t) => t.id);
                const restoredAt = new Date();
                const escapedActor = actorName
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;");
                yield prisma.$transaction([
                    prisma.tickets.updateMany({
                        where: { id: { in: validIds }, is_deleted: true },
                        data: {
                            is_deleted: false,
                            deleted_at: null,
                            deleted_by: null,
                            updated_at: restoredAt,
                        },
                    }),
                    prisma.ticket_comments.createMany({
                        data: validIds.map((ticketId) => ({
                            ticket_id: ticketId,
                            user_id: actorUserId,
                            comment_text: `Ticket restored from Deleted Tickets by <strong>${escapedActor}</strong>.`,
                            comment_type: "System",
                            is_internal: true,
                        })),
                    }),
                ]);
                validIds.forEach((tid) => (0, realtime_1.emitTicketUpdated)(tid, "restored"));
                res.success(existingDeleted.length === 1
                    ? `Ticket #${existingDeleted[0].ticket_number} restored successfully`
                    : `${existingDeleted.length} ticket(s) restored successfully`, { restored_count: existingDeleted.length, restored_ids: validIds }, 200);
            }
            catch (error) {
                res.error(error.message, 500);
            }
        });
    },
    permanentlyDeleteTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c;
            try {
                yield (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)();
                const { id, ids } = req.body;
                const actorName = `${((_a = req === null || req === void 0 ? void 0 : req.user) === null || _a === void 0 ? void 0 : _a.first_name) || ""} ${((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.last_name) || ""}`.trim();
                const rawIds = id && !isNaN(Number(id))
                    ? [Number(id)]
                    : Array.isArray(ids)
                        ? ids.map((item) => Number(item))
                        : [];
                const numericIds = Array.from(new Set(rawIds.filter((n) => Number.isInteger(n) && n > 0)));
                if (numericIds.length === 0) {
                    res.error("Please provide a valid 'id' or 'ids[]' in the request body", 400);
                    return;
                }
                // Only allow permanently deleting tickets already in Deleted Tickets
                const existingTickets = yield prisma.tickets.findMany({
                    where: { id: { in: numericIds }, is_deleted: true },
                    select: {
                        id: true,
                        ticket_number: true,
                        subject: true,
                        status: true,
                        customer_name: true,
                        customer_email: true,
                        attachment_urls: true,
                        description: true,
                        ticket_attachments: { select: { file_path: true } },
                        ticket_comments: {
                            select: { attachment_urls: true, comment_text: true },
                        },
                    },
                });
                if (existingTickets.length === 0) {
                    res.error("No matching tickets found in Deleted Tickets. Move tickets to Deleted Tickets first.", 404);
                    return;
                }
                const validIds = existingTickets.map((t) => t.id);
                const filesToDelete = (0, blackbaze_1.collectTicketFilesFromRecords)(existingTickets);
                yield prisma.$transaction([
                    prisma.tickets.updateMany({
                        where: { merged_into_ticket_id: { in: validIds } },
                        data: { merged_into_ticket_id: null },
                    }),
                    prisma.ticket_allocations.deleteMany({
                        where: { ticket_id: { in: validIds } },
                    }),
                    prisma.ticket_merges.deleteMany({
                        where: {
                            OR: [
                                { parent_ticket_id: { in: validIds } },
                                { child_ticket_id: { in: validIds } },
                            ],
                        },
                    }),
                    prisma.ticket_reopens.deleteMany({
                        where: { ticket_id: { in: validIds } },
                    }),
                    prisma.notifications.deleteMany({
                        where: { ticket_id: { in: validIds } },
                    }),
                    prisma.tickets.deleteMany({
                        where: { id: { in: validIds }, is_deleted: true },
                    }),
                ]);
                yield (0, blackbaze_1.deleteFilesFromBackblaze)(filesToDelete);
                existingTickets.forEach((t) => (0, realtime_1.emitTicketUpdated)(t.id, "permanently_deleted"));
                for (const t of existingTickets) {
                    void groupNotification_service_1.default.notifyGroupByPurpose("ticket_deleted", {
                        ticketId: t.id,
                        ticketNumber: t.ticket_number,
                        subject: t.subject,
                        status: t.status,
                        customerName: t.customer_name,
                        customerEmail: t.customer_email,
                        performedByName: actorName || undefined,
                        performedByEmail: ((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.email) || undefined,
                        extraFields: [{ label: "Action", value: "Permanently Deleted" }],
                        actionSummary: `Ticket #${t.ticket_number} ("${t.subject}") was permanently deleted from Deleted Tickets.`,
                    });
                }
                res.success(existingTickets.length === 1
                    ? `Ticket #${existingTickets[0].ticket_number} permanently deleted`
                    : `${existingTickets.length} ticket(s) permanently deleted`, { deleted_count: existingTickets.length, deleted_ids: validIds }, 200);
            }
            catch (error) {
                res.error(error.message, 500);
            }
        });
    },
    getAllTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield Promise.all([
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const { page = "1", limit = "10", search = "", status = "", reopen_count = "", priority = "", sla_status = "", assigned_agent_id = "", assigned_to = "", customer_id = "", support_level_id = "", tags = "", isSpam = "", end_date = "", start_date = "", sort_by = "", sort_order = "", } = req.query;
                const page_num = Math.max(1, parseInt(page, 10) || 1);
                const limit_num = Math.max(1, parseInt(limit, 10) || 10);
                const searchTerm = search.toLowerCase().trim();
                const statusList = String(status || "")
                    .split(",")
                    .map((s) => s.trim())
                    .filter((s) => s && s.toLowerCase() !== "all");
                const priorityList = String(priority || "")
                    .split(",")
                    .map((p) => p.trim())
                    .filter((p) => p && p.toLowerCase() !== "all");
                const slaStatusList = String(sla_status || "")
                    .split(",")
                    .map((s) => s.trim())
                    .filter((s) => s && s.toLowerCase() !== "all");
                const spamFilter = String(isSpam || "").trim().toUpperCase();
                const tagList = String(tags || "")
                    .split(",")
                    .map((t) => t.trim())
                    .filter((t) => t && t.toLowerCase() !== "all");
                const assignedToMode = String(assigned_to || "").trim().toLowerCase();
                // Build filters object using AND clauses so search & date filters never overwrite each other
                const andClauses = [{ is_deleted: false }];
                // Add search filters using OR condition
                if (searchTerm) {
                    const numericSearchMatch = searchTerm.match(/^(?:zen-?|zd-?)?(\d+)$/i);
                    const numericSearchId = numericSearchMatch
                        ? Number(numericSearchMatch[1])
                        : NaN;
                    const validZendeskSearchId = Number.isSafeInteger(numericSearchId) &&
                        numericSearchId > 0 &&
                        numericSearchId <= 2147483647
                        ? numericSearchId
                        : null;
                    andClauses.push({
                        OR: [
                            {
                                subject: {
                                    contains: searchTerm,
                                },
                            },
                            {
                                customer_name: {
                                    contains: searchTerm,
                                },
                            },
                            {
                                customer_email: {
                                    contains: searchTerm,
                                },
                            },
                            {
                                ticket_number: {
                                    contains: searchTerm,
                                },
                            },
                            {
                                tags: {
                                    contains: searchTerm,
                                },
                            },
                            ...(validZendeskSearchId !== null
                                ? [{ zendesk_ticket_id: validZendeskSearchId }]
                                : []),
                            {
                                sla_priority: {
                                    priority: {
                                        contains: searchTerm,
                                    },
                                },
                            },
                            {
                                agents_user: {
                                    OR: [
                                        {
                                            first_name: {
                                                contains: searchTerm,
                                            },
                                        },
                                        {
                                            last_name: {
                                                contains: searchTerm,
                                            },
                                        },
                                    ],
                                },
                            },
                            {
                                customers: {
                                    OR: [
                                        {
                                            first_name: {
                                                contains: searchTerm,
                                            },
                                        },
                                        {
                                            last_name: {
                                                contains: searchTerm,
                                            },
                                        },
                                        {
                                            email: {
                                                contains: searchTerm,
                                            },
                                        },
                                    ],
                                },
                            },
                        ],
                    });
                }
                // Add status filter (supports single value or comma-separated multi-select)
                if (statusList.length > 0) {
                    const statusOrClauses = [];
                    const regularStatuses = [];
                    for (const item of statusList) {
                        if (item === "SLA Breached") {
                            statusOrClauses.push({ sla_status: { equals: "Breached" } });
                        }
                        else if (item === "Un Assigned") {
                            statusOrClauses.push({ assigned_agent_id: null });
                        }
                        else if (item === "ReOpen" || item === "ReOpened") {
                            statusOrClauses.push({
                                OR: [
                                    { status: { equals: "ReOpen" } },
                                    { reopen_count: { not: null, gt: 0 } },
                                ],
                            });
                        }
                        else if (item.toLowerCase() === "spam") {
                            statusOrClauses.push({
                                OR: [
                                    { isSpam: "Y" },
                                    { tags: { contains: "Spam" } },
                                ],
                            });
                        }
                        else {
                            regularStatuses.push(item);
                        }
                    }
                    if (regularStatuses.length === 1) {
                        statusOrClauses.push({ status: { equals: regularStatuses[0] } });
                    }
                    else if (regularStatuses.length > 1) {
                        statusOrClauses.push({ status: { in: regularStatuses } });
                    }
                    if (statusOrClauses.length === 1) {
                        andClauses.push(statusOrClauses[0]);
                    }
                    else if (statusOrClauses.length > 1) {
                        andClauses.push({ OR: statusOrClauses });
                    }
                }
                if (reopen_count) {
                    andClauses.push({
                        reopen_count: {
                            not: null,
                            gt: 0,
                        },
                    });
                }
                if (support_level_id) {
                    const levelList = String(support_level_id)
                        .split(",")
                        .map((v) => v.trim().toUpperCase())
                        .filter(Boolean);
                    if (levelList.length > 0) {
                        const levelOrClauses = [];
                        const regularLevels = levelList.filter((l) => l !== "OTHER");
                        if (levelList.includes("OTHER")) {
                            levelOrClauses.push({ support_level_id: null }, { support_level_id: "" }, { support_level_id: "OT" });
                        }
                        if (regularLevels.length === 1) {
                            levelOrClauses.push({
                                support_level_id: { equals: regularLevels[0] },
                            });
                        }
                        else if (regularLevels.length > 1) {
                            levelOrClauses.push({ support_level_id: { in: regularLevels } });
                        }
                        if (levelOrClauses.length === 1) {
                            andClauses.push(levelOrClauses[0]);
                        }
                        else if (levelOrClauses.length > 1) {
                            andClauses.push({ OR: levelOrClauses });
                        }
                    }
                }
                if (assignedToMode === "unassigned") {
                    andClauses.push({ assigned_agent_id: null });
                }
                else if (assignedToMode === "assigned") {
                    andClauses.push({ assigned_agent_id: { not: null } });
                }
                if (assigned_agent_id) {
                    const parsedAgentId = Number(assigned_agent_id);
                    if (!Number.isNaN(parsedAgentId) && parsedAgentId > 0) {
                        andClauses.push({
                            assigned_agent_id: {
                                equals: parsedAgentId,
                            },
                        });
                    }
                }
                if (customer_id) {
                    const custIdNum = Number(customer_id);
                    const targetCustomer = yield prisma.customers.findUnique({
                        where: { id: custIdNum },
                        select: { email: true },
                    });
                    if (targetCustomer === null || targetCustomer === void 0 ? void 0 : targetCustomer.email) {
                        andClauses.push({
                            OR: [
                                { customer_id: { equals: custIdNum } },
                                { customer_email: { equals: targetCustomer.email } },
                            ],
                        });
                    }
                    else {
                        andClauses.push({
                            customer_id: {
                                equals: custIdNum,
                            },
                        });
                    }
                }
                if (priorityList.length === 1) {
                    andClauses.push({
                        sla_priority: {
                            priority: {
                                equals: priorityList[0],
                            },
                        },
                    });
                }
                else if (priorityList.length > 1) {
                    andClauses.push({
                        sla_priority: {
                            priority: {
                                in: priorityList,
                            },
                        },
                    });
                }
                if (slaStatusList.length === 1) {
                    andClauses.push({
                        sla_status: {
                            equals: slaStatusList[0],
                        },
                    });
                }
                else if (slaStatusList.length > 1) {
                    andClauses.push({
                        sla_status: {
                            in: slaStatusList,
                        },
                    });
                }
                if (tagList.length === 1) {
                    andClauses.push({
                        tags: {
                            contains: tagList[0],
                        },
                    });
                }
                else if (tagList.length > 1) {
                    andClauses.push({
                        OR: tagList.map((tag) => ({
                            tags: {
                                contains: tag,
                            },
                        })),
                    });
                }
                if (spamFilter === "Y") {
                    andClauses.push({
                        OR: [{ isSpam: "Y" }, { tags: { contains: "Spam" } }],
                    });
                }
                else if (spamFilter === "N") {
                    andClauses.push({
                        AND: [
                            { isSpam: "N" },
                            { OR: [{ tags: null }, { NOT: { tags: { contains: "Spam" } } }] },
                        ],
                    });
                }
                // ===== DATE RANGE FILTER =====
                if (start_date || end_date) {
                    const dateRange = {};
                    if (start_date) {
                        dateRange.gte = new Date(start_date);
                    }
                    if (end_date) {
                        dateRange.lte = new Date(end_date);
                    }
                    andClauses.push({
                        OR: [{ created_at: dateRange }, { updated_at: dateRange }],
                    });
                }
                const filters = andClauses.length > 0 ? { AND: andClauses } : {};
                const allowedSortFields = new Set([
                    "status",
                    "ticket_number",
                    "subject",
                    "sla_status",
                    "created_at",
                    "updated_at",
                ]);
                const requestedSortBy = String(sort_by || "").trim();
                const requestedSortOrder = String(sort_order || "").trim().toLowerCase() === "asc" ? "asc" : "desc";
                const orderBy = allowedSortFields.has(requestedSortBy)
                    ? { [requestedSortBy]: requestedSortOrder }
                    : { created_at: "desc" };
                const { data, pagination } = yield (0, pagination_1.paginate)({
                    model: prisma.tickets,
                    filters,
                    page: page_num,
                    limit: limit_num,
                    orderBy,
                    select: {
                        id: true,
                        ticket_number: true,
                        zendesk_ticket_id: true,
                        customer_id: true,
                        customer_name: true,
                        customer_email: true,
                        assigned_agent_id: true,
                        category_id: true,
                        subject: true,
                        email_body_text: true, // Explicitly excluded
                        priority: true,
                        status: true,
                        source: true,
                        sla_deadline: true,
                        sla_status: true,
                        first_response_at: true,
                        resolved_at: true,
                        closed_at: true,
                        assigned_by: true,
                        is_merged: true,
                        reopen_count: true,
                        time_spent_minutes: true,
                        last_reopened_at: true,
                        customer_satisfaction_rating: true,
                        customer_feedback: true,
                        tags: true,
                        isSpam: true,
                        email_thread_id: true,
                        original_email_message_id: true,
                        merged_into_ticket_id: true,
                        attachment_urls: true,
                        start_timer_at: true,
                        created_at: true,
                        updated_at: true,
                        support_level_id: true,
                        // Relations with nested select
                        users: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                username: true,
                                avatar: true,
                                email: true,
                            },
                        },
                        tickets: true, // parent_ticket
                        other_tickets: true, // child_tickets
                        categories: true,
                        ticket_sla_history: true,
                        customers: {
                            select: {
                                id: true,
                                company_id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                                phone: true,
                                companies: {
                                    select: {
                                        id: true,
                                        company_name: true,
                                    },
                                },
                            },
                        },
                        agents_user: {
                            select: {
                                id: true,
                                avatar: true,
                                first_name: true,
                                last_name: true,
                                username: true,
                                email: true,
                            },
                        },
                        sla_priority: {
                            select: {
                                id: true,
                                priority: true,
                                response_time_hours: true,
                                resolution_time_hours: true,
                            },
                        },
                        // ticket_attachments: {
                        //   select: {
                        //     id: true,
                        //     ticket_id: true,
                        //     response_id: true,
                        //     file_name: true,
                        //     original_file_name: true,
                        //     file_path: true,
                        //     file_size: true,
                        //     content_type: true,
                        //     file_hash: true,
                        //     uploaded_by: true,
                        //     uploaded_by_type: true,
                        //     is_public: true,
                        //     virus_scanned: true,
                        //     scan_result: true,
                        //     created_at: true,
                        //     users: {
                        //       select: {
                        //         id: true,
                        //         first_name: true,
                        //         last_name: true,
                        //         email: true,
                        //       },
                        //     },
                        //   },
                        // },
                        ticket_comments: {
                            where: {
                                comment_type: {
                                    notIn: ["System"], // EXCLUDE these types
                                },
                            },
                            orderBy: {
                                created_at: "desc", // latest comment first
                            },
                            take: 1, // only latest comment
                            select: {
                                id: true,
                                ticket_id: true,
                                user_id: true,
                                customer_id: true,
                                is_internal: true,
                                email_body_text: true,
                                comment_text: true,
                                comment_type: true,
                                created_at: true,
                                ticket_comment_users: {
                                    select: {
                                        id: true,
                                        first_name: true,
                                        last_name: true,
                                        email: true,
                                    },
                                },
                                ticket_comment_customers: {
                                    select: {
                                        id: true,
                                        first_name: true,
                                        last_name: true,
                                        email: true,
                                    },
                                },
                            },
                        },
                        // cc_of_ticket: {
                        //   select: {
                        //     user_of_ticket_cc: {
                        //       select: {
                        //         id: true,
                        //         first_name: true,
                        //         last_name: true,
                        //         email: true,
                        //         phone: true,
                        //         avatar: true,
                        //       },
                        //     },
                        //   },
                        // },
                    },
                });
                const enrichedData = yield enrichTicketsWithReplyStatus(data);
                res.success("Tickets fetched successfully", enrichedData, 
                // data.map((ticket: any) => serializeTicket(ticket, true)),
                200, pagination);
            }
            catch (error) {
                console.log("Error : ", error);
                res.error(error.message);
            }
        });
    },
    getAllTicketForCutomer(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield Promise.all([
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const { page = "1", limit = "10", search = "", status = "", reopen_count = "", priority = "", assigned_agent_id = "", customer_id = "", support_level_id = "", end_date = "", start_date = "", } = req.query;
                const page_num = parseInt(page, 10);
                const limit_num = parseInt(limit, 10);
                const searchTerm = search.toLowerCase().trim();
                const statusFilter = status.trim();
                const priorityFilter = priority.trim();
                // Build filters object
                const filters = { is_deleted: false };
                // Add search filters using OR condition
                if (searchTerm) {
                    filters.OR = [
                        {
                            subject: {
                                contains: searchTerm,
                                // mode: "insensitive",
                            },
                        },
                        {
                            customer_name: {
                                contains: searchTerm,
                                // mode: "insensitive",
                            },
                        },
                        {
                            customer_email: {
                                contains: searchTerm,
                                // mode: "insensitive",
                            },
                        },
                        {
                            ticket_number: {
                                contains: searchTerm,
                                // mode: "insensitive",
                            },
                        },
                        {
                            sla_priority: {
                                priority: {
                                    contains: searchTerm,
                                    // mode: "insensitive",
                                },
                            },
                        },
                        {
                            agents_user: {
                                OR: [
                                    {
                                        first_name: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                    {
                                        last_name: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                ],
                            },
                        },
                        {
                            customers: {
                                OR: [
                                    {
                                        first_name: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                    {
                                        last_name: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                    {
                                        email: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                ],
                            },
                        },
                    ];
                }
                // Add status filter
                if (statusFilter &&
                    statusFilter !== "all" &&
                    statusFilter !== "Un Assigned" &&
                    statusFilter !== "SLA Breached") {
                    filters.status = {
                        equals: statusFilter,
                        // mode: "insensitive",
                    };
                }
                if (reopen_count) {
                    filters.reopen_count = {
                        not: null,
                        gt: 0,
                    };
                }
                if (support_level_id) {
                    const levelVal = String(support_level_id).trim().toUpperCase();
                    if (levelVal === "OTHER") {
                        filters.AND = [
                            ...(filters.AND || []),
                            {
                                OR: [
                                    { support_level_id: null },
                                    { support_level_id: "" },
                                    { support_level_id: "OT" },
                                ],
                            },
                        ];
                    }
                    else {
                        filters.support_level_id = { equals: levelVal };
                    }
                }
                if (statusFilter === "SLA Breached") {
                    filters.sla_status = {
                        equals: "Breached",
                    };
                }
                if (statusFilter === "Un Assigned") {
                    filters.assigned_agent_id = null;
                }
                if (assigned_agent_id) {
                    const parsedAgentId = Number(assigned_agent_id);
                    if (!Number.isNaN(parsedAgentId) && parsedAgentId > 0) {
                        filters.assigned_agent_id = {
                            equals: parsedAgentId,
                        };
                    }
                }
                if (customer_id) {
                    const custIdNum = Number(customer_id);
                    const targetCustomer = yield prisma.customers.findUnique({
                        where: { id: custIdNum },
                        select: { email: true },
                    });
                    if (targetCustomer === null || targetCustomer === void 0 ? void 0 : targetCustomer.email) {
                        filters.AND = [
                            ...(Array.isArray(filters.AND) ? filters.AND : []),
                            {
                                OR: [
                                    { customer_id: { equals: custIdNum } },
                                    { customer_email: { equals: targetCustomer.email } },
                                ],
                            },
                        ];
                    }
                    else {
                        filters.customer_id = {
                            equals: custIdNum,
                        };
                    }
                }
                if (priorityFilter) {
                    filters.sla_priority = {
                        priority: {
                            equals: priorityFilter,
                            // mode: "insensitive",
                        },
                    };
                }
                if (start_date || end_date) {
                    const dateRange = {};
                    if (start_date) {
                        dateRange.gte = new Date(start_date);
                    }
                    if (end_date) {
                        dateRange.lte = new Date(end_date);
                    }
                    filters.OR = [{ created_at: dateRange }, { updated_at: dateRange }];
                }
                const { data, pagination } = yield (0, pagination_1.paginate)({
                    model: prisma.tickets,
                    filters,
                    page: page_num,
                    limit: limit_num,
                    orderBy: { created_at: "desc" },
                    select: {
                        id: true,
                        ticket_number: true,
                        zendesk_ticket_id: true,
                        customer_id: true,
                        customer_name: true,
                        customer_email: true,
                        assigned_agent_id: true,
                        category_id: true,
                        subject: true,
                        // email_body_text: true, // Explicitly excluded
                        priority: true,
                        status: true,
                        source: true,
                        sla_deadline: true,
                        sla_status: true,
                        first_response_at: true,
                        resolved_at: true,
                        closed_at: true,
                        assigned_by: true,
                        is_merged: true,
                        reopen_count: true,
                        time_spent_minutes: true,
                        last_reopened_at: true,
                        customer_satisfaction_rating: true,
                        customer_feedback: true,
                        tags: true,
                        isSpam: true,
                        // email_thread_id: true,
                        // original_email_message_id: true,
                        merged_into_ticket_id: true,
                        attachment_urls: true,
                        start_timer_at: true,
                        created_at: true,
                        updated_at: true,
                        support_level_id: true,
                        // Relations with nested select
                        users: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                username: true,
                                avatar: true,
                                email: true,
                            },
                        },
                        // tickets: true, // parent_ticket
                        // other_tickets: true, // child_tickets
                        categories: true,
                        ticket_sla_history: true,
                        customers: {
                            select: {
                                id: true,
                                company_id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                                phone: true,
                                companies: {
                                    select: {
                                        id: true,
                                        company_name: true,
                                    },
                                },
                            },
                        },
                        agents_user: {
                            select: {
                                id: true,
                                avatar: true,
                                first_name: true,
                                last_name: true,
                                username: true,
                                email: true,
                            },
                        },
                        sla_priority: {
                            select: {
                                id: true,
                                priority: true,
                                response_time_hours: true,
                                resolution_time_hours: true,
                            },
                        },
                        // ticket_attachments: {
                        //   select: {
                        //     id: true,
                        //     ticket_id: true,
                        //     response_id: true,
                        //     file_name: true,
                        //     original_file_name: true,
                        //     file_path: true,
                        //     file_size: true,
                        //     content_type: true,
                        //     file_hash: true,
                        //     uploaded_by: true,
                        //     uploaded_by_type: true,
                        //     is_public: true,
                        //     virus_scanned: true,
                        //     scan_result: true,
                        //     created_at: true,
                        //     users: {
                        //       select: {
                        //         id: true,
                        //         first_name: true,
                        //         last_name: true,
                        //         email: true,
                        //       },
                        //     },
                        //   },
                        // },
                        // ticket_comments: {
                        //   where: {
                        //     comment_type: {
                        //       notIn: ["System"], // EXCLUDE these types
                        //     },
                        //   },
                        //   orderBy: {
                        //     created_at: "desc", // latest comment first
                        //   },
                        //   take: 1, // only latest comment
                        //   select: {
                        //     id: true,
                        //     ticket_id: true,
                        //     // user_id: true,
                        //     // customer_id: true,
                        //     email_body_text: true,
                        //     comment_text: true,
                        //     comment_type: true,
                        //     created_at: true,
                        //     ticket_comment_users: {
                        //       select: {
                        //         id: true,
                        //         first_name: true,
                        //         last_name: true,
                        //         email: true,
                        //       },
                        //     },
                        //   },
                        // },
                        // cc_of_ticket: {
                        //   select: {
                        //     user_of_ticket_cc: {
                        //       select: {
                        //         id: true,
                        //         first_name: true,
                        //         last_name: true,
                        //         email: true,
                        //         phone: true,
                        //         avatar: true,
                        //       },
                        //     },
                        //   },
                        // },
                    },
                });
                const enrichedData = yield enrichTicketsWithReplyStatus(data);
                res.success("Tickets fetched successfully", enrichedData, 
                // data.map((ticket: any) => serializeTicket(ticket, true)),
                200, pagination);
            }
            catch (error) {
                console.log("Error : ", error);
                res.error(error.message);
            }
        });
    },
    getListTicket(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield Promise.all([
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const { page = "1", limit = "10", search = "", status = "", priority = "", assigned_agent_id = "", } = req.query;
                const page_num = parseInt(page, 10);
                const limit_num = parseInt(limit, 10);
                const searchTerm = search.toLowerCase().trim();
                const statusFilter = status.trim();
                const priorityFilter = priority.trim();
                // Build filters object
                const filters = { is_deleted: false };
                // Add search filters using OR condition
                if (searchTerm) {
                    filters.OR = [
                        {
                            subject: {
                                contains: searchTerm,
                                // mode: "insensitive",
                            },
                        },
                        {
                            customer_name: {
                                contains: searchTerm,
                                // mode: "insensitive",
                            },
                        },
                        {
                            customer_email: {
                                contains: searchTerm,
                                // mode: "insensitive",
                            },
                        },
                        {
                            ticket_number: {
                                contains: searchTerm,
                                // mode: "insensitive",
                            },
                        },
                        {
                            sla_priority: {
                                priority: {
                                    contains: searchTerm,
                                    // mode: "insensitive",
                                },
                            },
                        },
                        {
                            agents_user: {
                                OR: [
                                    {
                                        first_name: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                    {
                                        last_name: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                ],
                            },
                        },
                        {
                            customers: {
                                OR: [
                                    {
                                        first_name: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                    {
                                        last_name: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                    {
                                        email: {
                                            contains: searchTerm,
                                            // mode: "insensitive",
                                        },
                                    },
                                ],
                            },
                        },
                    ];
                }
                // Add status filter
                if (statusFilter &&
                    statusFilter !== "all" &&
                    statusFilter !== "SLA Breached") {
                    filters.status = {
                        equals: statusFilter,
                        // mode: "insensitive",
                    };
                }
                if (statusFilter === "SLA Breached") {
                    filters.sla_status = {
                        equals: "Breached",
                    };
                }
                if (assigned_agent_id) {
                    const parsedAgentId = Number(assigned_agent_id);
                    if (!Number.isNaN(parsedAgentId) && parsedAgentId > 0) {
                        filters.assigned_agent_id = {
                            equals: parsedAgentId,
                        };
                    }
                }
                if (priorityFilter) {
                    filters.sla_priority = {
                        priority: {
                            equals: priorityFilter,
                            // mode: "insensitive",
                        },
                    };
                }
                const { data, pagination } = yield (0, pagination_1.paginate)({
                    model: prisma.tickets,
                    filters,
                    page: page_num,
                    limit: limit_num,
                    orderBy: { created_at: "desc" },
                    select: {
                        id: true,
                        ticket_number: true,
                        zendesk_ticket_id: true,
                        customer_id: true,
                        customer_name: true,
                        customer_email: true,
                        assigned_agent_id: true,
                        category_id: true,
                        subject: true,
                        // description: false, // Explicitly excluded
                        priority: true,
                        status: true,
                        source: true,
                        sla_deadline: true,
                        sla_status: true,
                        first_response_at: true,
                        resolved_at: true,
                        closed_at: true,
                        assigned_by: true,
                        is_merged: true,
                        reopen_count: true,
                        time_spent_minutes: true,
                        last_reopened_at: true,
                        customer_satisfaction_rating: true,
                        customer_feedback: true,
                        tags: true,
                        isSpam: true,
                        email_thread_id: true,
                        original_email_message_id: true,
                        merged_into_ticket_id: true,
                        attachment_urls: true,
                        start_timer_at: true,
                        created_at: true,
                        updated_at: true,
                        // Relations with nested select
                        users: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                username: true,
                                avatar: true,
                                email: true,
                            },
                        },
                        // tickets: true, // parent_ticket
                        // other_tickets: true, // child_tickets
                        categories: true,
                        // ticket_sla_history: true,
                        customers: {
                            select: {
                                id: true,
                                company_id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                                phone: true,
                                companies: {
                                    select: {
                                        id: true,
                                        company_name: true,
                                    },
                                },
                            },
                        },
                        agents_user: {
                            select: {
                                id: true,
                                avatar: true,
                                first_name: true,
                                last_name: true,
                                username: true,
                                email: true,
                            },
                        },
                        sla_priority: {
                            select: {
                                id: true,
                                priority: true,
                                response_time_hours: true,
                                resolution_time_hours: true,
                            },
                        },
                        // ticket_attachments: {
                        //   select: {
                        //     id: true,
                        //     ticket_id: true,
                        //     response_id: true,
                        //     file_name: true,
                        //     original_file_name: true,
                        //     file_path: true,
                        //     file_size: true,
                        //     content_type: true,
                        //     file_hash: true,
                        //     uploaded_by: true,
                        //     uploaded_by_type: true,
                        //     is_public: true,
                        //     virus_scanned: true,
                        //     scan_result: true,
                        //     created_at: true,
                        //     users: {
                        //       select: {
                        //         id: true,
                        //         first_name: true,
                        //         last_name: true,
                        //         email: true,
                        //       },
                        //     },
                        //   },
                        // },
                        // ticket_comments: true,
                        // cc_of_ticket: {
                        //   select: {
                        //     user_of_ticket_cc: {
                        //       select: {
                        //         id: true,
                        //         first_name: true,
                        //         last_name: true,
                        //         email: true,
                        //         phone: true,
                        //         avatar: true,
                        //       },
                        //     },
                        //   },
                        // },
                    },
                });
                const enrichedData = yield enrichTicketsWithReplyStatus(data);
                res.success("Tickets fetched successfully", enrichedData, 
                // data.map((ticket: any) => serializeTicket(ticket, true)),
                200, pagination);
            }
            catch (error) {
                console.log("Error : ", error);
                res.error(error.message);
            }
        });
    },
    // Create a new comment
    createComment(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const { ticket_id, comment_text, comment_type, is_internal = true, mentioned_users, include_signature, target_status, } = req.body;
                // const user_id = null;
                const user_id = (_a = req === null || req === void 0 ? void 0 : req.user) === null || _a === void 0 ? void 0 : _a.id; // Assuming you have user auth middleware
                let new_comment_text = comment_text;
                // let imageUrl = null;
                // if (req.file) {
                //   const fileName = `ticket-${ticket_id}-comment/${Date.now()}_${
                //     req.file.originalname
                //   }`;
                //   imageUrl = await uploadFile(
                //     req.file.buffer,
                //     fileName,
                //     req.file.mimetype
                //   );
                // let imageUrls: string[] = [];
                // if (req.files && Array.isArray(req.files)) {
                //   for (const file of req.files) {
                //     const fileName = `ticket-${ticket_id}-comment/${Date.now()}_${
                //       file.originalname
                //     }`;
                //     const imageUrl = await uploadFile(
                //       file.buffer,
                //       fileName,
                //       file.mimetype
                //     );
                //     imageUrls.push(imageUrl);
                //   }
                // }
                console.log("Getting File s : ", req.files, req.file);
                // Validate ticket exists
                const ticket = yield prisma.tickets.findUnique({
                    where: { id: Number(ticket_id) },
                    select: {
                        email_thread_id: true,
                        ticket_comments: true,
                        assigned_agent_id: true,
                        first_response_at: true,
                        ticket_sla_history: true,
                        subject: true,
                        ticket_number: true,
                        id: true,
                        users: {
                            select: {
                                id: true,
                                first_name: true,
                                last_name: true,
                                email: true,
                            },
                        },
                        original_email_message_id: true,
                        status: true,
                        priority: true,
                        description: true,
                        created_at: true,
                        source: true,
                        is_deleted: true,
                        agents_user: true,
                        customer_email: true,
                        customers: {
                            select: {
                                id: true,
                                email: true,
                                first_name: true,
                                last_name: true,
                            },
                        },
                        cc_of_ticket: {
                            include: {
                                user_of_ticket_cc: true,
                            },
                        },
                    },
                });
                if (!ticket) {
                    res.error("Ticket not found", 404);
                    return;
                }
                if (ticket.is_deleted) {
                    res.error("This ticket is in Deleted Tickets. Restore it before adding comments.", 400);
                    return;
                }
                const ticketStorageRef = ticket.ticket_number || `id-${ticket.id}`;
                const imageUrls = yield Promise.all((req.files || []).map((file, idx) => {
                    const fileName = (0, blackbaze_1.buildBackblazeFilePath)("ticket-comment-attachment", ticketStorageRef, file.originalname, `${Date.now()}_${idx}`);
                    return (0, blackbaze_1.uploadFile)(file.buffer, fileName, file.mimetype);
                }));
                console.log("Image Urls : ", imageUrls);
                if (typeof comment_text === "string" && comment_text.includes("data:image")) {
                    const result = yield (0, emailImageExtractor_1.replaceBase64ImagesWithUrls)(comment_text, ticketStorageRef, (0, blackbaze_1.buildBackblazeFolder)("ticket-comment-inline-image", ticketStorageRef));
                    new_comment_text = result.html;
                }
                let additionalEmails = [];
                const new_is_internal = is_internal === true ||
                    String(is_internal).toLowerCase() === "true";
                const shouldIncludeSignature = include_signature === undefined
                    ? true
                    : include_signature === true ||
                        String(include_signature).toLowerCase() === "true";
                const resolvedCommentType = typeof comment_type === "string" && comment_type.trim()
                    ? comment_type.trim()
                    : new_is_internal
                        ? "internal"
                        : "public";
                let validatedMentionedUsers = [];
                let mentionedUser = [];
                if (Array.isArray(mentioned_users)) {
                    mentionedUser = mentioned_users;
                }
                else if (typeof mentioned_users === "string" && mentioned_users.trim()) {
                    try {
                        const parsedMentions = JSON.parse(mentioned_users);
                        if (Array.isArray(parsedMentions)) {
                            mentionedUser = parsedMentions;
                        }
                    }
                    catch (_b) {
                        mentionedUser = [];
                    }
                }
                if ((mentionedUser === null || mentionedUser === void 0 ? void 0 : mentionedUser.length) > 0) {
                    try {
                        const userIds = mentionedUser === null || mentionedUser === void 0 ? void 0 : mentionedUser.map((userId) => Number(userId)).filter(Boolean);
                        if (userIds.length > 0) {
                            const existingUsers = yield prisma.users.findMany({
                                where: {
                                    id: { in: userIds },
                                },
                                select: { id: true, email: true },
                            });
                            additionalEmails = existingUsers === null || existingUsers === void 0 ? void 0 : existingUsers.map((user) => user.email);
                            validatedMentionedUsers = existingUsers.map((user) => user.id);
                            if (validatedMentionedUsers.length !== userIds.length) {
                                console.warn("⚠️ Some mentioned users were not found");
                            }
                        }
                    }
                    catch (mentionError) {
                        console.error("❌ Error validating mentioned users:", mentionError);
                        // Continue without failing the entire request
                    }
                }
                // const attachment_urls = imageUrl ? JSON.stringify([imageUrl]) : null;
                const attachment_urls = imageUrls.length > 0 ? JSON.stringify(imageUrls) : null;
                const rawTargetStatus = typeof target_status === "string" ? target_status.trim() : "";
                const isCurrentTicketNew = String(ticket.status || "").trim().toLowerCase() === "new";
                const hasExplicitOtherStatus = Boolean(rawTargetStatus) &&
                    rawTargetStatus.toLowerCase() !== "new" &&
                    rawTargetStatus.toLowerCase() !== "open";
                const shouldAutoOpenFromNew = isCurrentTicketNew && !hasExplicitOtherStatus;
                const actorUserId = user_id ? Number(user_id) : undefined;
                // Create comment (and atomically move New -> Open unless another status was chosen)
                const [comment, autoOpened, systemComment] = yield prisma.$transaction((tx) => __awaiter(this, void 0, void 0, function* () {
                    const createdComment = yield tx.ticket_comments.create({
                        data: {
                            ticket_id: Number(ticket_id),
                            user_id: actorUserId,
                            comment_text: new_comment_text,
                            comment_type: resolvedCommentType,
                            is_internal: new_is_internal,
                            mentioned_users: validatedMentionedUsers.length > 0
                                ? JSON.stringify(validatedMentionedUsers)
                                : null,
                            attachment_urls,
                        },
                        include: {
                            ticket_comment_users: {
                                select: {
                                    id: true,
                                    first_name: true,
                                    last_name: true,
                                    email: true,
                                    avatar: true,
                                },
                            },
                        },
                    });
                    let transitionedToOpen = false;
                    let createdSystemComment = null;
                    if (shouldAutoOpenFromNew) {
                        const updated = yield tx.tickets.updateMany({
                            where: { id: ticket.id, status: ticket.status },
                            data: {
                                status: "Open",
                                updated_at: new Date(),
                            },
                        });
                        if (updated.count > 0) {
                            transitionedToOpen = true;
                            createdSystemComment = yield tx.ticket_comments.create({
                                data: {
                                    ticket_id: ticket.id,
                                    user_id: actorUserId,
                                    comment_text: `Ticket status changed from "${ticket.status}" to "Open".`,
                                    comment_type: "System",
                                    is_internal: true,
                                },
                                include: {
                                    ticket_comment_users: {
                                        select: {
                                            id: true,
                                            first_name: true,
                                            last_name: true,
                                            email: true,
                                            avatar: true,
                                        },
                                    },
                                },
                            });
                        }
                    }
                    return [
                        createdComment,
                        transitionedToOpen,
                        createdSystemComment,
                    ];
                }));
                const effectiveTicket = autoOpened
                    ? Object.assign(Object.assign({}, ticket), { status: "Open" }) : ticket;
                res.success("Comment created successfully", autoOpened
                    ? Object.assign(Object.assign(Object.assign({}, comment), { ticket_status: "Open" }), (systemComment ? { system_comment: systemComment } : {})) : comment, 201);
                (0, realtime_1.emitTicketUpdated)(effectiveTicket, autoOpened ? "status_updated" : "comment_created");
                // ───────────────── BACKGROUND TASKS ─────────────────
                setImmediate(() => __awaiter(this, void 0, void 0, function* () {
                    var _a, _b, _c, _d, _e, _f, _g;
                    try {
                        // 📧 Email (async)
                        sendEmailComment_1.default.sendCommentEmailToCustomer(serializeTicket(effectiveTicket), Object.assign(Object.assign({}, comment), { imageUrls, mailInternal: new_is_internal, senderUserId: user_id ? Number(user_id) : (_a = req === null || req === void 0 ? void 0 : req.user) === null || _a === void 0 ? void 0 : _a.id, includeSignature: shouldIncludeSignature }), additionalEmails).catch(console.error);
                        const commentAuthorName = (comment === null || comment === void 0 ? void 0 : comment.ticket_comment_users)
                            ? `${comment.ticket_comment_users.first_name || ""} ${comment.ticket_comment_users.last_name || ""}`.trim()
                            : `${((_b = req === null || req === void 0 ? void 0 : req.user) === null || _b === void 0 ? void 0 : _b.first_name) || ""} ${((_c = req === null || req === void 0 ? void 0 : req.user) === null || _c === void 0 ? void 0 : _c.last_name) || ""}`.trim();
                        const commentAuthorEmail = ((_d = comment === null || comment === void 0 ? void 0 : comment.ticket_comment_users) === null || _d === void 0 ? void 0 : _d.email) || ((_e = req === null || req === void 0 ? void 0 : req.user) === null || _e === void 0 ? void 0 : _e.email) || undefined;
                        void notification_1.default.notifyNewComment({
                            ticket: effectiveTicket,
                            commentText: new_comment_text,
                            authorName: commentAuthorName || "Agent",
                            authorUserId: actorUserId || null,
                            isCustomerReply: false,
                            isInternal: new_is_internal,
                            mentionedUserIds: validatedMentionedUsers,
                        });
                        void groupNotification_service_1.default.notifyGroupByPurpose("ticket_comment_added", {
                            ticket: effectiveTicket,
                            performedByName: commentAuthorName || undefined,
                            performedByEmail: commentAuthorEmail,
                            extraFields: [
                                {
                                    label: "Comment Type",
                                    value: new_is_internal ? "Internal Note" : "Public Reply",
                                },
                            ],
                            actionSummary: `${commentAuthorName || "An agent"} added a ${new_is_internal ? "internal note" : "public reply"} on Ticket #${ticket.ticket_number}.`,
                            detailsHtml: new_comment_text,
                        });
                        if (autoOpened) {
                            void groupNotification_service_1.default.notifyGroupByPurpose("ticket_status_changed", {
                                ticket: effectiveTicket,
                                status: "Open",
                                previousStatus: ticket.status,
                                performedByName: commentAuthorName || undefined,
                                performedByEmail: commentAuthorEmail,
                                actionSummary: `Ticket #${ticket.ticket_number} status changed from "${ticket.status}" to "Open".`,
                            });
                        }
                        // ⏱ SLA & ticket update (async)
                        // const countComment = await prisma.ticket_comments.count()
                        // After successfully creating the comment and before ticket update
                        const isAssignedAgent = (ticket === null || ticket === void 0 ? void 0 : ticket.assigned_agent_id) &&
                            ((_f = req === null || req === void 0 ? void 0 : req.user) === null || _f === void 0 ? void 0 : _f.id) === ticket.assigned_agent_id;
                        const isFirstAgentResponse = !ticket.first_response_at &&
                            isAssignedAgent &&
                            !comment.is_internal;
                        // &&        !new_is_internal;
                        if (isFirstAgentResponse && ((_g = ticket.ticket_sla_history) === null || _g === void 0 ? void 0 : _g.length)) {
                            const responseSLA = ticket.ticket_sla_history.find((sla) => sla.sla_type === "Response" && sla.status === "Pending");
                            if (responseSLA) {
                                let statusToUpdate = "Met";
                                const commentDate = new Date(comment.created_at);
                                const slaTargetDate = new Date(responseSLA.target_time);
                                // Determine if the response met the SLA deadline
                                if (commentDate <= slaTargetDate) {
                                    statusToUpdate = "Met";
                                }
                                else {
                                    statusToUpdate = "Breached"; // or whatever logic your app uses
                                }
                                yield prisma.sla_history.update({
                                    where: { id: responseSLA.id },
                                    data: {
                                        status: statusToUpdate,
                                        actual_time: commentDate,
                                    },
                                });
                            }
                            // Also update the ticket's first_response_at timestamp
                            yield prisma.tickets.update({
                                where: { id: ticket.id },
                                data: {
                                    first_response_at: new Date(comment.created_at),
                                    updated_at: new Date(),
                                    sort_comment: (() => {
                                        const words = new_comment_text.trim().split(/\s+/);
                                        return words.length > 30
                                            ? words.slice(0, 30).join(" ") + "..."
                                            : new_comment_text;
                                    })(),
                                },
                            });
                        }
                        else {
                            yield prisma.tickets.update({
                                where: { id: ticket.id },
                                data: {
                                    updated_at: new Date(),
                                    sort_comment: (() => {
                                        const words = new_comment_text.trim().split(/\s+/);
                                        return words.length > 30
                                            ? words.slice(0, 30).join(" ") + "..."
                                            : new_comment_text;
                                    })(),
                                },
                            });
                        }
                    }
                    catch (err) {
                        console.error("❌ Background task failed:", err);
                    }
                }));
            }
            catch (error) {
                console.error(error);
                res.error(error.message);
            }
        });
    },
    getUnsolvedTicketsByUser(_req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e, _f, _g;
            try {
                yield Promise.all([
                    (0, ticketSoftDelete_1.ensureTicketSoftDeleteColumns)(),
                    (0, ticketSpam_1.ensureTicketSpamColumn)(),
                ]);
                const whereClause = {
                    is_deleted: false,
                    status: { notIn: ["Closed", "Resolved", "Merged"] },
                };
                const [unsolvedTickets, activeUsers] = yield Promise.all([
                    prisma.tickets.findMany({
                        where: whereClause,
                        orderBy: { created_at: "desc" },
                        select: {
                            id: true,
                            ticket_number: true,
                            subject: true,
                            status: true,
                            sla_status: true,
                            tags: true,
                            isSpam: true,
                            created_at: true,
                            updated_at: true,
                            customer_name: true,
                            customer_email: true,
                            assigned_agent_id: true,
                            customers: {
                                select: {
                                    id: true,
                                    first_name: true,
                                    last_name: true,
                                    email: true,
                                },
                            },
                            sla_priority: {
                                select: {
                                    priority: true,
                                },
                            },
                            agents_user: {
                                select: {
                                    id: true,
                                    first_name: true,
                                    last_name: true,
                                    email: true,
                                    user_role: { select: { name: true } },
                                    user_department: { select: { department_name: true } },
                                },
                            },
                        },
                    }),
                    prisma.users.findMany({
                        where: { is_active: { not: false } },
                        orderBy: { id: "asc" },
                        select: {
                            id: true,
                            first_name: true,
                            last_name: true,
                            email: true,
                            user_role: { select: { name: true } },
                            user_department: { select: { department_name: true } },
                        },
                    }),
                ]);
                const supportHeadCandidate = activeUsers.find((u) => {
                    var _a;
                    const r = (((_a = u.user_role) === null || _a === void 0 ? void 0 : _a.name) || "").trim().toLowerCase();
                    return r.includes("support head") || r.includes("head support");
                }) ||
                    activeUsers.find((u) => { var _a; return (0, rolePermissions_1.isPrivilegedRoleName)((_a = u.user_role) === null || _a === void 0 ? void 0 : _a.name); });
                const supportHeadUser = supportHeadCandidate
                    ? {
                        id: supportHeadCandidate.id,
                        name: `${supportHeadCandidate.first_name || ""} ${supportHeadCandidate.last_name || ""}`.trim(),
                        email: supportHeadCandidate.email,
                        role: ((_a = supportHeadCandidate.user_role) === null || _a === void 0 ? void 0 : _a.name) || "Support Head",
                        department: ((_b = supportHeadCandidate.user_department) === null || _b === void 0 ? void 0 : _b.department_name) || "",
                    }
                    : {
                        id: 0,
                        name: "Support Head",
                        email: "",
                        role: "Support Head",
                        department: "",
                    };
                const groupMap = new Map();
                const replyStatusMap = yield getCustomerReplyStatusMap(unsolvedTickets);
                let assignedCount = 0;
                let unassignedToHeadCount = 0;
                let breachedCount = 0;
                for (const t of unsolvedTickets) {
                    const isUnassigned = !t.assigned_agent_id || !t.agents_user;
                    const targetUser = isUnassigned
                        ? supportHeadUser
                        : {
                            id: t.agents_user.id,
                            name: `${t.agents_user.first_name || ""} ${t.agents_user.last_name || ""}`.trim(),
                            email: t.agents_user.email,
                            role: ((_c = t.agents_user.user_role) === null || _c === void 0 ? void 0 : _c.name) || "Agent",
                            department: ((_d = t.agents_user.user_department) === null || _d === void 0 ? void 0 : _d.department_name) || "",
                        };
                    if (isUnassigned) {
                        unassignedToHeadCount += 1;
                    }
                    else {
                        assignedCount += 1;
                    }
                    const isBreached = (t.sla_status || "").toLowerCase() === "breached";
                    if (isBreached)
                        breachedCount += 1;
                    if (!groupMap.has(targetUser.id)) {
                        groupMap.set(targetUser.id, {
                            user: Object.assign(Object.assign({}, targetUser), { isSupportHead: targetUser.id === supportHeadUser.id }),
                            totalUnsolved: 0,
                            newCount: 0,
                            openCount: 0,
                            inProgressCount: 0,
                            breachedCount: 0,
                            unassignedCount: 0,
                            tickets: [],
                        });
                    }
                    const group = groupMap.get(targetUser.id);
                    group.totalUnsolved += 1;
                    const stLower = (t.status || "").toLowerCase();
                    if (stLower === "new")
                        group.newCount += 1;
                    if (stLower === "open")
                        group.openCount += 1;
                    if (stLower === "in progress") {
                        group.inProgressCount += 1;
                    }
                    if (isBreached)
                        group.breachedCount += 1;
                    if (isUnassigned)
                        group.unassignedCount += 1;
                    const customerName = t.customers
                        ? `${t.customers.first_name || ""} ${t.customers.last_name || ""}`.trim() ||
                            t.customers.email ||
                            t.customer_name ||
                            t.customer_email ||
                            "—"
                        : t.customer_name || t.customer_email || "—";
                    const replyInfo = replyStatusMap.get(Number(t.id));
                    group.tickets.push({
                        id: Number(t.id),
                        ticket_number: t.ticket_number,
                        subject: t.subject,
                        status: t.status,
                        sla_status: t.sla_status || "Within",
                        tags: t.tags || null,
                        isSpam: (0, ticketTags_1.isSpamFlagged)(t) ? "Y" : "N",
                        priority: ((_e = t.sla_priority) === null || _e === void 0 ? void 0 : _e.priority) || "Medium",
                        customer_name: customerName,
                        customer_email: ((_f = t.customers) === null || _f === void 0 ? void 0 : _f.email) || t.customer_email || "",
                        created_at: t.created_at,
                        updated_at: t.updated_at,
                        is_unassigned: isUnassigned,
                        has_customer_reply: Boolean(replyInfo === null || replyInfo === void 0 ? void 0 : replyInfo.has_customer_reply),
                        last_customer_reply_at: (_g = replyInfo === null || replyInfo === void 0 ? void 0 : replyInfo.last_customer_reply_at) !== null && _g !== void 0 ? _g : null,
                    });
                }
                const groups = Array.from(groupMap.values()).sort((a, b) => {
                    if (a.user.isSupportHead && !b.user.isSupportHead)
                        return -1;
                    if (!a.user.isSupportHead && b.user.isSupportHead)
                        return 1;
                    return b.totalUnsolved - a.totalUnsolved;
                });
                res.status(200).json({
                    success: true,
                    data: {
                        summary: {
                            totalUnsolved: unsolvedTickets.length,
                            assignedCount,
                            unassignedToHeadCount,
                            breachedCount,
                            userCount: groups.length,
                        },
                        supportHeadUser,
                        groups,
                    },
                });
            }
            catch (error) {
                console.error("Error fetching unsolved tickets by user:", error);
                res.status(500).json({
                    success: false,
                    message: (error === null || error === void 0 ? void 0 : error.message) || "Failed to load unsolved tickets",
                });
            }
        });
    },
};
