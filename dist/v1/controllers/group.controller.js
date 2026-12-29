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
exports.groupController = void 0;
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const pagination_1 = require("../../utils/pagination");
const groupPurposes_1 = require("../../constants/groupPurposes");
const groupNotification_service_1 = require("../services/groupNotification.service");
function formatMemberUser(user) {
    var _a, _b;
    if (!user)
        return null;
    const avatar = user.avatar && !/^https?:\/\//.test(user.avatar)
        ? `${process.env.BACKBLAZE_BUCKET_URL}/${user.avatar}`
        : user.avatar || null;
    return {
        id: Number(user.id),
        first_name: user.first_name || "",
        last_name: user.last_name || "",
        username: user.username || "",
        email: user.email || "",
        avatar,
        is_active: user.is_active !== false,
        role: ((_a = user.user_role) === null || _a === void 0 ? void 0 : _a.name) || "",
        department: ((_b = user.user_department) === null || _b === void 0 ? void 0 : _b.department_name) || "",
    };
}
function serializeGroup(group) {
    var _a, _b, _c;
    const purposeMeta = (0, groupPurposes_1.getGroupPurposeDefinition)(group.purpose);
    const members = Array.isArray(group.members)
        ? group.members
            .map((m) => formatMemberUser(m.user))
            .filter((u) => Boolean(u))
        : [];
    return {
        id: group.id,
        group_name: group.group_name,
        purpose: group.purpose,
        purpose_label: (purposeMeta === null || purposeMeta === void 0 ? void 0 : purposeMeta.label) || group.purpose,
        purpose_description: (purposeMeta === null || purposeMeta === void 0 ? void 0 : purposeMeta.description) || "",
        purpose_category: (purposeMeta === null || purposeMeta === void 0 ? void 0 : purposeMeta.category) || "",
        description: group.description || "",
        is_active: (_a = group.is_active) !== null && _a !== void 0 ? _a : true,
        created_by: (_b = group.created_by) !== null && _b !== void 0 ? _b : null,
        updated_by: (_c = group.updated_by) !== null && _c !== void 0 ? _c : null,
        created_at: group.created_at,
        updated_at: group.updated_at,
        user_ids: members.map((u) => u.id),
        users: members,
        member_count: members.length,
    };
}
const groupInclude = {
    members: {
        orderBy: { id: "asc" },
        include: {
            user: {
                select: {
                    id: true,
                    first_name: true,
                    last_name: true,
                    username: true,
                    email: true,
                    avatar: true,
                    is_active: true,
                    user_role: { select: { name: true } },
                    user_department: { select: { department_name: true } },
                },
            },
        },
    },
};
function sendError(res, message, statusCode = 400) {
    res.status(statusCode).json({
        success: false,
        error: message,
        message,
    });
}
function parseUserIds(raw) {
    if (!Array.isArray(raw))
        return [];
    return Array.from(new Set(raw
        .map((val) => Number(val))
        .filter((id) => Number.isInteger(id) && id > 0)));
}
exports.groupController = {
    getGroupPurposes(_req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                let existingGroups = [];
                try {
                    yield (0, groupNotification_service_1.ensureNotificationGroupTables)();
                    if (typeof ((_a = prisma_config_1.default.notification_groups) === null || _a === void 0 ? void 0 : _a.findMany) === "function") {
                        existingGroups = yield prisma_config_1.default.notification_groups.findMany({
                            select: {
                                id: true,
                                group_name: true,
                                purpose: true,
                                is_active: true,
                            },
                        });
                    }
                }
                catch (dbError) {
                    console.warn("getGroupPurposes: failed to load existing groups, returning static purpose list:", (dbError === null || dbError === void 0 ? void 0 : dbError.message) || dbError);
                }
                const byPurpose = new Map(existingGroups.map((g) => [g.purpose, g]));
                const purposes = groupPurposes_1.GROUP_BY_PURPOSES.map((p) => {
                    var _a, _b, _c;
                    const assigned = byPurpose.get(p.key);
                    return Object.assign(Object.assign({}, p), { is_assigned: Boolean(assigned), assigned_group_id: (_a = assigned === null || assigned === void 0 ? void 0 : assigned.id) !== null && _a !== void 0 ? _a : null, assigned_group_name: (_b = assigned === null || assigned === void 0 ? void 0 : assigned.group_name) !== null && _b !== void 0 ? _b : null, assigned_group_active: (_c = assigned === null || assigned === void 0 ? void 0 : assigned.is_active) !== null && _c !== void 0 ? _c : null });
                });
                res.success("Group purposes retrieved successfully", purposes, 200);
            }
            catch (error) {
                console.error("getGroupPurposes error:", error);
                sendError(res, (error === null || error === void 0 ? void 0 : error.message) || "Failed to fetch group purposes", 500);
            }
        });
    },
    getAllGroups(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield (0, groupNotification_service_1.ensureNotificationGroupTables)();
                const { page = "1", limit = "10", search = "", purpose = "", activeOnly = "", } = req.query;
                const pageNum = Math.max(1, parseInt(page, 10) || 1);
                const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 10));
                const trimmedSearch = typeof search === "string" ? search.trim() : "";
                const trimmedPurpose = typeof purpose === "string" ? purpose.trim() : "";
                const filters = {};
                if (activeOnly === "true" || activeOnly === "1") {
                    filters.is_active = true;
                }
                else if (activeOnly === "false" || activeOnly === "0") {
                    filters.is_active = false;
                }
                if (trimmedPurpose && trimmedPurpose !== "all") {
                    filters.purpose = trimmedPurpose;
                }
                if (trimmedSearch) {
                    const matchingPurposeKeys = groupPurposes_1.GROUP_BY_PURPOSES.filter((p) => p.label.toLowerCase().includes(trimmedSearch.toLowerCase()) ||
                        p.key.toLowerCase().includes(trimmedSearch.toLowerCase())).map((p) => p.key);
                    filters.OR = [
                        { group_name: { contains: trimmedSearch } },
                        { purpose: { contains: trimmedSearch } },
                        { description: { contains: trimmedSearch } },
                        ...(matchingPurposeKeys.length > 0
                            ? [{ purpose: { in: matchingPurposeKeys } }]
                            : []),
                        {
                            members: {
                                some: {
                                    user: {
                                        OR: [
                                            { first_name: { contains: trimmedSearch } },
                                            { last_name: { contains: trimmedSearch } },
                                            { email: { contains: trimmedSearch } },
                                        ],
                                    },
                                },
                            },
                        },
                    ];
                }
                const { data, pagination } = yield (0, pagination_1.paginate)({
                    model: prisma_config_1.default.notification_groups,
                    filters,
                    include: groupInclude,
                    page: pageNum,
                    limit: limitNum,
                    orderBy: { id: "desc" },
                });
                res.success("Groups retrieved successfully", data.map(serializeGroup), 200, pagination);
            }
            catch (error) {
                console.error("getAllGroups error:", error);
                sendError(res, (error === null || error === void 0 ? void 0 : error.message) || "Failed to retrieve groups", 500);
            }
        });
    },
    getGroupById(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield (0, groupNotification_service_1.ensureNotificationGroupTables)();
                const id = Number(req.params.id);
                if (!Number.isInteger(id) || id <= 0) {
                    sendError(res, "Invalid group ID", 400);
                    return;
                }
                const group = yield prisma_config_1.default.notification_groups.findUnique({
                    where: { id },
                    include: groupInclude,
                });
                if (!group) {
                    sendError(res, "Group not found", 404);
                    return;
                }
                res.success("Group retrieved successfully", serializeGroup(group), 200);
            }
            catch (error) {
                console.error("getGroupById error:", error);
                sendError(res, (error === null || error === void 0 ? void 0 : error.message) || "Failed to retrieve group", 500);
            }
        });
    },
    createGroup(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                yield (0, groupNotification_service_1.ensureNotificationGroupTables)();
                const { group_name, purpose, description, is_active, user_ids } = req.body || {};
                const cleanName = typeof group_name === "string" ? group_name.trim() : "";
                if (!cleanName) {
                    sendError(res, "Group name is required", 400);
                    return;
                }
                const cleanPurpose = typeof purpose === "string" ? purpose.trim() : "";
                if (!cleanPurpose || !groupPurposes_1.VALID_GROUP_PURPOSES.has(cleanPurpose)) {
                    sendError(res, "Please select a valid group purpose", 400);
                    return;
                }
                const memberIds = parseUserIds(user_ids);
                if (memberIds.length === 0) {
                    sendError(res, "Please select at least one user for the group", 400);
                    return;
                }
                // Enforce only ONE group per purpose
                const existingForPurpose = yield prisma_config_1.default.notification_groups.findUnique({
                    where: { purpose: cleanPurpose },
                    select: { id: true, group_name: true },
                });
                if (existingForPurpose) {
                    const purposeMeta = (0, groupPurposes_1.getGroupPurposeDefinition)(cleanPurpose);
                    sendError(res, `A group ("${existingForPurpose.group_name}") already exists for purpose "${(purposeMeta === null || purposeMeta === void 0 ? void 0 : purposeMeta.label) || cleanPurpose}". Only one group per purpose is allowed.`, 409);
                    return;
                }
                const validUsers = yield prisma_config_1.default.users.findMany({
                    where: { id: { in: memberIds } },
                    select: { id: true },
                });
                if (validUsers.length === 0) {
                    sendError(res, "None of the selected users were found", 400);
                    return;
                }
                const validMemberIds = validUsers.map((u) => u.id);
                const actorId = ((_a = req.user) === null || _a === void 0 ? void 0 : _a.id) ? Number(req.user.id) : null;
                const created = yield prisma_config_1.default.$transaction((tx) => __awaiter(this, void 0, void 0, function* () {
                    const group = yield tx.notification_groups.create({
                        data: {
                            group_name: cleanName,
                            purpose: cleanPurpose,
                            description: typeof description === "string" && description.trim()
                                ? description.trim()
                                : null,
                            is_active: is_active !== undefined
                                ? is_active === true || String(is_active).toLowerCase() === "true"
                                : true,
                            created_by: actorId,
                            updated_by: actorId,
                            created_at: new Date(),
                            updated_at: new Date(),
                        },
                    });
                    yield tx.notification_group_members.createMany({
                        data: validMemberIds.map((uid) => ({
                            group_id: group.id,
                            user_id: uid,
                        })),
                    });
                    return tx.notification_groups.findUnique({
                        where: { id: group.id },
                        include: groupInclude,
                    });
                }));
                res.success("Group created successfully", serializeGroup(created), 201);
            }
            catch (error) {
                if ((error === null || error === void 0 ? void 0 : error.code) === "P2002") {
                    sendError(res, "A group already exists for this purpose. Only one group per purpose is allowed.", 409);
                    return;
                }
                console.error("createGroup error:", error);
                sendError(res, (error === null || error === void 0 ? void 0 : error.message) || "Failed to create group", 500);
            }
        });
    },
    updateGroup(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                yield (0, groupNotification_service_1.ensureNotificationGroupTables)();
                const id = Number(req.params.id);
                if (!Number.isInteger(id) || id <= 0) {
                    sendError(res, "Invalid group ID", 400);
                    return;
                }
                const existing = yield prisma_config_1.default.notification_groups.findUnique({
                    where: { id },
                });
                if (!existing) {
                    sendError(res, "Group not found", 404);
                    return;
                }
                const { group_name, purpose, description, is_active, user_ids } = req.body || {};
                const updateData = {
                    updated_by: ((_a = req.user) === null || _a === void 0 ? void 0 : _a.id) ? Number(req.user.id) : null,
                    updated_at: new Date(),
                };
                if (group_name !== undefined) {
                    const cleanName = typeof group_name === "string" ? group_name.trim() : "";
                    if (!cleanName) {
                        sendError(res, "Group name cannot be empty", 400);
                        return;
                    }
                    updateData.group_name = cleanName;
                }
                if (purpose !== undefined) {
                    const cleanPurpose = typeof purpose === "string" ? purpose.trim() : "";
                    if (!cleanPurpose || !groupPurposes_1.VALID_GROUP_PURPOSES.has(cleanPurpose)) {
                        sendError(res, "Please select a valid group purpose", 400);
                        return;
                    }
                    if (cleanPurpose !== existing.purpose) {
                        const duplicate = yield prisma_config_1.default.notification_groups.findFirst({
                            where: {
                                purpose: cleanPurpose,
                                id: { not: id },
                            },
                            select: { id: true, group_name: true },
                        });
                        if (duplicate) {
                            const purposeMeta = (0, groupPurposes_1.getGroupPurposeDefinition)(cleanPurpose);
                            sendError(res, `A group ("${duplicate.group_name}") already exists for purpose "${(purposeMeta === null || purposeMeta === void 0 ? void 0 : purposeMeta.label) || cleanPurpose}". Only one group per purpose is allowed.`, 409);
                            return;
                        }
                    }
                    updateData.purpose = cleanPurpose;
                }
                if (description !== undefined) {
                    updateData.description =
                        typeof description === "string" && description.trim()
                            ? description.trim()
                            : null;
                }
                if (is_active !== undefined) {
                    updateData.is_active =
                        is_active === true || String(is_active).toLowerCase() === "true";
                }
                let validMemberIds = null;
                if (user_ids !== undefined) {
                    const parsedIds = parseUserIds(user_ids);
                    if (parsedIds.length === 0) {
                        sendError(res, "Please select at least one user for the group", 400);
                        return;
                    }
                    const validUsers = yield prisma_config_1.default.users.findMany({
                        where: { id: { in: parsedIds } },
                        select: { id: true },
                    });
                    if (validUsers.length === 0) {
                        sendError(res, "None of the selected users were found", 400);
                        return;
                    }
                    validMemberIds = validUsers.map((u) => u.id);
                }
                const updated = yield prisma_config_1.default.$transaction((tx) => __awaiter(this, void 0, void 0, function* () {
                    yield tx.notification_groups.update({
                        where: { id },
                        data: updateData,
                    });
                    if (validMemberIds !== null) {
                        yield tx.notification_group_members.deleteMany({
                            where: { group_id: id },
                        });
                        yield tx.notification_group_members.createMany({
                            data: validMemberIds.map((uid) => ({
                                group_id: id,
                                user_id: uid,
                            })),
                        });
                    }
                    return tx.notification_groups.findUnique({
                        where: { id },
                        include: groupInclude,
                    });
                }));
                res.success("Group updated successfully", serializeGroup(updated), 200);
            }
            catch (error) {
                if ((error === null || error === void 0 ? void 0 : error.code) === "P2002") {
                    sendError(res, "A group already exists for this purpose. Only one group per purpose is allowed.", 409);
                    return;
                }
                console.error("updateGroup error:", error);
                sendError(res, (error === null || error === void 0 ? void 0 : error.message) || "Failed to update group", 500);
            }
        });
    },
    deleteGroup(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c;
            try {
                yield (0, groupNotification_service_1.ensureNotificationGroupTables)();
                const bodyIds = (_a = req.body) === null || _a === void 0 ? void 0 : _a.ids;
                const singleBodyId = (_b = req.body) === null || _b === void 0 ? void 0 : _b.id;
                const paramId = ((_c = req.params) === null || _c === void 0 ? void 0 : _c.id) ? Number(req.params.id) : null;
                const ids = Array.isArray(bodyIds)
                    ? bodyIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
                    : [];
                if (ids.length > 0) {
                    const deleted = yield prisma_config_1.default.notification_groups.deleteMany({
                        where: { id: { in: ids } },
                    });
                    res.success(`${deleted.count} group${deleted.count === 1 ? "" : "s"} deleted successfully`, { deleted_count: deleted.count }, 200);
                    return;
                }
                const targetId = paramId && Number.isInteger(paramId) && paramId > 0
                    ? paramId
                    : singleBodyId && Number.isInteger(Number(singleBodyId))
                        ? Number(singleBodyId)
                        : null;
                if (targetId) {
                    const existing = yield prisma_config_1.default.notification_groups.findUnique({
                        where: { id: targetId },
                        select: { id: true },
                    });
                    if (!existing) {
                        sendError(res, "Group not found", 404);
                        return;
                    }
                    yield prisma_config_1.default.notification_groups.delete({ where: { id: targetId } });
                    res.success("Group deleted successfully", { deleted_id: targetId }, 200);
                    return;
                }
                sendError(res, "Please provide a valid group ID or 'ids[]' in the request body", 400);
            }
            catch (error) {
                console.error("deleteGroup error:", error);
                sendError(res, (error === null || error === void 0 ? void 0 : error.message) || "Failed to delete group", 500);
            }
        });
    },
};
