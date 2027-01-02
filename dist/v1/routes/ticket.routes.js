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
const express_1 = require("express");
const auth_1 = require("../../middlewares/auth");
const validate_1 = require("../../middlewares/validate");
const fileUpload_1 = require("../../utils/fileUpload");
const ticketController_controller_1 = require("../controllers/ticketController.controller");
const ZendeskTicketImportService_1 = require("../../utils/ZendeskTicketImportService");
const blackbaze_1 = require("../../utils/blackbaze");
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const router = (0, express_1.Router)();
((0, fileUpload_1.uploadSingleFile)("attachment"),
    router.post("/ticket", auth_1.authenticateToken, (0, fileUpload_1.uploadSingleFile)("attachment_urls"), ticketController_controller_1.ticketController.createTicket));
router.post("/ticket-comment", auth_1.authenticateToken, (0, fileUpload_1.uploadMultipleFiles)("attachments", 10), // 👈 MATCH FRONTEND
fileUpload_1.handleUploadErrors, // 👈 IMPORTANT
// uploadSingleFile("attachment"),
//   upload.single("attachment"),
ticketController_controller_1.ticketController.createComment);
router.put("/ticket/:id", auth_1.authenticateToken, (0, fileUpload_1.uploadSingleFile)("attachment_urls"), ticketController_controller_1.ticketController.updateTicket);
router.put("/ticket-action/:id", auth_1.authenticateToken, ticketController_controller_1.ticketController.actionsTicket);
router.put("/ticket-merge/:id", auth_1.authenticateToken, ticketController_controller_1.ticketController.mergeTicket);
router.put("/ticket-cc-add/:id", auth_1.authenticateToken, ticketController_controller_1.ticketController.addCCTicket);
router.put("/ticket/:id/unspam", auth_1.authenticateToken, ticketController_controller_1.ticketController.unspamTicket);
router.get("/ticket/:id", auth_1.authenticateToken, ticketController_controller_1.ticketController.getTicketById);
router.get("/ticket", auth_1.authenticateToken, ticketController_controller_1.ticketController.getAllTicket);
router.get("/ticket-for-customer", auth_1.authenticateToken, ticketController_controller_1.ticketController.getAllTicketForCutomer);
router.get("/ticket-list", auth_1.authenticateToken, ticketController_controller_1.ticketController.getListTicket);
router.get("/ticket-unsolved-by-user", auth_1.authenticateToken, ticketController_controller_1.ticketController.getUnsolvedTicketsByUser);
router.delete("/ticket", auth_1.authenticateToken, auth_1.requireAdmin, validate_1.validate, ticketController_controller_1.ticketController.deleteTicket);
router.get("/suspended-tickets", auth_1.authenticateToken, auth_1.requireSuspendedTicketsAccess, ticketController_controller_1.ticketController.getSuspendedTickets);
router.post("/suspended-tickets/recover", auth_1.authenticateToken, auth_1.requireSuspendedTicketsAccess, ticketController_controller_1.ticketController.recoverSuspendedTickets);
router.delete("/suspended-tickets/permanent", auth_1.authenticateToken, auth_1.requireSuspendedTicketsAccess, ticketController_controller_1.ticketController.permanentlyDeleteSuspendedTickets);
router.get("/deleted-tickets", auth_1.authenticateToken, auth_1.requireDeletedTicketsAccess, ticketController_controller_1.ticketController.getDeletedTickets);
router.post("/deleted-tickets/restore", auth_1.authenticateToken, auth_1.requireDeletedTicketsAccess, ticketController_controller_1.ticketController.restoreTicket);
router.delete("/deleted-tickets/permanent", auth_1.authenticateToken, auth_1.requireDeletedTicketsAccess, ticketController_controller_1.ticketController.permanentlyDeleteTicket);
router.post("/remove-duplicate", auth_1.authenticateToken, auth_1.requireAdmin, (req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        yield cleanDuplicateTickets();
        res.json({
            success: true,
            message: "Duplicate tickets cleaned successfully",
        });
    }
    catch (error) {
        console.error(error);
        res.status(500).json({
            success: false,
            message: "Cleanup failed",
        });
    }
}));
const startZendeskImportHandler = (req, res) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o;
    try {
        const current = yield ZendeskTicketImportService_1.ZendeskTicketImportService.getImportStatus();
        if (current.isImporting) {
            res.status(200).json({
                success: true,
                message: "Zendesk ticket import is already running",
                data: current,
            });
            return;
        }
        const excludeSolved = ((_a = req.query) === null || _a === void 0 ? void 0 : _a.excludeSolved) === "true" || ((_b = req.body) === null || _b === void 0 ? void 0 : _b.excludeSolved) === true;
        const createdFrom = (((_c = req.body) === null || _c === void 0 ? void 0 : _c.createdFrom) || ((_d = req.query) === null || _d === void 0 ? void 0 : _d.createdFrom) || null);
        const excludedStatuses = Array.isArray((_e = req.body) === null || _e === void 0 ? void 0 : _e.excludedStatuses)
            ? req.body.excludedStatuses
            : typeof ((_f = req.query) === null || _f === void 0 ? void 0 : _f.excludedStatuses) === "string"
                ? req.query.excludedStatuses.split(",")
                : undefined;
        const syncExistingNumbers = ((_g = req.body) === null || _g === void 0 ? void 0 : _g.syncExistingNumbers) === undefined
            ? ((_h = req.query) === null || _h === void 0 ? void 0 : _h.syncExistingNumbers) !== "false"
            : Boolean(req.body.syncExistingNumbers);
        const sendCustomerEmail = ((_j = req.body) === null || _j === void 0 ? void 0 : _j.sendCustomerEmail) === true ||
            ((_k = req.query) === null || _k === void 0 ? void 0 : _k.sendCustomerEmail) === "true";
        const emailIncludeHistory = ((_l = req.body) === null || _l === void 0 ? void 0 : _l.emailIncludeHistory) === "full" ||
            ((_m = req.query) === null || _m === void 0 ? void 0 : _m.emailIncludeHistory) === "full"
            ? "full"
            : "latest";
        const customEmailMessage = typeof ((_o = req.body) === null || _o === void 0 ? void 0 : _o.customEmailMessage) === "string"
            ? req.body.customEmailMessage
            : null;
        // Run in background
        setImmediate(() => {
            ZendeskTicketImportService_1.ZendeskTicketImportService.importTickets({
                createdFrom,
                excludedStatuses,
                excludeSolved,
                syncExistingNumbers,
                sendCustomerEmail,
                emailIncludeHistory,
                customEmailMessage,
            })
                .then(() => console.log("Import completed"))
                .catch((err) => console.error("Import failed:", err));
        });
        res.json({
            success: true,
            message: "Zendesk ticket import started",
            data: yield ZendeskTicketImportService_1.ZendeskTicketImportService.getImportStatus(),
        });
    }
    catch (error) {
        res.status(500).json({
            success: false,
            message: "Import failed",
        });
    }
});
router.get("/import-zendesk-tickets", auth_1.authenticateToken, auth_1.requireAdmin, startZendeskImportHandler);
router.post("/import-zendesk-tickets", auth_1.authenticateToken, auth_1.requireAdmin, startZendeskImportHandler);
router.get("/import-zendesk-tickets/status", auth_1.authenticateToken, auth_1.requireAdmin, (_req, res) => __awaiter(void 0, void 0, void 0, function* () {
    res.json({
        success: true,
        data: yield ZendeskTicketImportService_1.ZendeskTicketImportService.getImportStatus(),
    });
}));
router.get("/import-zendesk-tickets/continuation-summary", auth_1.authenticateToken, auth_1.requireAdmin, (_req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const summary = yield ZendeskTicketImportService_1.ZendeskTicketImportService.getContinuationEmailSummary();
        res.json({ success: true, data: summary });
    }
    catch (error) {
        res.status(500).json({
            success: false,
            message: (error === null || error === void 0 ? void 0 : error.message) || "Failed to load continuation email summary",
        });
    }
}));
router.post("/import-zendesk-tickets/send-continuation-emails", auth_1.authenticateToken, auth_1.requireAdmin, (req, res) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c;
    try {
        const status = yield ZendeskTicketImportService_1.ZendeskTicketImportService.getImportStatus();
        if (status.isSendingEmails) {
            res.status(200).json({
                success: true,
                message: "Continuation email job is already running",
                data: status.emailJob,
            });
            return;
        }
        const includeHistory = ((_a = req.body) === null || _a === void 0 ? void 0 : _a.includeHistory) === "full" ? "full" : "latest";
        const customMessage = typeof ((_b = req.body) === null || _b === void 0 ? void 0 : _b.customMessage) === "string"
            ? req.body.customMessage
            : null;
        const ticketIds = Array.isArray((_c = req.body) === null || _c === void 0 ? void 0 : _c.ticketIds)
            ? req.body.ticketIds.map(Number).filter(Boolean)
            : undefined;
        setImmediate(() => {
            ZendeskTicketImportService_1.ZendeskTicketImportService.sendPendingContinuationEmails({
                includeHistory,
                customMessage,
                ticketIds,
            })
                .then((result) => console.log(`Zendesk continuation email job completed: sent=${result.sent}, skipped=${result.skipped}, failed=${result.failed}`))
                .catch((err) => console.error("Zendesk continuation email job failed:", err));
        });
        res.json({
            success: true,
            message: "Continuation email sending started",
            data: (yield ZendeskTicketImportService_1.ZendeskTicketImportService.getImportStatus()).emailJob,
        });
    }
    catch (error) {
        res.status(500).json({
            success: false,
            message: (error === null || error === void 0 ? void 0 : error.message) || "Failed to start continuation emails",
        });
    }
}));
router.post("/import-zendesk-tickets/backfill-numbers", auth_1.authenticateToken, auth_1.requireAdmin, (_req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const result = yield ZendeskTicketImportService_1.ZendeskTicketImportService.backfillZendeskTicketNumbers();
        res.json({
            success: true,
            message: `Updated ${result.updated} ticket(s) to ZEN- format (${result.alreadyPrefixed} already prefixed${result.conflicts.length ? `, ${result.conflicts.length} conflict(s)` : ""})`,
            data: result,
        });
    }
    catch (error) {
        res.status(500).json({
            success: false,
            message: (error === null || error === void 0 ? void 0 : error.message) || "Failed to backfill ZEN- ticket numbers",
        });
    }
}));
const cleanDuplicateTickets = () => __awaiter(void 0, void 0, void 0, function* () {
    const duplicates = yield prisma_config_1.default.tickets.groupBy({
        by: ["zendesk_ticket_id"],
        where: {
            zendesk_ticket_id: { not: null },
            is_deleted: false,
        },
        _count: { zendesk_ticket_id: true },
        having: {
            zendesk_ticket_id: {
                _count: { gt: 1 },
            },
        },
    });
    for (const group of duplicates) {
        if (!group.zendesk_ticket_id)
            continue;
        const tickets = yield prisma_config_1.default.tickets.findMany({
            where: {
                zendesk_ticket_id: group.zendesk_ticket_id,
                is_deleted: false,
            },
            select: {
                id: true,
                ticket_number: true,
                created_at: true,
                _count: {
                    select: { ticket_comments: true },
                },
            },
            orderBy: {
                created_at: "asc",
            },
        });
        const withComments = tickets.filter((t) => t._count.ticket_comments > 0);
        let ticketToKeep;
        if (withComments.length > 0) {
            ticketToKeep = withComments[0];
        }
        else {
            ticketToKeep = tickets[0];
        }
        const toDelete = tickets.filter((t) => t.id !== ticketToKeep.id);
        // console.log("Total ticket ", toDelete);
        for (const t of toDelete) {
            const fullTicket = yield prisma_config_1.default.tickets.findUnique({
                where: { id: t.id },
                select: {
                    attachment_urls: true,
                    description: true,
                    ticket_attachments: { select: { file_path: true } },
                    ticket_comments: {
                        select: { attachment_urls: true, comment_text: true },
                    },
                },
            });
            const filesToDelete = fullTicket
                ? (0, blackbaze_1.collectTicketFilesFromRecords)([fullTicket])
                : [];
            yield prisma_config_1.default.tickets.delete({
                where: { id: t.id },
            });
            yield (0, blackbaze_1.deleteFilesFromBackblaze)(filesToDelete);
            console.log("Deleted ticket:", t.id);
        }
        console.log(`Kept ticket ${(ticketToKeep.id, ticketToKeep.ticket_number)} for zendesk_ticket_id ${group.zendesk_ticket_id}`);
    }
    console.log("Cleanup completed");
});
exports.default = router;
