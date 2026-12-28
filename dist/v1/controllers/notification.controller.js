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
exports.notificationController = void 0;
const client_1 = require("@prisma/client");
const notification_1 = __importDefault(require("../services/notification"));
const prisma = new client_1.PrismaClient();
// Get user notifications
exports.notificationController = {
    getNotifications(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const userId = parseInt(req.params.userId, 10);
                if (!Number.isFinite(userId) || userId <= 0) {
                    res.status(400).json({ success: false, error: "Invalid user ID" });
                    return;
                }
                const authUserId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
                if (authUserId && authUserId !== userId) {
                    res.status(403).json({ success: false, error: "Access denied" });
                    return;
                }
                const page = Math.max(1, parseInt(req.query.page, 10) || 1);
                const filter = String(req.query.filter || "all").toLowerCase();
                const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 50));
                const skip = (page - 1) * pageSize;
                // Always fetch unread notifications (ordered newest first)
                const unreadNotifications = yield prisma.notifications.findMany({
                    where: { user_id: userId, read: false },
                    orderBy: { created_at: "desc" },
                });
                const totalRead = yield prisma.notifications.count({
                    where: { user_id: userId, read: true },
                });
                const unreadCount = unreadNotifications.length;
                let notifications = unreadNotifications;
                let totalCount = unreadCount + totalRead;
                if (filter === "unread") {
                    notifications = unreadNotifications.slice(skip, skip + pageSize);
                    totalCount = unreadCount;
                }
                else if (filter === "read") {
                    notifications = yield prisma.notifications.findMany({
                        where: { user_id: userId, read: true },
                        orderBy: { created_at: "desc" },
                        skip,
                        take: pageSize,
                    });
                    totalCount = totalRead;
                }
                else {
                    const readSkip = page === 1 ? 0 : Math.max(0, skip - unreadCount);
                    const readNotifications = yield prisma.notifications.findMany({
                        where: { user_id: userId, read: true },
                        orderBy: { created_at: "desc" },
                        skip: readSkip,
                        take: pageSize,
                    });
                    notifications =
                        page === 1
                            ? [...unreadNotifications, ...readNotifications]
                            : readNotifications;
                    totalCount = unreadCount + totalRead;
                }
                res.json({
                    success: true,
                    data: {
                        notifications,
                        unreadCount,
                        pagination: {
                            page,
                            pageSize,
                            totalCount,
                            totalPages: Math.ceil(totalCount / pageSize),
                            hasMore: skip + notifications.length < totalCount,
                        },
                    },
                });
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message,
                });
            }
        });
    },
    // Mark notification as read (optionally marking all unread notifications for its ticket)
    markNotificationRead(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                const notificationId = parseInt(req.params.id, 10);
                if (!Number.isFinite(notificationId) || notificationId <= 0) {
                    res.status(400).json({ success: false, error: "Invalid notification ID" });
                    return;
                }
                const authUserId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
                const markTicket = req.query.markTicket === "true" || ((_b = req.body) === null || _b === void 0 ? void 0 : _b.markTicket) === true;
                const result = yield notification_1.default.markAsRead(notificationId, authUserId, markTicket);
                if (!result.found) {
                    res.status(404).json({ success: false, error: "Notification not found" });
                    return;
                }
                res.json({
                    success: true,
                    data: {
                        ticketId: result.ticketId,
                        updatedCount: result.updatedCount,
                        unreadCount: result.unreadCount,
                    },
                });
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message,
                });
            }
        });
    },
    // Mark all unread notifications for a ticket as read for the authenticated user
    markTicketNotificationsRead(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const authUserId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
                const ticketId = parseInt(req.params.ticketId, 10);
                if (!authUserId) {
                    res.status(401).json({ success: false, error: "Authentication required" });
                    return;
                }
                if (!Number.isFinite(ticketId) || ticketId <= 0) {
                    res.status(400).json({ success: false, error: "Invalid ticket ID" });
                    return;
                }
                const result = yield notification_1.default.markTicketAsRead(authUserId, ticketId);
                res.json({
                    success: true,
                    data: result,
                });
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message,
                });
            }
        });
    },
    // Mark all as read
    markAllNotificationRead(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const userId = parseInt(req.params.userId, 10);
                if (!Number.isFinite(userId) || userId <= 0) {
                    res.status(400).json({ success: false, error: "Invalid user ID" });
                    return;
                }
                const authUserId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
                if (authUserId && authUserId !== userId) {
                    res.status(403).json({ success: false, error: "Access denied" });
                    return;
                }
                const result = yield notification_1.default.markAllAsRead(userId);
                res.json({ success: true, data: result });
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message,
                });
            }
        });
    },
    // Get notification settings
    getNotificationSettings(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const userId = Number(req.params.userId);
                const authUserId = Number((_a = req.user) === null || _a === void 0 ? void 0 : _a.id);
                if (!Number.isInteger(userId) || userId <= 0) {
                    res.status(400).json({ success: false, error: "Invalid user ID" });
                    return;
                }
                if (!Number.isInteger(authUserId) || authUserId !== userId) {
                    res.status(403).json({ success: false, error: "Access denied" });
                    return;
                }
                let settings = yield prisma.notification_settings.findFirst({
                    where: { agent_id: userId },
                });
                if (!settings) {
                    settings = yield prisma.notification_settings.create({
                        data: {
                            agent_id: userId,
                            email_notifications: true,
                            sla_warnings: true,
                            new_ticket_alerts: true,
                            escalation_alerts: true,
                            customer_feedback_alerts: true,
                            warning_threshold_percent: 80,
                        },
                    });
                }
                res.json({
                    success: true,
                    data: settings,
                });
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message,
                });
            }
        });
    },
    // Get unread count
    getUnreadCount(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const userId = Number(req.params.userId);
                const authUserId = Number((_a = req.user) === null || _a === void 0 ? void 0 : _a.id);
                if (!Number.isInteger(userId) || userId <= 0) {
                    res.status(400).json({ success: false, error: "Invalid user ID" });
                    return;
                }
                if (!Number.isInteger(authUserId) || authUserId !== userId) {
                    res.status(403).json({ success: false, error: "Access denied" });
                    return;
                }
                const count = yield notification_1.default.getUnreadCount(userId);
                res.json({
                    success: true,
                    data: { count },
                });
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message,
                });
            }
        });
    },
};
