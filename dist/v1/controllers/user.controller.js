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
var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getUsersList = getUsersList;
exports.getUsersOption = getUsersOption;
exports.getUser = getUser;
exports.getUserReport = getUserReport;
exports.createUser = createUser;
exports.updateUser = updateUser;
exports.deleteUser = deleteUser;
exports.updateUserStatus = updateUserStatus;
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const blackbaze_1 = require("../../utils/blackbaze");
const userSignature_1 = require("../../utils/userSignature");
const ticketReport_1 = require("../../utils/ticketReport");
const rolePermissions_1 = require("../../utils/rolePermissions");
const formatUserAvatar = (users) => {
    if (!users)
        return null;
    const { password_hash, reset_otp, reset_otp_expiry, reset_otp_attempts } = users, user = __rest(users, ["password_hash", "reset_otp", "reset_otp_expiry", "reset_otp_attempts"]);
    if (user.avatar && !/^https?:\/\//.test(user.avatar)) {
        return Object.assign(Object.assign({}, user), { avatar: `${(process.env.BACKBLAZE_BUCKET_URL || "").replace(/\/+$/, "")}/${user.avatar.replace(/^\/+/, "")}` });
    }
    return user;
};
const formatUserListAvatars = (users = []) => users.map(formatUserAvatar);
function getUsersList(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            const { page = "1", limit = "10", search, role_id, department_id, } = req.query;
            const page_num = parseInt(page, 10);
            const limit_num = parseInt(limit, 10);
            const searchLower = (search || "").toLowerCase();
            // const filters: any = search
            //   ? {
            //       username: {
            //         contains: searchLower,
            //       },
            //       email: {
            //         contains: searchLower,
            //       },
            //       first_name: {
            //         contains: searchLower,
            //       },
            //       last_name: {
            //         contains: searchLower,
            //       },
            //     }
            //   : {};
            const filters = {};
            // Add search filters supporting multi-word names and emails
            if (searchLower) {
                const words = searchLower.trim().split(/\s+/);
                filters.AND = words.map((word) => ({
                    OR: [
                        { username: { contains: word } },
                        { email: { contains: word } },
                        { first_name: { contains: word } },
                        { last_name: { contains: word } },
                    ],
                }));
            }
            if (role_id)
                filters.role_id = Number(role_id);
            if (department_id)
                filters.department_id = Number(department_id);
            const total_count = yield prisma_config_1.default.users.count({ where: filters });
            const users = yield prisma_config_1.default.users.findMany({
                where: filters,
                skip: (page_num - 1) * limit_num,
                take: limit_num,
                include: {
                    user_role: { select: { id: true, name: true } }, // related role
                    user_department: { select: { id: true, department_name: true } }, // related department
                    tickets: true,
                    manager: {
                        select: {
                            id: true,
                            username: true,
                            email: true,
                            first_name: true,
                            last_name: true,
                            phone: true,
                            avatar: true,
                        },
                    },
                },
                // orderBy: { id: "desc" },
                orderBy: { first_name: "asc" },
            });
            res.status(200).json({
                message: "users retrieved successfully",
                data: formatUserListAvatars(users),
                pagination: {
                    current_page: page_num,
                    total_pages: Math.ceil(total_count / limit_num),
                    total_count,
                    has_next: page_num * limit_num < total_count,
                    has_previous: page_num > 1,
                },
            });
        }
        catch (error) {
            console.log(error);
            res.status(500).json({ error: "internal server error" });
        }
    });
}
function getUsersOption(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            const { page = "1", limit = "1000", search, role_id, department_id, } = req.query;
            const page_num = parseInt(page, 10);
            const limit_num = parseInt(limit, 10);
            const searchLower = (search || "").toLowerCase();
            // const filters: any = search
            //   ? {
            //       username: {
            //         contains: searchLower,
            //       },
            //       email: {
            //         contains: searchLower,
            //       },
            //       first_name: {
            //         contains: searchLower,
            //       },
            //       last_name: {
            //         contains: searchLower,
            //       },
            //     }
            //   : {};
            const filters = {};
            // Add search filters supporting multi-word names and emails
            if (searchLower) {
                const words = searchLower.trim().split(/\s+/);
                filters.AND = words.map((word) => ({
                    OR: [
                        { username: { contains: word } },
                        { email: { contains: word } },
                        { first_name: { contains: word } },
                        { last_name: { contains: word } },
                    ],
                }));
            }
            if (role_id)
                filters.role_id = Number(role_id);
            if (department_id)
                filters.department_id = Number(department_id);
            const total_count = yield prisma_config_1.default.users.count({ where: filters });
            const users = yield prisma_config_1.default.users.findMany({
                where: filters,
                skip: (page_num - 1) * limit_num,
                take: limit_num,
                select: {
                    id: true,
                    username: true,
                    email: true,
                    first_name: true,
                    last_name: true,
                    phone: true,
                    avatar: true,
                },
                // include: {
                //   user_role: { select: { id: true, name: true } }, // related role
                //   user_department: { select: { id: true, department_name: true } }, // related department
                //   tickets: true,
                //   manager: {
                //     select: {
                //       id: true,
                //       username: true,
                //       email: true,
                //       first_name: true,
                //       last_name: true,
                //       phone: true,
                //       avatar: true,
                //     },
                //   },
                // },
                // orderBy: { id: "desc" },
                orderBy: { first_name: "asc" },
            });
            res.status(200).json({
                message: "users retrieved successfully",
                data: formatUserListAvatars(users),
                pagination: {
                    current_page: page_num,
                    total_pages: Math.ceil(total_count / limit_num),
                    total_count,
                    has_next: page_num * limit_num < total_count,
                    has_previous: page_num > 1,
                },
            });
        }
        catch (error) {
            console.log(error);
            res.status(500).json({ error: "internal server error" });
        }
    });
}
function getUser(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) {
                res.status(400).json({ error: "invalid id" });
                return;
            }
            const user = yield prisma_config_1.default.users.findUnique({
                where: { id },
                include: {
                    user_role: { select: { id: true, name: true } },
                    user_department: { select: { id: true, department_name: true } },
                    tickets: true,
                },
            });
            if (!user) {
                res.status(404).json({ error: "user not found" });
                return;
            }
            res.status(200).json(formatUserAvatar(user));
        }
        catch (error) {
            res.status(500).json({ error: "internal server error" });
        }
    });
}
function getUserReport(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) {
                res.status(400).json({ success: false, error: "Invalid user ID" });
                return;
            }
            const user = yield prisma_config_1.default.users.findUnique({
                where: { id },
                include: {
                    user_role: { select: { id: true, name: true } },
                    user_department: { select: { id: true, department_name: true } },
                    manager: {
                        select: {
                            id: true,
                            username: true,
                            email: true,
                            first_name: true,
                            last_name: true,
                            phone: true,
                            avatar: true,
                        },
                    },
                },
            });
            if (!user) {
                res.status(404).json({ success: false, error: "User not found" });
                return;
            }
            const [tickets, commentsCount] = yield Promise.all([
                prisma_config_1.default.tickets.findMany({
                    where: { assigned_agent_id: id, is_deleted: false },
                    orderBy: { created_at: "desc" },
                    select: {
                        id: true,
                        ticket_number: true,
                        subject: true,
                        status: true,
                        sla_status: true,
                        source: true,
                        created_at: true,
                        updated_at: true,
                        resolved_at: true,
                        closed_at: true,
                        time_spent_minutes: true,
                        customer_satisfaction_rating: true,
                        customer_name: true,
                        customer_email: true,
                        sla_priority: { select: { id: true, priority: true } },
                        categories: { select: { id: true, category_name: true } },
                        customers: { select: { id: true, first_name: true, last_name: true, email: true } },
                    },
                }),
                prisma_config_1.default.ticket_comments.count({ where: { user_id: id } }),
            ]);
            const report = (0, ticketReport_1.buildTicketReportAnalytics)(tickets, req.query.year);
            res.status(200).json({
                success: true,
                message: "User report generated successfully",
                data: Object.assign({ user: formatUserAvatar(user), total_comments: commentsCount }, report),
            });
        }
        catch (error) {
            console.error("Error generating user report:", error);
            res.status(500).json({
                success: false,
                error: (error === null || error === void 0 ? void 0 : error.message) || "Internal Server Error",
            });
        }
    });
}
function createUser(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            const { username, email, password_hash, first_name, last_name, role_id, department_id, phone, manager_id, signature, } = req.body;
            yield (0, userSignature_1.ensureUserSignatureColumn)();
            const created_by = req.user ? Number(req.user.id) : null;
            console.log("Creating user by:", created_by, req.body, req.file);
            const existing_email = yield prisma_config_1.default.users.findUnique({ where: { email } });
            console.log("Existing email check:", existing_email);
            if (existing_email) {
                res.status(409).json({ error: "user with this email already exists" });
                return;
            }
            // const existing_username = await prisma.users.findUnique({
            //   where: { username: email?.split("@")[0] },
            // });
            // if (existing_username) {
            //   res.status(409).json({ error: "user with this username already exists" });
            //   return;
            // }
            const hashed_password = yield bcryptjs_1.default.hash(password_hash, 10);
            const signatureHasBase64 = typeof signature === "string" && signature.includes("data:image");
            const initialSignature = signatureHasBase64
                ? null
                : yield (0, userSignature_1.processSignatureHtml)(signature);
            const parsedRoleId = Number(role_id);
            const parsedDeptId = Number(department_id);
            const parsedManagerId = Number(manager_id);
            const userInclude = {
                user_role: { select: { id: true, name: true } },
                user_department: { select: { id: true, department_name: true } },
                tickets: true,
                manager: {
                    select: {
                        id: true,
                        username: true,
                        email: true,
                        first_name: true,
                        last_name: true,
                        phone: true,
                        avatar: true,
                    },
                },
            };
            let user = yield prisma_config_1.default.users.create({
                data: {
                    username: email === null || email === void 0 ? void 0 : email.split("@")[0],
                    email,
                    password_hash: hashed_password,
                    first_name,
                    last_name,
                    role_id: parsedRoleId,
                    department_id: parsedDeptId,
                    phone,
                    manager_id: parsedManagerId > 0 ? parsedManagerId : null,
                    avatar: null,
                    signature: initialSignature,
                    created_by,
                },
                include: userInclude,
            });
            if (req.file || signatureHasBase64) {
                const mediaUpdate = {};
                if (req.file) {
                    const fileName = (0, blackbaze_1.buildBackblazeFilePath)("user-avatar", user.id, req.file.originalname);
                    mediaUpdate.avatar = yield (0, blackbaze_1.uploadFile)(req.file.buffer, fileName, req.file.mimetype);
                }
                if (signatureHasBase64) {
                    mediaUpdate.signature = yield (0, userSignature_1.processSignatureHtml)(signature, `user-sig-${user.id}`, (0, blackbaze_1.buildBackblazeFolder)("user-signature", user.id));
                }
                user = yield prisma_config_1.default.users.update({
                    where: { id: user.id },
                    data: mediaUpdate,
                    include: userInclude,
                });
            }
            res.status(201).json({
                message: "user created successfully",
                user: formatUserAvatar(user),
            });
        }
        catch (error) {
            console.log("Error in creating user", error);
            res.status(500).json({ error: "internal server error" });
        }
    });
}
function updateUser(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) {
                res.status(400).json({ error: "invalid id" });
                return;
            }
            console.log("Files : ", req.file);
            const { username, email, password, password_hash, first_name, last_name, role_id, department_id, phone, manager_id, is_active, signature, } = req.body;
            yield (0, userSignature_1.ensureUserSignatureColumn)();
            const existing_user = yield prisma_config_1.default.users.findUnique({ where: { id } });
            if (!existing_user) {
                res.status(404).json({ error: "user not found" });
                return;
            }
            if (email && email !== existing_user.email) {
                const email_exists = yield prisma_config_1.default.users.findUnique({ where: { email } });
                if (email_exists) {
                    res.status(409).json({ error: "user with this email already exists" });
                    return;
                }
            }
            if (username && username !== existing_user.username) {
                const username_exists = yield prisma_config_1.default.users.findUnique({
                    where: { username },
                });
                if (username_exists) {
                    res
                        .status(409)
                        .json({ error: "user with this username already exists" });
                    return;
                }
            }
            const actorId = Number((_a = req.user) === null || _a === void 0 ? void 0 : _a.id);
            const actorRecord = Number.isInteger(actorId) && actorId > 0
                ? yield prisma_config_1.default.users.findUnique({
                    where: { id: actorId },
                    select: { is_active: true, user_role: { select: { name: true } } },
                })
                : null;
            const isActorAdmin = Boolean(actorRecord && actorRecord.is_active !== false) &&
                (0, rolePermissions_1.isPrivilegedRoleName)(((_b = actorRecord === null || actorRecord === void 0 ? void 0 : actorRecord.user_role) === null || _b === void 0 ? void 0 : _b.name) || "");
            const update_data = {};
            if (username)
                update_data.username = username;
            if (email)
                update_data.email = email;
            if (first_name)
                update_data.first_name = first_name;
            if (last_name)
                update_data.last_name = last_name;
            if (isActorAdmin && role_id !== undefined && role_id !== "" && !Number.isNaN(Number(role_id)) && Number(role_id) > 0) {
                update_data.role_id = Number(role_id);
            }
            if (department_id !== undefined && department_id !== "" && !Number.isNaN(Number(department_id)) && Number(department_id) > 0) {
                update_data.department_id = Number(department_id);
            }
            if (phone !== undefined)
                update_data.phone = phone;
            if (isActorAdmin && manager_id !== undefined) {
                const parsedManagerId = Number(manager_id);
                if (manager_id === "" || manager_id === null || manager_id === "null") {
                    update_data.manager_id = null;
                }
                else if (!Number.isNaN(parsedManagerId) && parsedManagerId > 0) {
                    update_data.manager_id = parsedManagerId;
                }
            }
            if (isActorAdmin && is_active !== undefined && is_active !== "") {
                update_data.is_active =
                    is_active === true || String(is_active).toLowerCase() === "true";
            }
            if (signature !== undefined) {
                update_data.signature = yield (0, userSignature_1.processSignatureHtml)(signature, `user-sig-${id}`, (0, blackbaze_1.buildBackblazeFolder)("user-signature", id));
            }
            if (password)
                update_data.password_hash = yield bcryptjs_1.default.hash(password, 10);
            if (password_hash)
                update_data.password_hash = yield bcryptjs_1.default.hash(password_hash, 10);
            // console.log("Password : ", password, update_data, req.body);
            if (req.file) {
                if (existing_user.avatar) {
                    const filePath = existing_user.avatar.replace(`${process.env.BACKBLAZE_BUCKET_URL}/`, "");
                    yield (0, blackbaze_1.deleteFile)(filePath).catch(() => { });
                }
                const fileName = (0, blackbaze_1.buildBackblazeFilePath)("user-avatar", id, req.file.originalname);
                const avatarUrl = yield (0, blackbaze_1.uploadFile)(req.file.buffer, fileName, req.file.mimetype);
                update_data.avatar = avatarUrl;
            }
            const updated_user = yield prisma_config_1.default.users.update({
                where: { id },
                data: update_data,
                include: {
                    user_role: { select: { id: true, name: true } },
                    user_department: { select: { id: true, department_name: true } },
                    tickets: true,
                    manager: {
                        select: {
                            id: true,
                            username: true,
                            email: true,
                            first_name: true,
                            last_name: true,
                            phone: true,
                            avatar: true,
                        },
                    },
                },
            });
            res.status(200).json({
                message: "user updated successfully",
                user: formatUserAvatar(updated_user),
            });
        }
        catch (error) {
            console.error("Error updating user:", error);
            res.status(500).json({ error: "internal server error" });
        }
    });
}
function deleteUsersSafely(targetIds) {
    return __awaiter(this, void 0, void 0, function* () {
        return prisma_config_1.default.$transaction((tx) => __awaiter(this, void 0, void 0, function* () {
            yield Promise.all([
                tx.users.updateMany({
                    where: { manager_id: { in: targetIds } },
                    data: { manager_id: null },
                }),
                tx.users.updateMany({
                    where: { created_by: { in: targetIds } },
                    data: { created_by: null },
                }),
                tx.agents.updateMany({
                    where: { user_id: { in: targetIds } },
                    data: { user_id: null },
                }),
                tx.tickets.updateMany({
                    where: { assigned_agent_id: { in: targetIds } },
                    data: { assigned_agent_id: null },
                }),
                tx.tickets.updateMany({
                    where: { assigned_by: { in: targetIds } },
                    data: { assigned_by: null },
                }),
                tx.ticket_comments.updateMany({
                    where: { user_id: { in: targetIds } },
                    data: { user_id: null },
                }),
                tx.cc_of_ticket.updateMany({
                    where: { created_by: { in: targetIds } },
                    data: { created_by: null },
                }),
                tx.ticket_attachments.updateMany({
                    where: { uploaded_by: { in: targetIds } },
                    data: { uploaded_by: null },
                }),
                tx.ticket_allocations.updateMany({
                    where: { from_user_id: { in: targetIds } },
                    data: { from_user_id: null },
                }),
            ]);
            yield Promise.all([
                tx.user_sessions.deleteMany({ where: { user_id: { in: targetIds } } }),
                tx.user_permissions.deleteMany({
                    where: {
                        OR: [
                            { user_id: { in: targetIds } },
                            { granted_by: { in: targetIds } },
                        ],
                    },
                }),
                tx.notification_settings.deleteMany({
                    where: { agent_id: { in: targetIds } },
                }),
                tx.notifications.deleteMany({ where: { user_id: { in: targetIds } } }),
                tx.cc_of_ticket.deleteMany({ where: { user_id: { in: targetIds } } }),
                tx.ticket_allocations.deleteMany({
                    where: {
                        OR: [
                            { allocated_by: { in: targetIds } },
                            { to_user_id: { in: targetIds } },
                        ],
                    },
                }),
                tx.ticket_merges.deleteMany({ where: { merged_by: { in: targetIds } } }),
                tx.ticket_reopens.deleteMany({
                    where: { reopened_by: { in: targetIds } },
                }),
                tx.$executeRawUnsafe(`IF OBJECT_ID('notification_group_members', 'U') IS NOT NULL DELETE FROM notification_group_members WHERE user_id IN (${targetIds.join(",")});`),
            ]);
            return tx.users.deleteMany({
                where: { id: { in: targetIds } },
            });
        }));
    });
}
function deleteUser(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        try {
            const { ids } = req.body || {};
            const paramId = req.params.id ? parseInt(req.params.id, 10) : null;
            const targetIds = paramId && !isNaN(paramId)
                ? [paramId]
                : Array.isArray(ids)
                    ? ids
                        .map((id) => Number(id))
                        .filter((id) => Number.isFinite(id) && id > 0)
                    : [];
            if (targetIds.length === 0) {
                res.status(400).json({ error: "Invalid id provided" });
                return;
            }
            const currentUserId = Number(((_a = req.user) === null || _a === void 0 ? void 0 : _a.id) || 0);
            if (currentUserId && targetIds.includes(currentUserId)) {
                res.status(400).json({
                    success: false,
                    error: "You cannot delete your own account",
                    message: "You cannot delete your own account",
                });
                return;
            }
            if (paramId && !isNaN(paramId)) {
                const user = yield prisma_config_1.default.users.findUnique({ where: { id: paramId } });
                if (!user) {
                    res.status(404).json({ error: "user not found" });
                    return;
                }
            }
            const result = yield deleteUsersSafely(targetIds);
            res.status(200).json(Object.assign({ success: true, message: targetIds.length === 1
                    ? "user deleted successfully"
                    : "Users deleted successfully", deleted_count: result.count }, (targetIds.length === 1 ? { deleted_id: targetIds[0] } : {})));
        }
        catch (error) {
            console.error("Error deleting user(s):", error);
            res.status(500).json({
                success: false,
                error: (error === null || error === void 0 ? void 0 : error.message) || "Internal server error",
                message: (error === null || error === void 0 ? void 0 : error.message) || "Internal server error",
            });
        }
    });
}
function updateUserStatus(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) {
                res.status(400).json({ success: false, message: "Invalid user ID" });
                return;
            }
            const user = yield prisma_config_1.default.users.findUnique({
                where: { id },
                select: { is_active: true },
            });
            if (!user) {
                res.status(404).json({ success: false, message: "User not found" });
                return;
            }
            const newStatus = !user.is_active;
            const updatedUser = yield prisma_config_1.default.users.update({
                where: { id },
                data: { is_active: newStatus },
                include: {
                    user_role: { select: { id: true, name: true } },
                    user_department: { select: { id: true, department_name: true } },
                    tickets: true,
                },
            });
            res.status(200).json({
                success: true,
                message: `User status updated to ${updatedUser.is_active ? "active" : "inactive"}`,
                data: formatUserAvatar(updatedUser),
            });
        }
        catch (error) {
            res.status(500).json({ success: false, error: error.message });
        }
    });
}
